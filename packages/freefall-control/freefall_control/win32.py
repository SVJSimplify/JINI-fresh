"""Win32 basics. From Freefall `_win32.py` and `winclient/windows_api.py` (MIT), modified."""

from __future__ import annotations

import ctypes
import os
import re
import sys
import time
from ctypes import wintypes
from dataclasses import dataclass

# Marks our own input, so the stop watch can tell it from the user's.
OUR_TAG = 0x05C7D1FE

if sys.platform == "win32":
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    dwmapi = ctypes.WinDLL("dwmapi", use_last_error=True)
    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
    ENUM_PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetAncestor.restype = wintypes.HWND
    user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
    user32.GetWindow.restype = wintypes.HWND
    user32.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
    user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.WindowFromPoint.restype = wintypes.HWND
    user32.WindowFromPoint.argtypes = [wintypes.POINT]
    user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
else:  # so the parts that need no Windows can be tested anywhere
    user32 = kernel32 = dwmapi = gdi32 = None

GWL_STYLE, GWL_EXSTYLE = -16, -20
WS_EX_TOOLWINDOW, WS_EX_APPWINDOW = 0x80, 0x40000
SW_SHOWNOACTIVATE, SW_RESTORE = 4, 9
GA_ROOT, GA_ROOTOWNER = 2, 3
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

FRIENDLY = {
    "msedge": "Microsoft Edge", "chrome": "Google Chrome", "firefox": "Firefox", "brave": "Brave", "code": "Visual Studio Code",
    "notepad": "Notepad", "calculatorapp": "Calculator", "calc": "Calculator", "win32calc": "Calculator", "explorer": "File Explorer", "winword": "Microsoft Word",
    "excel": "Microsoft Excel", "powerpnt": "Microsoft PowerPoint", "outlook": "Outlook", "olk": "Outlook", "slack": "Slack",
    "discord": "Discord", "spotify": "Spotify", "teams": "Microsoft Teams", "ms-teams": "Microsoft Teams", "mspaint": "Paint",
    "powershell": "PowerShell", "pwsh": "PowerShell", "cmd": "Command Prompt", "windowsterminal": "Windows Terminal",
    "systemsettings": "Settings", "whatsapp": "WhatsApp", "telegram": "Telegram",
}

# Never read or touched: Windows' own sign-in, consent and security windows, and password managers.
OFF_LIMITS = {
    "consent", "logonui", "lockapp", "credentialuibroker", "winlogon", "sechealthui", "securityhealthsystray", "securityhealthhost",
    "1password", "bitwarden", "keepass", "keepassxc", "lastpass", "dashlane", "nordpass", "protonpass", "enpass", "keeper", "roboform",
}
# Windows furniture that is not an app.
NOT_APPS = {"textinputhost", "shellexperiencehost", "startmenuexperiencehost", "searchhost", "searchapp", "applicationframehost", "freefall-control"}

_aware = False


def dpi_aware() -> None:
    """Use real pixels everywhere, also at 125% or 150% scaling."""
    global _aware
    if _aware or sys.platform != "win32":
        return
    _aware = True
    ctx = getattr(user32, "SetProcessDpiAwarenessContext", None)
    if ctx:
        ctx.argtypes = [ctypes.c_void_p]
        if ctx(ctypes.c_void_p(-4)):
            return
    ctypes.WinDLL("shcore").SetProcessDpiAwareness(2)


@dataclass
class Win:
    hwnd: int
    pid: int
    exe: str
    app: str
    title: str
    minimized: bool


def exe_of(pid: int) -> str:
    """File name of the program without .exe, in lower case. Empty when Windows will not say."""
    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(1024)
        if not kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return ""
        return os.path.splitext(os.path.basename(buf.value))[0].lower()
    finally:
        kernel32.CloseHandle(h)


def pid_of(hwnd: int) -> int:
    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(pid))
    return int(pid.value)


def title_of(hwnd: int) -> str:
    n = user32.GetWindowTextLengthW(wintypes.HWND(hwnd))
    if n <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(wintypes.HWND(hwnd), buf, n + 1)
    return buf.value.strip()


def class_of(hwnd: int) -> str:
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(wintypes.HWND(hwnd), buf, 256)
    return buf.value


def _cloaked(hwnd: int) -> bool:
    v = wintypes.DWORD(0)
    return dwmapi.DwmGetWindowAttribute(wintypes.HWND(hwnd), 14, ctypes.byref(v), 4) == 0 and v.value != 0


def store_app_pid(hwnd: int, pid: int) -> int:
    """Store apps draw inside a frame owned by another program. This finds the real one."""
    found = pid

    def cb(child, _):
        nonlocal found
        p = pid_of(int(child))
        if p and p != pid:
            found = p
            return False
        return True

    user32.EnumChildWindows(wintypes.HWND(hwnd), ENUM_PROC(cb), 0)
    return found


def windows(hidden_pids: set[int] | None = None) -> list[Win]:
    """Open app windows, front to back. Minimized ones are included and marked."""
    dpi_aware()
    out: list[Win] = []
    hidden = {os.getpid(), *(hidden_pids or set())}

    def cb(hwnd, _):
        hwnd = int(hwnd)
        if not user32.IsWindowVisible(hwnd):
            return True
        small = bool(user32.IsIconic(hwnd))
        if _cloaked(hwnd) and not small:
            return True
        ex = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        if ex & WS_EX_TOOLWINDOW and not ex & WS_EX_APPWINDOW:
            return True
        title = title_of(hwnd)
        pid = pid_of(hwnd)
        exe = exe_of(pid)
        if exe == "applicationframehost":
            pid = store_app_pid(hwnd, pid)
            exe = exe_of(pid)
        if not title or pid in hidden or exe in NOT_APPS or exe in OFF_LIMITS or (exe == "explorer" and title == "Program Manager"):
            return True
        out.append(Win(hwnd, pid, exe, FRIENDLY.get(exe, exe), title, small))
        return True

    user32.EnumWindows(ENUM_PROC(cb), 0)
    return out


def match(wins: list[Win], app: str) -> list[Win]:
    """Windows of the app the caller named: by name first, then by window title. One program only."""
    q = re.sub(r"\.exe$", "", app.strip().lower())
    if not q:
        return []
    tests = (
        lambda w: q in (w.app.lower(), w.exe),
        lambda w: q in w.app.lower() or q in w.exe or bool(w.app) and w.app.lower() in q,
        lambda w: q in w.title.lower(),
        lambda w: all(p in f"{w.app} {w.title}".lower() for p in q.split()),
    )
    for t in tests:
        hits = [w for w in wins if t(w)]
        if hits:
            # A window the person can see beats a minimized one.
            first = next((w for w in hits if not w.minimized), hits[0])
            return [first] + [w for w in hits if w.pid == first.pid and w.hwnd != first.hwnd]
    return []


def front_pid() -> int:
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return 0
    pid = pid_of(int(hwnd))
    return store_app_pid(int(hwnd), pid) if exe_of(pid) == "applicationframehost" else pid


def rect_of(hwnd: int) -> tuple[int, int, int, int] | None:
    """Left, top, width and height of what can be seen, without the invisible border Windows adds."""
    r = wintypes.RECT()
    if dwmapi.DwmGetWindowAttribute(wintypes.HWND(hwnd), 9, ctypes.byref(r), ctypes.sizeof(r)) != 0 and not user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(r)):
        return None
    return r.left, r.top, r.right - r.left, r.bottom - r.top


def halves(area: tuple[int, int, int, int], where: str) -> tuple[int, int, int, int]:
    """The part of a screen for a window: left, top, width, height."""
    x, y, w, h = area
    return {"left": (x, y, w // 2, h), "right": (x + w // 2, y, w - w // 2, h), "top": (x, y, w, h // 2), "bottom": (x, y + h // 2, w, h - h // 2), "full": area}[where]


def place(hwnd: int, where: str) -> None:
    class INFO(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("all", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]

    user32.MonitorFromWindow.argtypes, user32.MonitorFromWindow.restype = [wintypes.HWND, wintypes.DWORD], wintypes.HANDLE
    user32.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    i = INFO(ctypes.sizeof(INFO))
    user32.GetMonitorInfoW(user32.MonitorFromWindow(hwnd, 2), ctypes.byref(i))
    user32.ShowWindow(hwnd, SW_RESTORE)
    x, y, w, h = halves((i.work.left, i.work.top, i.work.right - i.work.left, i.work.bottom - i.work.top), where)
    # Make up for the invisible border, so two windows side by side leave no gap.
    out, seen = wintypes.RECT(), rect_of(hwnd)
    user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(out))
    if seen:
        x, y, w, h = x - (seen[0] - out.left), y - (seen[1] - out.top), w + (out.right - out.left - seen[2]), h + (out.bottom - out.top - seen[3])
    user32.SetWindowPos(hwnd, None, x, y, w, h, 0x4 | 0x10)


def bring_to_front(hwnd: int, pid: int, exact: bool = False) -> bool:
    """`exact` asks for this window, not just any window of the program."""

    def there() -> bool:
        return int(user32.GetForegroundWindow() or 0) == hwnd if exact else front_pid() == pid

    if user32.IsIconic(wintypes.HWND(hwnd)):
        user32.ShowWindow(hwnd, SW_RESTORE)
        time.sleep(0.2)
    for tap_alt in (False, True):
        if there():
            return True
        if tap_alt:
            # Windows only lets the program with the latest input take the front. A tap on Alt counts.
            from . import inputs

            inputs.tap("alt")
        user32.SetForegroundWindow(hwnd)
        for _ in range(10):
            time.sleep(0.03)
            if there():
                return True
    # One of its own dialogs may stand in front of it, and that is right.
    return front_pid() == pid


def is_elevated(pid: int) -> bool:
    """True when the program runs as administrator and this one does not, so Windows blocks our input."""
    adv = ctypes.WinDLL("advapi32", use_last_error=True)

    def level(p: int) -> int | None:
        h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, p)
        if not h:
            return None
        tok = wintypes.HANDLE()
        try:
            if not adv.OpenProcessToken(wintypes.HANDLE(h), 0x0008, ctypes.byref(tok)):
                return None
            v, n = wintypes.DWORD(0), wintypes.DWORD(0)
            ok = adv.GetTokenInformation(tok, 20, ctypes.byref(v), 4, ctypes.byref(n))
            return int(v.value) if ok else None
        finally:
            if tok:
                kernel32.CloseHandle(tok)
            kernel32.CloseHandle(h)

    return level(os.getpid()) == 0 and level(pid) in (1, None)


def window_image(hwnd: int) -> tuple[bytes, int, int, int, int] | None:
    """The window's own picture as BGRA bytes with width, height, left and top. Works behind other windows."""
    r = wintypes.RECT()
    if not user32.GetWindowRect(wintypes.HWND(hwnd), ctypes.byref(r)):
        return None
    w, h = r.right - r.left, r.bottom - r.top
    if w < 20 or h < 20 or w > 9000 or h > 9000:
        return None

    class HEADER(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("w", wintypes.LONG), ("h", wintypes.LONG), ("planes", wintypes.WORD), ("bits", wintypes.WORD),
                    ("comp", wintypes.DWORD), ("image", wintypes.DWORD), ("xp", wintypes.LONG), ("yp", wintypes.LONG), ("used", wintypes.DWORD), ("imp", wintypes.DWORD)]

    for f in (user32.GetDC, gdi32.CreateCompatibleDC, gdi32.CreateCompatibleBitmap, gdi32.SelectObject):
        f.restype = wintypes.HANDLE
    gdi32.CreateCompatibleDC.argtypes = [wintypes.HANDLE]
    gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
    gdi32.GetDIBits.argtypes = [wintypes.HANDLE, wintypes.HANDLE, wintypes.UINT, wintypes.UINT, ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]
    gdi32.DeleteObject.argtypes = gdi32.DeleteDC.argtypes = [wintypes.HANDLE]
    user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HANDLE, wintypes.UINT]
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HANDLE]
    screen = user32.GetDC(None)
    dc = gdi32.CreateCompatibleDC(screen)
    bmp = gdi32.CreateCompatibleBitmap(screen, w, h)
    old = gdi32.SelectObject(dc, bmp)
    try:
        if not user32.PrintWindow(hwnd, dc, 2):
            return None
        head = HEADER(ctypes.sizeof(HEADER), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        buf = ctypes.create_string_buffer(w * h * 4)
        if not gdi32.GetDIBits(dc, bmp, 0, h, buf, ctypes.byref(head), 0):
            return None
        return buf.raw, w, h, r.left, r.top
    finally:
        gdi32.SelectObject(dc, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(dc)
        user32.ReleaseDC(None, screen)


class _LastInput(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]


def idle_seconds() -> float:
    """How long nobody has touched the mouse or keyboard. Input made by Jini counts too, which only makes it wait longer."""
    i = _LastInput(ctypes.sizeof(_LastInput), 0)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(i)):
        return 0.0
    now = ctypes.windll.kernel32.GetTickCount() & 0xFFFFFFFF
    return ((now - i.dwTime) & 0xFFFFFFFF) / 1000
