#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

#[derive(Default, Clone)]
struct Core {
    child: Arc<Mutex<Option<Child>>>,
    token: Arc<Mutex<Option<String>>>,
    stop: Arc<Mutex<bool>>,
    ext: Arc<Mutex<Option<String>>>,
    /// There is something to look after while the window is closed: scheduled work, or something watched for.
    stay: Arc<AtomicBool>,
}

/// Whether there is an icon beside the clock.
struct Lamp(bool);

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
    version: String,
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
    let version = app.package_info().version.to_string();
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
                return Some(Launch { ext, cf, node, script, data, version });
            }
        }
    }
    dev_script().map(|script| {
        let ext = script.ancestors().map(|a| a.join("apps").join("browser-extension")).find(|p| p.is_dir());
        let cf = script.ancestors().map(|a| a.join("cloudflared.exe")).find(|p| p.is_file());
        Launch { ext, cf, node: PathBuf::from("node"), script, data, version }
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
    cmd.arg(&l.script).env("JINI_DATA_DIR", &l.data).env("JINI_VERSION", &l.version).current_dir(&l.data).stdout(Stdio::piped()).stderr(log_file(&l.data)).stdin(Stdio::piped()).env("JINI_PARENT_PIPE", "1");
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

/// Closing the window then only puts it away, beside the clock.
#[tauri::command]
fn keep_running(core: State<'_, Core>, on: bool) {
    core.stay.store(on, Ordering::Relaxed);
}

const TUCKED: &str = "--tucked";

/// Whether Windows starts Jini by itself. Given a value, it is changed first.
#[tauri::command]
fn start_with_windows(on: Option<bool>) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let reg = |args: &[&str]| Command::new("reg.exe").args(args).creation_flags(0x08000000).output().map_err(|e| e.to_string());
        const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        match on {
            Some(true) => {
                let exe = std::env::current_exe().map_err(|e| e.to_string())?;
                let line = format!("\"{}\" {TUCKED}", plain(exe).to_string_lossy());
                let out = reg(&["add", KEY, "/v", "Jini", "/t", "REG_SZ", "/d", &line, "/f"])?;
                if !out.status.success() {
                    return Err("Windows did not allow it".into());
                }
            }
            Some(false) => {
                // Not there already is just as well.
                let _ = reg(&["delete", KEY, "/v", "Jini", "/f"])?;
            }
            None => {}
        }
        return Ok(reg(&["query", KEY, "/v", "Jini"])?.status.success());
    }
    #[cfg(not(windows))]
    {
        let _ = on;
        Ok(false)
    }
}

/// The little lamp beside the clock: opens Jini, or really ends it.
fn tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Jini", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Jini", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut t = TrayIconBuilder::with_id("jini").tooltip("Jini").menu(&menu).show_menu_on_left_click(false);
    if let Some(i) = app.default_window_icon() {
        t = t.icon(i.clone());
    }
    t.on_menu_event(|app, e| match e.id.as_ref() {
        "open" => main_show(app.clone()),
        "quit" => app.exit(0),
        _ => {}
    })
    .on_tray_icon_event(|t, e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
            main_show(t.app_handle().clone());
        }
    })
    .build(app)?;
    Ok(())
}

/// Puts the window away. The first time somebody hears where Jini went.
fn tuck(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    let Ok(dir) = app.path().app_data_dir() else { return };
    let told = dir.join("tucked.told");
    if !told.exists() {
        let _ = std::fs::write(&told, "1");
        let _ = app.notification().builder().title("Jini is still here").body("It keeps going for what you scheduled. Open or quit it with the lamp beside the clock.").show();
    }
}

const LIVE_W: f64 = 640.0;
const LIVE_KEYS: &str = "ctrl+alt+j";

/// The bar over other windows sits at the bottom centre of the screen the person is on.
fn place(w: &WebviewWindow, height: f64) {
    let _ = w.set_size(LogicalSize::new(LIVE_W, height.clamp(60.0, 420.0)));
    let screen = w.cursor_position().ok().and_then(|p| w.monitor_from_point(p.x, p.y).ok().flatten()).or_else(|| w.primary_monitor().ok().flatten());
    if let Some(m) = screen {
        let k = m.scale_factor();
        let (area, wide, tall) = (m.work_area(), LIVE_W * k, height.clamp(60.0, 420.0) * k);
        let x = area.position.x as f64 + (area.size.width as f64 - wide) / 2.0;
        let y = area.position.y as f64 + area.size.height as f64 - tall - 12.0 * k;
        let _ = w.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    }
}

#[tauri::command]
fn live_show(app: AppHandle) {
    if let Some(w) = app.get_webview_window("live") {
        let height = w.inner_size().ok().zip(w.scale_factor().ok()).map(|(s, k)| s.height as f64 / k).unwrap_or(68.0);
        place(&w, height);
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn live_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window("live") {
        let _ = w.hide();
    }
}

/// Brings Jini's own window up, when the user asked for one of its screens from somewhere else.
#[tauri::command]
fn main_show(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Gives the keyboard back to the bar, if it is still open.
#[tauri::command]
fn live_focus(app: AppHandle) {
    if let Some(w) = app.get_webview_window("live") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.set_focus();
        }
    }
}

#[tauri::command]
fn live_size(app: AppHandle, height: f64) {
    if let Some(w) = app.get_webview_window("live") {
        place(&w, height);
    }
}

fn live_toggle(app: &AppHandle) {
    let Some(w) = app.get_webview_window("live") else { return };
    if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) {
        let _ = w.hide();
    } else {
        live_show(app.clone());
    }
}

/// Jini works without the bar, so nothing here may stop it from starting.
fn live_window(app: &tauri::App) {
    let made = WebviewWindowBuilder::new(app, "live", WebviewUrl::App("index.html#live".into()))
        .title("Jini live control")
        .inner_size(LIVE_W, 68.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build();
    match made {
        Ok(w) => {
            // Alt F4 puts it away. It is needed again.
            let own = w.clone();
            w.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    let _ = own.hide();
                }
            });
        }
        Err(e) => eprintln!("live window: {e}"),
    }
    // Another program may already use these keys. The button in the sidebar still works then.
    if let Err(e) = app.global_shortcut().on_shortcut(LIVE_KEYS, |app, _, e| {
        if e.state() == ShortcutState::Pressed {
            live_toggle(app);
        }
    }) {
        eprintln!("live keys: {e}");
    }
}

fn main() {
    let core = Core::default();
    let app = tauri::Builder::default()
        // Has to be the first one. Starting Jini again brings up the one that runs.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| main_show(app.clone())))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(core.clone())
        // Pressing the microphone button is the yes. The switch in the settings of Windows still decides, and nothing else is let through.
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Microphone => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .invoke_handler(tauri::generate_handler![core_token, core_paths, live_show, live_hide, live_focus, live_size, main_show, keep_running, start_with_windows])
        .setup(|app| {
            let c = app.state::<Core>().inner().clone();
            if let Some(l) = resolve(app) {
                if let (Some(e), Ok(mut g)) = (&l.ext, c.ext.lock()) {
                    *g = Some(e.to_string_lossy().into_owned());
                }
                supervise(c, l);
            }
            live_window(app);
            // Without the lamp nobody could bring a hidden window back, so then it is never hidden.
            let lamp = tray(app).map_err(|e| eprintln!("tray: {e}")).is_ok();
            app.manage(Lamp(lamp));
            if lamp && std::env::args().any(|a| a == TUCKED) {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.hide();
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building jini");
    app.run(move |h, e| match e {
        RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == "main" && core.stay.load(Ordering::Relaxed) && h.state::<Lamp>().0 => {
            api.prevent_close();
            tuck(h);
        }
        // The bar is a window too, and hidden. Without this, closing Jini would leave it running unseen.
        RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } if label == "main" => h.exit(0),
        RunEvent::Exit => kill(&core),
        _ => {}
    });
}
