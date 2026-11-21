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
}

#[tauri::command]
fn core_token(core: State<'_, Core>) -> Option<String> {
    core.token.lock().ok().and_then(|t| t.clone())
}

fn find_server() -> Option<PathBuf> {
    let mut dir = std::env::current_dir().ok()?;
    for _ in 0..8 {
        let p = dir.join("packages").join("core").join("dist").join("server.js");
        if p.is_file() {
            return Some(p);
        }
        if !dir.pop() {
            break;
        }
    }
    let exe = std::env::current_exe().ok()?;
    let mut dir = exe.parent()?.to_path_buf();
    for _ in 0..8 {
        let p = dir.join("packages").join("core").join("dist").join("server.js");
        if p.is_file() {
            return Some(p);
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

fn spawn_once(core: &Core, server: &PathBuf) -> bool {
    let mut cmd = Command::new("node");
    cmd.arg(server).stdout(Stdio::piped()).stderr(Stdio::null()).stdin(Stdio::null());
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

fn supervise(core: Core) {
    let Some(server) = find_server() else { return };
    thread::spawn(move || {
        let mut backoff = 1u64;
        loop {
            if *core.stop.lock().unwrap() {
                return;
            }
            if !spawn_once(&core, &server) {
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
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn main() {
    let core = Core::default();
    let app = tauri::Builder::default()
        .manage(core.clone())
        .invoke_handler(tauri::generate_handler![core_token])
        .setup(|app| {
            let c = app.state::<Core>().inner().clone();
            supervise(c);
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
