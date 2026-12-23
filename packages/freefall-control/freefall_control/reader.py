"""Reads an app through Windows UI Automation and presses, types and scrolls in it without the mouse.

From Freefall `winclient/uia.py` (MIT), modified: the whole app is fetched in one request instead of
one per control, numbers stay the same between looks, plain text is included, an action is never
tried twice, and a click is never posted to a window of another program.
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass, field

from .win32 import class_of

ROLES = {
    50000: "button", 50002: "checkbox", 50003: "dropdown", 50004: "field", 50005: "link", 50007: "item", 50008: "list", 50011: "menu item", 50013: "option",
    50015: "slider", 50016: "field", 50019: "tab", 50020: "text", 50024: "item", 50025: "item", 50023: "list", 50028: "list", 50036: "list", 50029: "item", 50030: "document", 50031: "button",
    50035: "column",
}
TEXT_ROLES = ("field", "document", "dropdown")

P = dict(rid=30000, rect=30001, type=30003, name=30005, focus=30008, enabled=30010, aid=30011, help=30013, native=30020, cls=30012, password=30019, offscreen=30022,
         can_invoke=30031, can_expand=30028, can_scroll=30034, can_select=30036, can_toggle=30041, can_value=30043, can_text=30040, value=30045, readonly=30046, range=30047,
         expanded=30070, vscroll=30058, selected=30079, toggled=30086, control=30016, focusable=30009)
INVOKE, SELECTION, VALUE, RANGE, SCROLL, EXPAND, SELECT, TEXT, TOGGLE, LEGACY = 10000, 10001, 10002, 10003, 10004, 10005, 10010, 10014, 10015, 10018
NOT_THERE = -2147220991  # UIA_E_ELEMENTNOTAVAILABLE
TIMED_OUT = -2146233083  # UIA_E_TIMEOUT: the app took the request but is busy, for example showing a dialog.

MAX_ITEMS, MAX_TEXTS, MAX_NAME, MAX_VALUE = 130, 70, 110, 400


class Problem(Exception):
    """Something the caller should be told in plain words. Nothing was done unless it says so."""


@dataclass
class Item:
    n: int
    role: str
    name: str
    value: str = ""
    flags: list[str] = field(default_factory=list)
    rect: tuple[int, int, int, int] = (0, 0, 0, 0)
    hwnd: int = 0
    el: object = None
    can: set[str] = field(default_factory=set)
    multiline: bool = False
    secret: bool = False

    def line(self) -> str:
        if self.role == "text":
            return f'"{self.name}"'
        s = f"[{self.n}] {self.role}"
        if self.name:
            s += f' "{self.name}"'
        if self.value and self.value != self.name:
            s += f' = "{short(self.value, MAX_VALUE)}"'
        return s + (f" ({', '.join(self.flags)})" if self.flags else "")

    @property
    def middle(self) -> tuple[int, int]:
        x, y, w, h = self.rect
        return x + w // 2, y + h // 2


def tidy(s: object) -> str:
    # Icon fonts and direction marks are noise to a language model.
    return re.sub(r"\s+", " ", re.sub("[\ue000-\uf8ff\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\ufffc]", "", s if isinstance(s, str) else "")).strip()


def short(s: str, n: int) -> str:
    return s if len(s) <= n else f"{s[: n - 1]}…"


class Reader:
    def __init__(self) -> None:
        import comtypes
        import comtypes.client

        self.mod = comtypes.client.GetModule("UIAutomationCore.dll")
        self.uia = comtypes.client.CreateObject("{e22ad333-b25f-460c-83d0-0581107395c9}", interface=self.mod.IUIAutomation)
        self.COMError = comtypes.COMError
        try:
            two = self.uia.QueryInterface(self.mod.IUIAutomation2)
            two.ConnectionTimeout, two.TransactionTimeout = 3000, 6000
            two.AutoSetFocus = False
        except Exception:
            pass
        self.numbers: dict[tuple, int] = {}
        req = self.uia.CreateCacheRequest()
        for p in P.values():
            if p not in (P["value"], P["native"]):
                req.AddProperty(p)
        self.request = req
        safe = req.Clone()
        safe.AddProperty(P["value"])
        safe.AddProperty(P["native"])
        self.with_values = safe

    # ------------------------------------------------------------- reading

    def _where(self, **want):
        conds = [self.uia.CreatePropertyCondition(P[k], v) for k, v in want.items()]
        c = conds[0]
        for x in conds[1:]:
            c = self.uia.CreateAndCondition(c, x)
        return c

    def _find(self, root, cond, req) -> list:
        arr = root.FindAllBuildCache(4, cond, req)
        return [arr.GetElement(i) for i in range(min(arr.Length, 4000))]

    def _get(self, el, key, default=None):
        try:
            v = el.GetCachedPropertyValue(P[key])
        except Exception:
            return default
        return default if v is None else v

    def read(self, wins) -> list[Item]:
        out: list[Item] = []
        listed: set[int] = set()
        texts: set[str] = set()
        if len(self.numbers) > 20000:
            self.numbers.clear()
        for w in wins:
            if w.minimized:
                continue
            try:
                root = self.uia.ElementFromHandle(w.hwnd)
            except Exception:
                continue
            got: list = []
            # Browsers and Electron apps describe themselves only once something asks, so a thin first answer is asked again.
            lazy = class_of(w.hwnd).startswith(("Chrome_WidgetWin", "MozillaWindow"))
            for pause in (0.35, 0.8, 1.4, None) if lazy else (0.3, None):
                try:
                    got = self._find(root, self._where(offscreen=False, control=True, password=False), self.with_values)
                except self.COMError:
                    got = []
                roles = [self._role(e) for e in got]
                if pause is None or (("document" in roles and sum(map(bool, roles)) > 7) if lazy else any(roles)):
                    break
                time.sleep(pause)
            try:
                secret = self._find(root, self._where(password=True), self.request)
            except self.COMError:
                secret = []
            for it in self._items(got, w.hwnd, False, texts) + self._items(secret, w.hwnd, True, texts):
                # A dialog shows up on its own and again inside the window that owns it.
                if it.n not in listed or it.role == "text":
                    out.append(it)
                    listed.add(it.n)
        return out

    def _role(self, el) -> str:
        role = ROLES.get(int(self._get(el, "type", 0) or 0), "")
        if role in ("", "text") and self._get(el, "can_invoke") is True and tidy(self._get(el, "name", "")):
            return "item"
        return role

    def _items(self, els, hwnd: int, secret: bool, seen_text: set[str]) -> list[Item]:
        out: list[Item] = []
        for el in els:
            role = "field" if secret else self._role(el)
            if not role or (role == "list" and not tidy(self._get(el, "name", ""))):
                continue
            r = self._get(el, "rect") or (0, 0, 0, 0)
            rect = tuple(int(v) if v == v and abs(v) < 1e6 else 0 for v in r)
            if rect[2] < 3 or rect[3] < 3:
                continue
            name = short(tidy(self._get(el, "name", "")), MAX_NAME)
            if role == "text":
                # A label usually repeats the control it sits in.
                if not name or name in seen_text or (out and name in out[-1].name):
                    continue
                seen_text.add(name)
                out.append(Item(0, role, name, rect=rect, hwnd=hwnd, el=el))
                continue
            it = Item(self._number(el, hwnd), role, name or short(tidy(self._get(el, "help", "")) or self._id_name(el), 60), rect=rect, hwnd=hwnd, el=el, secret=secret)
            if secret:
                it.value, it.flags = "", ["password, only the user may fill this in"]
                out.append(it)
                continue
            it.can = {k[4:] for k in ("can_invoke", "can_expand", "can_select", "can_toggle", "can_value", "can_text", "can_scroll") if self._get(el, k) is True}
            if role in TEXT_ROLES:
                raw = self._get(el, "value", "") if "value" in it.can else ""
                raw = raw if isinstance(raw, str) else ""
                if not raw and role == "document" and "text" in it.can:
                    raw = self._text(el, 2000)
                it.multiline = role == "document" or "\n" in raw.strip() or "\r" in raw.strip() or self._multiline(el)
                it.value = tidy(raw)
                if self._get(el, "readonly") is True and "value" in it.can:
                    it.flags.append("read only")
            elif role == "slider" and isinstance(self._get(el, "range"), (int, float)):
                it.value = f"{self._get(el, 'range'):g}"
            if "toggle" in it.can:
                it.flags.append({0: "off", 1: "on"}.get(self._get(el, "toggled"), "partly on"))
            if "select" in it.can and self._get(el, "selected") is True:
                it.flags.append("selected")
            if "expand" in it.can and self._get(el, "expanded") in (0, 1):
                it.flags.append("open" if self._get(el, "expanded") == 1 else "closed")
            if self._get(el, "focus") is True and role != "document":
                it.flags.append("cursor is here")
            if self._get(el, "enabled") is False:
                it.flags.append("disabled")
            if role == "item" and not it.name:
                continue
            out.append(it)
        return out

    def _number(self, el, hwnd: int) -> int:
        rid = self._get(el, "rid")
        key = tuple(rid) if rid else (hwnd, object())
        return self.numbers.setdefault(key, len(self.numbers) + 1)

    def _id_name(self, el) -> str:
        """The developer's own id, such as SaveButton, is better than no name. A number is not."""
        s = tidy(self._get(el, "aid", ""))
        return s if re.search(r"[^\W\d]{3}", s) else ""

    def _multiline(self, el) -> bool:
        from .win32 import GWL_STYLE, user32

        h = self._get(el, "native", 0)
        cls = self._get(el, "cls", "") or ""
        return bool(h) and "edit" in str(cls).lower() and bool(user32.GetWindowLongW(int(h), GWL_STYLE) & 4)

    def _pattern(self, el, pid: int, iface: str):
        raw = el.GetCurrentPattern(pid)
        return raw.QueryInterface(getattr(self.mod, iface)) if raw else None

    def _text(self, el, n: int) -> str:
        try:
            p = self._pattern(el, TEXT, "IUIAutomationTextPattern")
            return (p.DocumentRange.GetText(n) or "") if p else ""
        except Exception:
            return ""

    def full_text(self, it: Item, n: int = 12000) -> str:
        if it.secret:
            raise Problem("that is a password field, which I never read")
        s = self._text(it.el, n) if "text" in it.can else ""
        if not s and "value" in it.can:
            s = self.value(it) or ""
        return (s or it.name).replace("\r\n", "\n").replace("\r", "\n")

    # -------------------------------------------------------------- acting

    def value(self, it: Item) -> str | None:
        try:
            p = self._pattern(it.el, VALUE, "IUIAutomationValuePattern")
            return p.CurrentValue if p else None
        except Exception:
            return None

    def check(self, it: Item) -> None:
        """The control must still be there, usable, and not a password."""
        try:
            password, enabled, name = it.el.CurrentIsPassword, it.el.CurrentIsEnabled, short(tidy(it.el.CurrentName), MAX_NAME)
        except Exception:
            raise Problem(f"{it.line()} is gone, the app has changed")
        if password or it.secret:
            raise Problem("that is a password field. Only the user may fill it in")
        if not enabled:
            raise Problem(f"{it.line()} is disabled right now")
        if it.role not in TEXT_ROLES and name and name != it.name:
            # The user said yes to what it was called then.
            raise Problem(f'{it.line()} is now called "{name}"')
        try:
            r = it.el.CurrentBoundingRectangle
            if r.right > r.left and r.bottom > r.top:
                it.rect = (r.left, r.top, r.right - r.left, r.bottom - r.top)
        except Exception:
            pass

    def _once(self, call) -> None:
        """Run an action a single time, and never wait long for it.

        Many apps answer only when the dialog they opened is closed again, so waiting would freeze
        everything. A busy app has still taken the action, so it must not be repeated either.
        """
        failed: list = []

        def go() -> None:
            try:
                call()
            except self.COMError as e:
                if e.hresult not in (TIMED_OUT, NOT_THERE):  # gone because the action closed or replaced it
                    failed.append(e)

        t = threading.Thread(target=go, daemon=True)
        t.start()
        t.join(1.5)
        if failed:
            raise failed[0]

    def _post_click(self, it: Item) -> bool:
        """Classic Windows buttons take a click as a message, which returns at once."""
        from .win32 import user32

        h = int(self._get(it.el, "native", 0) or 0)
        if not h or "button" not in str(self._get(it.el, "cls", "")).lower():
            return False
        user32.PostMessageW(h, 0x00F5, 0, 0)
        return True

    def press(self, it: Item) -> bool:
        """Press without the mouse. False when this control has no such way, so nothing was done."""
        if it.role == "button" and self._post_click(it):
            return True
        order = [("toggle", TOGGLE, "IUIAutomationTogglePattern", "Toggle"), ("invoke", INVOKE, "IUIAutomationInvokePattern", "Invoke"),
                 ("select", SELECT, "IUIAutomationSelectionItemPattern", "Select")]
        if it.role not in ("checkbox", "button"):
            order = [order[1], order[2], order[0]]
        for can, pid, iface, method in order:
            if can in it.can:
                p = self._pattern(it.el, pid, iface)
                if p:
                    self._once(getattr(p, method))
                    return True
        if "expand" in it.can:
            p = self._pattern(it.el, EXPAND, "IUIAutomationExpandCollapsePattern")
            if p:
                self._once(p.Collapse if p.CurrentExpandCollapseState == 1 else p.Expand)
                return True
        return self.default_action(it)

    def default_action(self, it: Item) -> bool:
        """What a double click does, for example opening a file."""
        try:
            p = self._pattern(it.el, LEGACY, "IUIAutomationLegacyIAccessiblePattern")
            if not p or not (p.CurrentDefaultAction or "").strip():
                return False
        except Exception:
            return False
        self._once(p.DoDefaultAction)
        return True

    def focused(self) -> tuple[int, int, int, int] | None:
        """Where the thing with the cursor is on the screen."""
        try:
            r = self.uia.GetFocusedElement().CurrentBoundingRectangle
            return r.left, r.top, r.right - r.left, r.bottom - r.top
        except Exception:
            return None

    def focus(self, it: Item) -> bool:
        try:
            it.el.SetFocus()
            return True
        except Exception:
            return False

    def set_value(self, it: Item, text: str) -> bool:
        """Replace the whole text of a field. True only when the field then really holds it."""
        if "value" not in it.can:
            return False
        try:
            p = self._pattern(it.el, VALUE, "IUIAutomationValuePattern")
            if not p or p.CurrentIsReadOnly:
                return False
            self._once(lambda: p.SetValue(text))
        except self.COMError:
            return False
        time.sleep(0.08)
        return tidy(self.value(it)) == tidy(text)

    def scroll(self, wins, it: Item | None, direction: str, pages: int) -> str:
        """What happened, or nothing when this app has no such way."""
        up = direction in ("up", "left")
        amount = 0 if up else 3
        target = None
        try:
            if it is not None:
                walker, el = self.uia.ControlViewWalker, it.el
                for _ in range(12):
                    p = self._pattern(el, SCROLL, "IUIAutomationScrollPattern")
                    if p and (p.CurrentVerticallyScrollable if direction in ("up", "down") else p.CurrentHorizontallyScrollable):
                        target = p
                        break
                    el = walker.GetParentElement(el)
                    if not el:
                        break
            else:
                best = 0
                for w in wins:
                    root = self.uia.ElementFromHandle(w.hwnd)
                    arr = root.FindAll(7, self._where(can_scroll=True, offscreen=False))
                    for i in range(min(arr.Length, 60)):
                        el = arr.GetElement(i)
                        p = self._pattern(el, SCROLL, "IUIAutomationScrollPattern")
                        if not p or not (p.CurrentVerticallyScrollable if direction in ("up", "down") else p.CurrentHorizontallyScrollable):
                            continue
                        r = el.CurrentBoundingRectangle
                        size = (r.right - r.left) * (r.bottom - r.top)
                        if size > best:
                            best, target = size, p
            if target is None:
                return ""
            tall = direction in ("up", "down")

            def at() -> float:
                return target.CurrentVerticalScrollPercent if tall else target.CurrentHorizontalScrollPercent

            start = at()
            # Going to a place works better than asking for "one page" many times, which gliding apps drop.
            view = target.CurrentVerticalViewSize if tall else target.CurrentHorizontalViewSize
            step = 85 * view / max(1.0, 100 - view) * pages
            goal = max(0.0, min(100.0, start + (-step if up else step)))
            try:
                # In small steps, so the person sees where it goes instead of a jump.
                long = min(0.45, 0.18 + 0.05 * pages)
                t0 = time.perf_counter()
                while (t := (time.perf_counter() - t0) / long) < 1:
                    now = start + (goal - start) * (1 - (1 - t) ** 3)
                    target.SetScrollPercent(*((-1, now) if tall else (now, -1)))
                    time.sleep(0.008)
                target.SetScrollPercent(*((-1, goal) if tall else (goal, -1)))
            except self.COMError:
                for _ in range(pages):
                    target.Scroll(*((2, amount) if tall else (amount, 2)))
                    time.sleep(0.12)
            last = at()
            for k in range(40):
                time.sleep(0.03)
                now = at()
                if now == last and (now != start or k > 14):
                    break
                last = now
            end = at()
            if end == start:
                return f"could not scroll {direction} any further"
            return f"scrolled {direction}" + (" to the end" if end >= 99.9 or (up and end <= 0.1) else "")
        except self.COMError:
            return ""
