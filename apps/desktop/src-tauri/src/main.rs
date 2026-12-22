#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{Manager, RunEvent, State};

#[derive(Default, Clone)]
struct Core {
    child: Arc<Mutex<Option<Child>>>,
    token: Arc<Mutex<Option<String>>>,
    stop: Arc<Mutex<bool>>,
    ext: Arc<Mutex<Option<String>>>,
}

#[tauri::command]
fn core_token(core: State<'_, Core>) -> Option<String> {
    core.token.lock().ok().and_then(|t| t.clone())
}

struct Launch {
    ext: Option<PathBuf>,
    cf: Option<PathBuf>,
    node: PathBuf,
    script: PathBuf,
    data: PathBuf,
}

#[tauri::command]
fn core_paths(core: State<'_, Core>) -> Option<String> {
    core.ext.lock().ok().and_then(|t| t.clone())
}

fn plain(p: PathBuf) -> PathBuf {
    let t = p.to_string_lossy().into_owned();
    match t.strip_prefix(r"\\?\") {
        Some(r) => PathBuf::from(r),
        None => p,
    }
}

fn dev_script() -> Option<PathBuf> {
    let mut dir = std::env::current_dir().ok()?;
    for _ in 0..8 {
        let p = dir.join("packages").join("core").join("dist").join("bin.js");
        if p.is_file() {
            return Some(p);
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

fn resolve(app: &tauri::App) -> Option<Launch> {
    let data = plain(app.path().app_data_dir().ok()?);
    let _ = std::fs::create_dir_all(&data);
    if let Ok(res) = app.path().resource_dir() {
        let res = plain(res);
        for base in [res.join("resources"), res] {
            let node = base.join("node.exe");
            let script = base.join("jini-core.mjs");
            if node.is_file() && script.is_file() {
                let ext = Some(base.join("browser-extension")).filter(|p| p.is_dir());
                let cf = Some(base.join("cloudflared.exe")).filter(|p| p.is_file());
                return Some(Launch { ext, cf, node, script, data });
            }
        }
    }
    dev_script().map(|script| {
        let ext = script.ancestors().map(|a| a.join("apps").join("browser-extension")).find(|p| p.is_dir());
        let cf = script.ancestors().map(|a| a.join("cloudflared.exe")).find(|p| p.is_file());
        Launch { ext, cf, node: PathBuf::from("node"), script, data }
    })
}

/// Core errors go to core.log in the data folder, so a failed start can be explained.
fn log_file(data: &std::path::Path) -> Stdio {
    let path = data.join("core.log");
    let big = std::fs::metadata(&path).map(|m| m.len() > 1_000_000).unwrap_or(false);
    std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!big)
        .truncate(big)
        .open(path)
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null())
}

fn spawn_once(core: &Core, l: &Launch) -> bool {
    let mut cmd = Command::new(&l.node);
    if let Some(e) = &l.ext {
        cmd.env("JINI_EXTENSION_DIR", e);
    }
    if let Some(c) = &l.cf {
        cmd.env("JINI_CLOUDFLARED", c);
    }
    cmd.arg(&l.script).env("JINI_DATA_DIR", &l.data).current_dir(&l.data).stdout(Stdio::piped()).stderr(log_file(&l.data)).stdin(Stdio::piped()).env("JINI_PARENT_PIPE", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => return false,
    };
    let out = child.stdout.take();
    if let Ok(mut g) = core.child.lock() {
        *g = Some(child);
    }
    if let Some(out) = out {
        let tok = core.token.clone();
        thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Some(v) = line.trim().strip_prefix("JINI_TOKEN=") {
                    if let Ok(mut t) = tok.lock() {
                        *t = Some(v.to_string());
                    }
                }
            }
        });
    }
    true
}

fn supervise(core: Core, launch: Launch) {
    thread::spawn(move || {
        let mut backoff = 1u64;
        loop {
            if *core.stop.lock().unwrap() {
                return;
            }
            if !spawn_once(&core, &launch) {
                thread::sleep(Duration::from_secs(5));
                continue;
            }
            let started = std::time::Instant::now();
            loop {
                thread::sleep(Duration::from_millis(500));
                if *core.stop.lock().unwrap() {
                    return;
                }
                let mut g = core.child.lock().unwrap();
                let done = match g.as_mut() {
                    Some(c) => matches!(c.try_wait(), Ok(Some(_)) | Err(_)),
                    None => true,
                };
                if done {
                    *g = None;
                    // The old token is dead. Say so, or the window keeps trying it.
                    if let Ok(mut t) = core.token.lock() {
                        *t = None;
                    }
                    break;
                }
            }
            backoff = if started.elapsed() > Duration::from_secs(30) { 1 } else { (backoff * 2).min(30) };
            thread::sleep(Duration::from_secs(backoff));
        }
    });
}

fn kill(core: &Core) {
    if let Ok(mut s) = core.stop.lock() {
        *s = true;
    }
    if let Ok(mut g) = core.child.lock() {
        if let Some(mut c) = g.take() {
            // Closing stdin asks the core to stop its tunnel and servers. Force it only if it stalls.
            drop(c.stdin.take());
            for _ in 0..30 {
                if !matches!(c.try_wait(), Ok(None)) {
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            }
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn main() {
    let core = Core::default();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .manage(core.clone())
        .invoke_handler(tauri::generate_handler![core_token, core_paths])
        .setup(|app| {
            let c = app.state::<Core>().inner().clone();
            if let Some(l) = resolve(app) {
                if let (Some(e), Ok(mut g)) = (&l.ext, c.ext.lock()) {
                    *g = Some(e.to_string_lossy().into_owned());
                }
                supervise(c, l);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building jini");
    app.run(move |_h, e| {
        if let RunEvent::Exit = e {
            kill(&core);
        }
    });
}
