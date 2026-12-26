#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Jini's setup as people see it. The work is done by the plain Windows setup that travels inside: it knows how to
//! put the files in, make the shortcuts and be removed again, and updates use it as well. This is the window around it.
mod payload;
mod pc;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const MB: u64 = 1_000_000;
/// The plain setup writes everything twice: once unpacked, in one piece, and once as files.
const TWICE: u64 = 2;

#[derive(Default)]
struct Now {
    busy: AtomicBool,
    shown: AtomicBool,
    /// Where the plain setup was unpacked to, to be tidied away.
    temp: Mutex<Option<PathBuf>>,
    /// Started by the test: begins by itself and writes down how it went.
    test: Option<PathBuf>,
}

#[derive(Serialize)]
struct About {
    version: String,
    folder: String,
    megabytes: u64,
    had: Option<String>,
    running: bool,
    broken: bool,
    auto: bool,
}

#[derive(Serialize, Clone)]
struct Progress {
    part: f64,
    says: String,
}

fn me() -> PathBuf {
    std::env::current_exe().unwrap_or_default()
}

/// A folder of its own, so that nothing else in the temp folder is ever loaded by the setup.
fn unpacked(far: impl FnMut(u64)) -> Result<(PathBuf, payload::Note), String> {
    let dir = std::env::temp_dir().join(format!("jini-setup-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("The temporary folder cannot be used: {e}"))?;
    let to = dir.join("jini-plain-setup.exe");
    let note = payload::unpack(&me(), &to, far).map_err(|e| if e.kind() == std::io::ErrorKind::InvalidData { "This download is not complete. Download Jini again.".to_string() } else { format!("The files could not be unpacked: {e}") })?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&to, std::fs::Permissions::from_mode(0o755));
    }
    Ok((to, note))
}

#[tauri::command]
fn about(now: State<'_, Now>) -> About {
    let note = payload::read_note(&me()).ok();
    let had = pc::had();
    let folder = had.as_ref().map(|h| h.folder.clone()).unwrap_or_else(pc::usual_folder);
    About {
        version: note.as_ref().map(|n| n.version.clone()).unwrap_or_default(),
        megabytes: note.as_ref().map(|n| n.unpacked / MB).unwrap_or(0),
        running: pc::runs(&folder),
        folder: folder.display().to_string(),
        had: had.map(|h| h.version),
        broken: note.is_none(),
        auto: now.test.is_some(),
    }
}

/// The page is drawn, so the window can be seen.
#[tauri::command]
fn ready(app: AppHandle, now: State<'_, Now>) {
    now.shown.store(true, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
async fn choose_folder(now: String) -> Option<String> {
    let start = Path::new(&now).ancestors().find(|p| p.is_dir()).map(Path::to_path_buf).unwrap_or_default();
    let to = rfd::AsyncFileDialog::new().set_title("Where should Jini live?").set_directory(start).pick_folder().await?.path().to_path_buf();
    // Always a folder of its own, because removing Jini removes that folder.
    Some(if to.file_name().is_some_and(|n| n.eq_ignore_ascii_case("jini")) { to } else { to.join("Jini") }.display().to_string())
}

fn put_in(app: &AppHandle, folder: &Path) -> Result<(), String> {
    let now = app.state::<Now>();
    let note = payload::read_note(&me()).map_err(|_| "This download is not complete. Download Jini again.".to_string())?;
    let need = note.size + note.unpacked * TWICE;
    if let Some(free) = pc::room(folder).filter(|f| *f < need) {
        return Err(format!("There is not enough room. Jini needs {} MB while it goes in, and {} MB are free.", need / MB, free / MB));
    }
    let tell = |part: f64, says: String| {
        let _ = app.emit("progress", Progress { part, says });
    };
    // The first tenth is unpacking the setup itself.
    let (setup, _) = unpacked(|b| tell(0.1 * b as f64 / note.size as f64, "Unpacking".into()))?;
    if let Ok(mut t) = now.temp.lock() {
        *t = setup.parent().map(Path::to_path_buf);
    }
    let mut child = pc::quiet_setup(&setup, folder).map_err(|e| format!("Windows did not let the setup start: {e}"))?;
    let all = note.unpacked * TWICE;
    let mut log = String::new();
    let mut last = 0;
    let end = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        let done = pc::written(&child);
        if done != last {
            last = done;
            log.push_str(&format!("{done}\n"));
        }
        let part = (done as f64 / all as f64).min(1.0);
        tell(0.1 + 0.88 * part, if done == 0 { "Making room".into() } else if part >= 0.99 { "Finishing".into() } else { format!("Copying files, {} of {} MB", (part * note.unpacked as f64) as u64 / MB, note.unpacked / MB) });
        std::thread::sleep(Duration::from_millis(120));
    };
    if let Some(t) = &now.test {
        let _ = std::fs::write(t, format!("code {:?}\nexpected {all}\n{log}", end.code()));
    }
    if !end.success() {
        return Err(format!("Windows stopped the setup (code {}). Close Jini if it is open, and try again.", end.code().unwrap_or(-1)));
    }
    if cfg!(windows) && pc::program(folder).is_none() {
        return Err("The setup ended, but Jini is not in its folder. A virus scanner may have taken it away.".into());
    }
    Ok(())
}

#[tauri::command]
async fn install(app: AppHandle, folder: String) -> Result<(), String> {
    let now = app.state::<Now>();
    if now.busy.swap(true, Ordering::SeqCst) {
        return Err("It is already on its way.".into());
    }
    let a = app.clone();
    let r = tauri::async_runtime::spawn_blocking(move || put_in(&a, Path::new(&folder))).await.unwrap_or_else(|e| Err(e.to_string()));
    tidy(&now);
    now.busy.store(false, Ordering::SeqCst);
    r
}

fn tidy(now: &Now) {
    if let Some(d) = now.temp.lock().ok().and_then(|mut t| t.take()) {
        let _ = std::fs::remove_dir_all(d);
    }
}

#[tauri::command]
fn open_jini(app: AppHandle, now: State<'_, Now>, folder: String) -> Result<(), String> {
    if now.test.is_none() {
        let exe = pc::program(Path::new(&folder)).ok_or("Jini is not in its folder.")?;
        std::process::Command::new(&exe).current_dir(&folder).spawn().map_err(|e| format!("Jini is in, but it did not open: {e}"))?;
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn leave(app: AppHandle, now: State<'_, Now>) {
    if !now.busy.load(Ordering::SeqCst) {
        app.exit(0);
    }
}

/// The plain setup with its own windows, for when this one gets nowhere.
fn plain(args: &[String]) -> Result<i32, String> {
    let (setup, _) = unpacked(|_| ())?;
    let mut c = std::process::Command::new(&setup);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        for a in args {
            c.raw_arg(a);
        }
    }
    #[cfg(not(windows))]
    c.args(args);
    let code = c.status().map_err(|e| e.to_string())?.code().unwrap_or(-1);
    if let Some(d) = setup.parent() {
        let _ = std::fs::remove_dir_all(d);
    }
    Ok(code)
}

#[tauri::command]
async fn plain_setup(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    let r = tauri::async_runtime::spawn_blocking(|| plain(&[])).await.map_err(|e| e.to_string())?;
    if r.is_err() {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.show();
        }
        return r.map(|_| ());
    }
    app.exit(0);
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Asked to be quiet, by a script or a program that installs programs: the plain setup knows all of that.
    if args.iter().any(|a| a.eq_ignore_ascii_case("/s") || a.eq_ignore_ascii_case("/p")) {
        std::process::exit(plain(&args).unwrap_or(2));
    }
    // This window is drawn by a part of Windows that nearly every PC has. Without it, the plain setup fetches it.
    if tauri::webview_version().is_err() {
        std::process::exit(plain(&[]).unwrap_or(2));
    }
    let test = args.iter().position(|a| a == "--test").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let app = tauri::Builder::default()
        .manage(Now { test, ..Default::default() })
        .invoke_handler(tauri::generate_handler![about, ready, choose_folder, install, open_jini, leave, plain_setup])
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Jini setup")
                .inner_size(780.0, 500.0)
                .resizable(false)
                .maximizable(false)
                .decorations(false)
                .center()
                .visible(false)
                .theme(Some(tauri::Theme::Dark))
                .background_color(tauri::window::Color(23, 11, 46, 255))
                .build()?;
            // A page that never shows must not leave somebody with nothing.
            let h = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(12));
                if !h.state::<Now>().shown.load(Ordering::SeqCst) {
                    let code = plain(&[]).unwrap_or(2);
                    h.exit(code);
                }
            });
            Ok(())
        })
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                if w.state::<Now>().busy.load(Ordering::SeqCst) {
                    api.prevent_close();
                }
            }
        })
        .build(tauri::generate_context!());
    match app {
        Ok(a) => a.run(|_, _| ()),
        Err(_) => std::process::exit(plain(&[]).unwrap_or(2)),
    }
}
