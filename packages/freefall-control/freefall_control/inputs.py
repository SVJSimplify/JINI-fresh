"""Real mouse and keyboard input through SendInput, and the stop watch for the user's own input.

From Freefall `act/windows.py`, `act/keys.py` and `act/interrupt_win.py` (MIT), modified.
"""

from __future__ import annotations

import ctypes
import sys
import threading
import time
from ctypes import wintypes

from .win32 import OUR_TAG

PTR = ctypes.c_size_t
TYPE_GAP_S = 0.012  # Freefall measured this as exact in Windows 11 Notepad; faster drops letters.

VK = {c: ord(c.upper()) for c in "abcdefghijklmnopqrstuvwxyz0123456789"}
VK.update({f"f{i}": 0x6F + i for i in range(1, 13)})
VK.update({
    "enter": 0x0D, "tab": 0x09, "space": 0x20, "backspace": 0x08, "escape": 0x1B, "delete": 0x2E, "insert": 0x2D,
    "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22, "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
    "ctrl": 0xA2, "shift": 0xA0, "alt": 0xA4, "win": 0x5B, "volumeup": 0xAF, "volumedown": 0xAE, "mute": 0xAD, "playpause": 0xB3,
    "nexttrack": 0xB0, "previoustrack": 0xB1, "=": 0xBB, "-": 0xBD, "[": 0xDB, "]": 0xDD, "'": 0xDE, ";": 0xBA, "\\": 0xDC, ",": 0xBC, "/": 0xBF, ".": 0xBE, "`": 0xC0,
})
ALIAS = {
    "return": "enter", "ret": "enter", "esc": "escape", "del": "delete", "bksp": "backspace", "control": "ctrl", "ctl": "ctrl", "cmd": "ctrl", "command": "ctrl",
    "option": "alt", "windows": "win", "super": "win", "meta": "win", "pgup": "pageup", "pgdn": "pagedown", "page_up": "pageup", "page_down": "pagedown",
    "arrowleft": "left", "arrowright": "right", "arrowup": "up", "arrowdown": "down", "spacebar": "space", "plus": "=", "minus": "-", "comma": ",", "period": ".", "slash": "/",
    "play": "playpause", "pause": "playpause",
}
MODIFIERS = ("ctrl", "shift", "alt", "win")
EXTENDED = {0x2D, 0x2E, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x5B, 0xB0, 0xB1, 0xB3, 0xAD, 0xAE, 0xAF}


def parse_keys(combo: str) -> list[str]:
    """"Ctrl+Shift+T" -> ["ctrl", "shift", "t"]. Raises ValueError naming the part it does not know."""
    keys = []
    text = combo.strip().lower().replace(" ", "")
    if text.endswith("++"):
        text = text[:-1] + "="
    for part in text.split("+"):
        k = ALIAS.get(part.strip("{}"), part.strip("{}"))
        if k not in VK:
            raise ValueError(f'"{part}" is not a key I know. Write keys like enter, ctrl+s or alt+tab')
        keys.append(k)
    mods, rest = [k for k in keys if k in MODIFIERS], [k for k in keys if k not in MODIFIERS]
    if len(rest) > 1:
        raise ValueError("press one key at a time, with ctrl, shift, alt or win if needed. To write words, use type")
    return mods + rest


class MOUSE(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("data", wintypes.DWORD), ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", PTR)]


class KEY(ctypes.Structure):
    _fields_ = [("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", PTR)]


class _U(ctypes.Union):
    _fields_ = [("m", MOUSE), ("k", KEY)]


class INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", wintypes.DWORD), ("u", _U)]


class Blocked(Exception):
    """Windows did not take the input."""


def _send(items: list[INPUT]) -> None:
    from .win32 import user32

    arr = (INPUT * len(items))(*items)
    if user32.SendInput(len(items), arr, ctypes.sizeof(INPUT)) != len(items):
        raise Blocked("Windows blocked the input. The app may be running as administrator")


def _key(vk: int = 0, scan: int = 0, flags: int = 0) -> INPUT:
    i = INPUT(type=1)
    i.k = KEY(vk, scan, flags | (1 if vk in EXTENDED else 0), 0, OUR_TAG)
    return i


def _vk(vk: int, up: bool) -> INPUT:
    from .win32 import user32

    return _key(vk, user32.MapVirtualKeyW(vk, 0) & 0xFF, 2 if up else 0)


def tap(name: str) -> None:
    _send([_vk(VK[name], False), _vk(VK[name], True)])


def press(keys: list[str]) -> None:
    down: list[str] = []
    try:
        for k in keys:
            down.append(k)
            _send([_vk(VK[k], False)])
            time.sleep(0.02)
    finally:
        # Whatever happened, no key stays held down.
        for k in reversed(down):
            try:
                _send([_vk(VK[k], True)])
            except Blocked:
                pass


def type_text(text: str, check) -> None:
    """Type as the user would. `check` runs every few letters and raises to stop."""
    for n, ch in enumerate(text.replace("\r\n", "\n")):
        if n % 12 == 0:
            check()
        if ch in "\n\t":
            tap("enter" if ch == "\n" else "tab")
        else:
            units = ch.encode("utf-16-le")
            _send([_key(scan=units[i] | units[i + 1] << 8, flags=f) for i in range(0, len(units), 2) for f in (4, 6)])
        time.sleep(TYPE_GAP_S)


def _mouse(flags: int, x: int = 0, y: int = 0, data: int = 0) -> INPUT:
    i = INPUT(type=0)
    i.m = MOUSE(x, y, data & 0xFFFFFFFF, flags, 0, OUR_TAG)
    return i


def _at(x: int, y: int) -> INPUT:
    from .win32 import user32

    left, top, w, h = (user32.GetSystemMetrics(i) for i in (76, 77, 78, 79))
    nx, ny = (max(0, min(65535, round((v - o) * 65535 / max(1, s - 1)))) for v, o, s in ((x, left, w), (y, top, h)))
    return _mouse(0x0001 | 0x8000 | 0x4000, nx, ny)


def click(x: int, y: int, button: str = "left", times: int = 1) -> None:
    down, up = {"left": (2, 4), "right": (8, 16)}[button]
    _send([_at(x, y)])
    time.sleep(0.04)
    for _ in range(times):
        _send([_mouse(down), _mouse(up)])
        time.sleep(0.05)


def wheel(x: int, y: int, notches: int) -> None:
    _send([_at(x, y)])
    # Thirds of a notch, as a touchpad sends them. Apps that glide do so, others add them up.
    for _ in range(abs(notches) * 3):
        _send([_mouse(0x0800, data=40 if notches > 0 else -40)])
        time.sleep(0.01)


class StopWatch:
    """While Jini uses the real mouse or keyboard, any click or key from the user stops it.

    Listen only: nothing the user does is blocked or changed, and nothing is recorded. The
    hooks exist only for the seconds in which real input is being sent.
    """

    def __init__(self) -> None:
        self.hit = threading.Event()
        self._ready = threading.Event()
        self._thread: threading.Thread | None = None
        self._tid = 0

    def __enter__(self) -> "StopWatch":
        if sys.platform == "win32":
            self._thread = threading.Thread(target=self._run, daemon=True)
            self._thread.start()
            self._ready.wait(2)
        return self

    def __exit__(self, *_) -> None:
        if self._tid:
            from .win32 import user32

            user32.PostThreadMessageW(self._tid, 0x0012, 0, 0)
            self._thread and self._thread.join(2)

    def _run(self) -> None:
        from .win32 import kernel32, user32

        LRESULT = ctypes.c_ssize_t
        PROC = ctypes.WINFUNCTYPE(LRESULT, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
        user32.SetWindowsHookExW.argtypes = [ctypes.c_int, PROC, wintypes.HINSTANCE, wintypes.DWORD]
        user32.SetWindowsHookExW.restype = wintypes.HANDLE
        user32.UnhookWindowsHookEx.argtypes = [wintypes.HANDLE]
        user32.CallNextHookEx.argtypes = [wintypes.HANDLE, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM]
        user32.CallNextHookEx.restype = LRESULT
        kernel32.GetModuleHandleW.restype = wintypes.HANDLE
        # Offset of dwExtraInfo in KBDLLHOOKSTRUCT and MSLLHOOKSTRUCT on 64-bit Windows.
        def proc(offset: int, kinds: set[int]):
            def cb(code, wparam, lparam):
                # 0xE7 is text put in by dictation or a phone keyboard: words, not a hand on the keys.
                if code >= 0 and int(wparam) in kinds and PTR.from_address(lparam + offset).value != OUR_TAG and not (offset == 16 and wintypes.DWORD.from_address(lparam).value == 0xE7):
                    self.hit.set()
                return user32.CallNextHookEx(None, code, wparam, lparam)

            return PROC(cb)

        keys, mouse = proc(16, {0x0100, 0x0104}), proc(24, {0x0201, 0x0204, 0x0207})
        msg = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)
        mod = kernel32.GetModuleHandleW(None)
        hooks = [user32.SetWindowsHookExW(13, keys, mod, 0), user32.SetWindowsHookExW(14, mouse, mod, 0)]
        self._tid = kernel32.GetCurrentThreadId()
        self._ready.set()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            pass
        for h in hooks:
            if h:
                user32.UnhookWindowsHookEx(h)
