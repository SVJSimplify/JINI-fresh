//! What the setup has to know from Windows.
use std::path::{Path, PathBuf};
use std::process::{Child, Command};

pub struct Had {
    pub version: String,
    pub folder: PathBuf,
}

#[cfg(windows)]
pub fn had() -> Option<Had> {
    let k = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Jini").ok()?;
    let folder = PathBuf::from(k.get_value::<String, _>("InstallLocation").ok()?.trim_matches('"'));
    program(&folder)?;
    Some(Had { version: k.get_value("DisplayVersion").ok()?, folder })
}
#[cfg(not(windows))]
pub fn had() -> Option<Had> {
    None
}

pub fn usual_folder() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Jini")
}

/// Jini itself in that folder.
pub fn program(folder: &Path) -> Option<PathBuf> {
    ["jini-desktop.exe", "Jini.exe"].iter().map(|n| folder.join(n)).find(|p| p.is_file())
}

/// A program that runs cannot be opened for writing.
pub fn runs(folder: &Path) -> bool {
    program(folder).is_some_and(|p| std::fs::OpenOptions::new().write(true).open(p).is_err())
}

/// Free bytes on the disk that folder is or will be on.
#[cfg(windows)]
pub fn room(folder: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let there = folder.ancestors().find(|p| p.is_dir())?;
    let wide: Vec<u16> = there.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0u64;
    let ok = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(free)
}
#[cfg(not(windows))]
pub fn room(_: &Path) -> Option<u64> {
    None
}

/// Runs the plain setup without its windows. The folder has to come last and without quotes, spaces or not.
pub fn quiet_setup(exe: &Path, folder: &Path) -> std::io::Result<Child> {
    let mut c = Command::new(exe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.raw_arg("/S").raw_arg(format!("/D={}", folder.display()));
    }
    #[cfg(not(windows))]
    c.arg("/S").arg(format!("/D={}", folder.display()));
    c.spawn()
}

/// How many bytes a program has written so far. The plain setup says nothing about how far it is, but this does.
#[cfg(windows)]
pub fn written(c: &Child) -> u64 {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::Threading::{GetProcessIoCounters, IO_COUNTERS};
    let mut io: IO_COUNTERS = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetProcessIoCounters(c.as_raw_handle() as _, &mut io) };
    if ok != 0 {
        io.WriteTransferCount
    } else {
        0
    }
}
#[cfg(not(windows))]
pub fn written(c: &Child) -> u64 {
    std::fs::read_to_string(format!("/proc/{}/io", c.id())).ok().and_then(|t| t.lines().find_map(|l| l.strip_prefix("wchar: ").and_then(|n| n.trim().parse().ok()))).unwrap_or(0)
}
