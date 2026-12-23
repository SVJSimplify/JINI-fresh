"""Jini's own pointer: a small arrow that glides to what Jini uses, so the person can follow along.

It is only a picture on top of everything. Clicks go through it, it never takes the keyboard, and the
person's own mouse stays free. Written for Jini.
"""

from __future__ import annotations

import ctypes
import math
import queue
import sys
import threading
import time
from ctypes import wintypes

from .pointer_art import ART, FRAMES, TIP

LINGERS_S = 9.0  # stays between steps, while Jini thinks
FADE_S = 0.35


def glide_time(distance: float) -> float:
    """Seconds for a distance in pixels: quick for near things, never slow for far ones."""
    return 0.0 if distance < 2 else min(0.52, 0.16 + distance / 3600)


def on_the_way(a: tuple[float, float], b: tuple[float, float], t: float) -> tuple[int, int]:
    """Where the pointer is after the part `t` of the way: starts and stops softly, along a slight bow like a hand."""
    e = 4 * t * t * t if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2
    dx, dy = b[0] - a[0], b[1] - a[1]
    d = math.hypot(dx, dy) or 1
    bow = math.sin(math.pi * e) * min(36, d * 0.07) * (1 if dx >= 0 else -1)
    return round(a[0] + dx * e + dy / d * bow), round(a[1] + dy * e - dx / d * bow)


class Pointer:
    def __init__(self) -> None:
        self.on = sys.platform == "win32"
        self._todo: queue.Queue = queue.Queue()
        self._thread: threading.Thread | None = None
        self.at: tuple[int, int] | None = None

    def go(self, x: int, y: int, check=None) -> None:
        """Glide there and return on arrival. `check` raises to stop on the way."""
        if self.on:
            self._ask(("go", x, y), check)

    def press(self) -> None:
        if self.on:
            self._ask(("press",), wait=False)

    def hide(self) -> None:
        if self._thread and self._thread.is_alive():
            self._ask(("hide",), wait=False)

    def _ask(self, what: tuple, check=None, wait: bool = True) -> None:
        if not self._thread or not self._thread.is_alive():
            self._thread = threading.Thread(target=self._run, daemon=True)
            self._thread.start()
        done = threading.Event()
        self._todo.put((what, done))
        end = time.monotonic() + 1.5
        # Whatever goes wrong with the picture, the work goes on.
        while wait and not done.wait(0.03) and time.monotonic() < end:
            if check:
                check()

    # ------------------------------------------------------------ its own thread

    def _run(self) -> None:
        try:
            w = _Window()
        except Exception:
            self.on = False
            while True:
                try:
                    self._todo.get_nowait()[1].set()
                except queue.Empty:
                    return
        while True:
            try:
                what, done = self._todo.get(timeout=LINGERS_S if w.shown else None)
            except queue.Empty:
                w.fade()
                continue
            try:
                if what[0] == "go":
                    w.glide(self.at if w.shown and self.at else w.mouse(), (what[1], what[2]))
                    self.at = (what[1], what[2])
                elif what[0] == "press" and w.shown:
                    w.ring()
                elif what[0] == "hide":
                    w.fade()
            except Exception:
                pass
            finally:
                done.set()
                w.pump()


class _Window:
    def __init__(self) -> None:
        import zlib
        from base64 import b85decode

        from .win32 import dpi_aware, dwmapi, gdi32, kernel32, user32

        dpi_aware()
        self.u, self.g, self.dwm = user32, gdi32, dwmapi
        self.unpack = lambda k: (ART[k][0], ART[k][1], zlib.decompress(b85decode(ART[k][2])))
        self.pictures: dict[float, tuple[int, int, list[int]]] = {}
        self.shown = False
        self.k = 1.0
        self.frame = 0
        LRESULT = ctypes.c_ssize_t
        PROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

        class CLASS(ctypes.Structure):
            _fields_ = [("style", wintypes.UINT), ("proc", PROC), ("a", ctypes.c_int), ("b", ctypes.c_int), ("inst", wintypes.HINSTANCE), ("icon", wintypes.HANDLE),
                        ("cursor", wintypes.HANDLE), ("brush", wintypes.HANDLE), ("menu", wintypes.LPCWSTR), ("name", wintypes.LPCWSTR)]

        # Prototypes of their own, so nothing set elsewhere in the program changes under this thread.
        u = ctypes.WinDLL("user32", use_last_error=True)
        u.DefWindowProcW.argtypes, u.DefWindowProcW.restype = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM], LRESULT
        u.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HANDLE, wintypes.HINSTANCE, ctypes.c_void_p]
        u.CreateWindowExW.restype = wintypes.HWND
        u.UpdateLayeredWindow.argtypes = [wintypes.HWND, wintypes.HDC, ctypes.c_void_p, ctypes.c_void_p, wintypes.HDC, ctypes.c_void_p, wintypes.COLORREF, ctypes.c_void_p, wintypes.DWORD]
        u.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
        u.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        u.GetDC.restype = wintypes.HDC
        self.w = u
        g = ctypes.WinDLL("gdi32", use_last_error=True)
        g.CreateCompatibleDC.argtypes, g.CreateCompatibleDC.restype = [wintypes.HDC], wintypes.HDC
        g.CreateDIBSection.argtypes, g.CreateDIBSection.restype = [wintypes.HDC, ctypes.c_void_p, wintypes.UINT, ctypes.c_void_p, wintypes.HANDLE, wintypes.DWORD], wintypes.HANDLE
        g.SelectObject.argtypes, g.SelectObject.restype = [wintypes.HDC, wintypes.HANDLE], wintypes.HANDLE
        self.gdi = g
        self._proc = PROC(lambda h, m, a, b: u.DefWindowProcW(h, m, a, b))
        k32 = ctypes.WinDLL("kernel32")
        k32.GetModuleHandleW.restype = wintypes.HINSTANCE
        inst = k32.GetModuleHandleW(None)
        c = CLASS(0, self._proc, 0, 0, inst, None, None, None, None, "JiniPointer")
        u.RegisterClassW(ctypes.byref(c))
        # Layered, click-through, always on top, not in the task bar, never active.
        self.hwnd = u.CreateWindowExW(0x80000 | 0x20 | 0x8 | 0x80 | 0x08000000, "JiniPointer", None, 0x80000000, 0, 0, 1, 1, None, None, inst, None)
        if not self.hwnd:
            raise OSError("no window for the pointer")
        self.dc = g.CreateCompatibleDC(None)
        try:
            ctypes.WinDLL("winmm").timeBeginPeriod(1)
        except OSError:
            pass

    def mouse(self) -> tuple[int, int]:
        p = wintypes.POINT()
        self.u.GetCursorPos(ctypes.byref(p))
        return p.x, p.y

    def pump(self) -> None:
        msg = wintypes.MSG()
        while self.w.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            self.w.DispatchMessageW(ctypes.byref(msg))

    def _scale(self, x: int, y: int) -> float:
        try:
            self.w.MonitorFromPoint.argtypes, self.w.MonitorFromPoint.restype = [wintypes.POINT, wintypes.DWORD], wintypes.HANDLE
            mon, dx, dy = self.w.MonitorFromPoint(wintypes.POINT(x, y), 2), wintypes.UINT(96), wintypes.UINT(96)
            ctypes.WinDLL("shcore").GetDpiForMonitor(wintypes.HANDLE(mon), 0, ctypes.byref(dx), ctypes.byref(dy))
            want = dx.value / 96
        except Exception:
            want = 1.0
        return min(ART, key=lambda k: abs(k - want))

    def _bitmaps(self, k: float) -> tuple[int, int, list[int]]:
        if k not in self.pictures:
            w, h, raw = self.unpack(k)

            class HEAD(ctypes.Structure):
                _fields_ = [("size", wintypes.DWORD), ("w", wintypes.LONG), ("h", wintypes.LONG), ("planes", wintypes.WORD), ("bits", wintypes.WORD), ("rest", wintypes.DWORD * 6)]

            size, out = w * h * 4, []
            for n in range(FRAMES):
                head, at = HEAD(40, w, -h, 1, 32), ctypes.c_void_p()
                bmp = self.gdi.CreateDIBSection(None, ctypes.byref(head), 0, ctypes.byref(at), None, 0)
                ctypes.memmove(at, raw[n * size:(n + 1) * size], size)
                out.append(bmp)
            self.pictures[k] = (w, h, out)
        return self.pictures[k]

    def draw(self, x: int, y: int, alpha: int = 255) -> None:
        w, h, bmps = self._bitmaps(self.k)
        self.gdi.SelectObject(self.dc, bmps[self.frame])
        at, size, zero = wintypes.POINT(round(x - TIP[0] * self.k), round(y - TIP[1] * self.k)), wintypes.SIZE(w, h), wintypes.POINT(0, 0)
        blend = (ctypes.c_ubyte * 4)(0, 0, alpha, 1)
        self.w.UpdateLayeredWindow(self.hwnd, None, ctypes.byref(at), ctypes.byref(size), self.dc, ctypes.byref(zero), 0, ctypes.byref(blend), 2)
        self.pos = (x, y)

    def _beat(self, since: float) -> None:
        """One picture for every time the screen is drawn, so the movement is even."""
        if self.dwm.DwmFlush() != 0 or time.perf_counter() - since < 0.002:
            time.sleep(0.007)

    def _top(self) -> None:
        if not self.shown:
            self.w.ShowWindow(self.hwnd, 8)
            self.shown = True
        self.w.SetWindowPos(self.hwnd, wintypes.HWND(-1), 0, 0, 0, 0, 0x1 | 0x2 | 0x10)

    def glide(self, a: tuple[int, int], b: tuple[int, int]) -> None:
        self.k, self.frame = self._scale(*b), 0
        fresh = not self.shown
        self.draw(*a, 0 if fresh else 255)
        self._top()
        long = max(glide_time(math.hypot(b[0] - a[0], b[1] - a[1])), 0.15 if fresh else 0)
        t0 = time.perf_counter()
        while True:
            now = time.perf_counter()
            t = 1.0 if long == 0 else min(1.0, (now - t0) / long)
            self.draw(*on_the_way(a, b, t), min(255, int(255 * t * 2.5)) if fresh else 255)
            if t >= 1:
                return
            self._beat(now)

    def ring(self) -> None:
        for n in range(1, FRAMES):
            t0 = time.perf_counter()
            self.frame = n
            self.draw(*self.pos)
            while time.perf_counter() - t0 < 0.026:
                self._beat(time.perf_counter())
        self.frame = 0
        self.draw(*self.pos)

    def fade(self) -> None:
        if not self.shown:
            return
        t0 = time.perf_counter()
        while (t := (time.perf_counter() - t0) / FADE_S) < 1:
            now = time.perf_counter()
            self.draw(*self.pos, int(255 * (1 - t)))
            self._beat(now)
        self.w.ShowWindow(self.hwnd, 0)
        self.shown = False
