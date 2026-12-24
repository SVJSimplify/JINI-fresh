"""Looks at apps and carries out steps in them. Holds no opinion on what is allowed: Jini asks first."""

from __future__ import annotations

import re
import threading
import time

from . import inputs
from .pointer import Pointer
from .reader import MAX_ITEMS, MAX_TEXTS, Item, Problem, Reader, short, tidy
from .win32 import SW_RESTORE, SW_SHOWNOACTIVATE, Win, bring_to_front, front_pid, is_elevated, match, pid_of, place, rect_of, title_of, user32, windows

DOES = ("click", "double_click", "right_click", "type", "keys", "scroll", "wait")
NEEDS_ITEM = ("click", "double_click", "right_click")


class Control:
    def __init__(self, hidden_pids: set[int] | None = None) -> None:
        self.hidden = hidden_pids or set()
        self.reader = Reader()
        self.stop = threading.Event()
        self.pointer = Pointer()
        self.watch: inputs.StopWatch | None = None
        self.show = False
        self.seen: dict[int, list[Item]] = {}  # last look, per program

    # ------------------------------------------------------------- looking

    def windows(self) -> list[dict]:
        front = front_pid()
        return [dict(app=w.app, title=short(w.title, 120), exe=w.exe, pid=w.pid, minimized=w.minimized, front=w.pid == front) for w in windows(self.hidden)]

    def _wins(self, app: str = "", pid: int = 0) -> list[Win]:
        all_wins = windows(self.hidden)
        wins = [w for w in all_wins if w.pid == pid] if pid else match(all_wins, app)
        if not wins:
            names = list(dict.fromkeys(w.app for w in all_wins))
            raise Problem(f"{app or 'That app'} has no open window. Open now: {', '.join(names) or 'nothing'}")
        return wins

    def _read(self, wins: list[Win]) -> list[Item]:
        if all(w.minimized for w in wins):
            user32.ShowWindow(wins[0].hwnd, SW_SHOWNOACTIVATE)
            time.sleep(0.4)
            wins[0].minimized = False
        items = self.reader.read(wins)
        if sum(1 for i in items if i.role != "text") < 5:
            items += self._from_picture(wins, items)
        self._keep_numbers(self.seen.get(wins[0].pid) or [], items)
        self.seen[wins[0].pid] = items
        return items

    @staticmethod
    def _keep_numbers(old: list[Item], new: list[Item]) -> None:
        """Some apps hand out a new identity at every look. The same thing keeps its number all the same."""
        here = {i.n for i in new}
        spare: dict[tuple, list[int]] = {}
        for i in old:
            if i.n and i.n not in here:
                spare.setdefault((i.hwnd, i.role, i.name), []).append(i.n)
        known = {i.n for i in old}
        for i in new:
            free = spare.get((i.hwnd, i.role, i.name))
            if i.n and i.n not in known and free:
                i.n = free.pop(0)

    def _from_picture(self, wins: list[Win], known: list[Item]) -> list[Item]:
        from .words import read_words

        names = " ".join(i.name for i in known).lower()
        out = []
        for w in wins:
            if w.minimized:
                continue
            try:
                lines = read_words(w.hwnd)
            except Exception:
                continue
            for text, rect in lines:
                text = tidy(text)
                if len(text) > 1 and text.lower() not in names:
                    key = (w.hwnd, "words", text, rect[0] // 24, rect[1] // 24)
                    out.append(Item(self.reader.numbers.setdefault(key, len(self.reader.numbers) + 1), "words", short(text, 110), rect=rect, hwnd=w.hwnd))
        return out

    def look(self, app: str = "", pid: int = 0, find: str = "", read: int = 0) -> dict:
        wins = self._wins(app, pid)
        items = self._read(wins)
        head = dict(app=wins[0].app, exe=wins[0].exe, pid=wins[0].pid, title=wins[0].title)
        if read:
            it = self._pick(items, read)
            return {**head, "count": 1, "text": f"{it.line()}\nWhole text:\n{self.reader.full_text(it)}"}
        return {**head, "count": sum(1 for i in items if i.role != "text"), "text": self._show(wins, items, find)}

    @staticmethod
    def _show(wins: list[Win], items: list[Item], find: str = "") -> str:
        want = [p for p in find.lower().split() if p]
        out, n_items, n_text, left = [], 0, 0, 0
        for w in wins:
            mine = [i for i in items if i.hwnd == w.hwnd]
            if want:
                mine = [i for i in mine if all(p in f"{i.name} {i.value} {i.role}".lower() for p in want)]
            if len(wins) > 1 and (mine or not want):
                out.append(f'Window "{short(w.title, 100)}"{" (minimized)" if w.minimized else ""}:')
            for i in mine:
                if i.role == "text":
                    n_text += 1
                    if n_text <= MAX_TEXTS or want:
                        out.append(i.line())
                    continue
                n_items += 1
                if n_items <= MAX_ITEMS:
                    out.append(i.line())
                else:
                    left += 1
        if left:
            out.append(f"...and {left} more. Use find to search them, or scroll")
        if not n_items and not n_text:
            out.append(f'Nothing here matches "{find}"' if want else "This app shows nothing that can be read")
        return "\n".join(out)

    # -------------------------------------------------------------- acting

    @staticmethod
    def _pick(items: list[Item], on, do: str = "") -> Item:
        s = str(on).strip().strip("[]#")
        if s.isdigit():
            for i in items:
                if i.n and i.n == int(s):
                    return i
        q = tidy(str(on)).strip("\"'").lower()
        named = [i for i in items if i.role != "text"]
        if do == "type":
            named = [i for i in named if i.role in ("field", "document")] or named
        word = re.compile(rf"(?<!\w){re.escape(q)}(?!\w)")
        tests = [lambda i: i.name.lower() == q]
        if not q.isdigit():
            tests += [lambda i: len(q) >= 4 and i.name.lower().startswith(q), lambda i: bool(word.search(i.name.lower()))]
        for test in tests:
            hits = [i for i in named if q and test(i)]
            if len(hits) > 1 and len({(i.role, i.name) for i in hits}) > 1:
                exact = [i for i in hits if "disabled" not in i.flags]
                if len({(i.role, i.name) for i in exact}) > 1:
                    raise Problem(f'"{on}" could be any of: {"; ".join(i.line() for i in exact[:6])}. Use the number')
                hits = exact or hits
            if hits:
                return hits[0]
        raise Problem(f'there is no "{on}" in this app right now')

    def _plan(self, steps: list[dict], items: list[Item]) -> list[tuple[dict, Item | None]]:
        plan = []
        for k, s in enumerate(steps, 1):
            try:
                do = s.get("do")
                if do not in DOES:
                    raise Problem(f"I cannot do \"{do}\". I can do: {', '.join(DOES)}")
                on = s.get("on")
                item = None
                if on not in (None, ""):
                    try:
                        item = self._pick(items, on, do)
                    except Problem:
                        # A later step may point at something an earlier one brings up.
                        if k == 1:
                            raise
                        s = {**s, "later": True}
                elif do in NEEDS_ITEM:
                    raise Problem(f'"{do}" needs "on": the number or name of what to {do.replace("_", " ")}')
                if do == "keys":
                    inputs.parse_keys(str(s.get("keys") or ""))
                if do == "type" and not isinstance(s.get("text"), str):
                    raise Problem('"type" needs "text"')
                if item and item.secret:
                    raise Problem("that is a password field. Only the user may fill it in")
                plan.append((s, item))
            except (Problem, ValueError) as e:
                raise Problem(f"Step {k}: {e}. Nothing was done")
        return plan

    def check(self, app: str, steps: list[dict]) -> dict:
        """What these steps would do, in words, so the user can be asked about the right thing."""
        wins = self._wins(app)
        pid = wins[0].pid
        items = self.seen.get(pid)
        if items is None and all(s.get("on") in (None, "") for s in steps):
            items = []  # keys and scrolling need no look first
        try:
            plan = self._plan(steps, items if items is not None else self._read(wins))
        except Problem:
            plan = self._plan(steps, self._read(wins))  # the last look may be out of date
        return dict(app=wins[0].app, exe=wins[0].exe, pid=pid, hwnd=wins[0].hwnd, title=wins[0].title,
                    steps=[dict(do=s["do"], name=i.name if i else str(s.get("on") or ""), role=i.role if i else "", text=s.get("text", ""), keys=s.get("keys", "")) for s, i in plan])

    def act(self, pid: int, steps: list[dict], mouse: bool = True, show: bool = True, quick: bool = False, hwnd: int = 0) -> dict:
        """`show` lets the person follow: the app comes to the front and Jini's pointer goes to what is used.
        `quick` skips the look afterwards, for plain commands nobody has to think about."""
        wins = self._wins(pid=pid)
        wins.sort(key=lambda w: w.hwnd != hwnd)  # the window the user was asked about comes first
        if hwnd and wins[0].hwnd == hwnd and mouse and not is_elevated(pid) and any(s.get("do") in ("keys", "type") or s.get("do") in NEEDS_ITEM for s in steps):
            bring_to_front(hwnd, pid, exact=True)
        self.show = show and mouse and self.pointer.on
        if not self.show:
            return self._act(pid, wins, steps, mouse, quick)
        # The person sees it happen, so a click or a key of theirs at any moment means "let me".
        with inputs.StopWatch() as self.watch:
            try:
                if front_pid() != pid and not is_elevated(pid):
                    bring_to_front(wins[0].hwnd, pid)
                return self._act(pid, wins, steps, mouse, quick)
            finally:
                self.watch = None

    def _act(self, pid: int, wins: list[Win], steps: list[dict], mouse: bool, quick: bool) -> dict:
        blind = quick and all(s.get("on") in (None, "") for s in steps)
        before = self.seen.get(pid) or ([] if blind else self._read(wins))
        plan = self._plan(steps, before)
        old = {i.n: i.line() for i in before if i.n}
        old_text = {i.name for i in before if i.role == "text"}
        done: list[str] = []
        problem = ""
        for k, (s, item) in enumerate(plan, 1):
            try:
                self._check_stop()
                if s.get("later"):
                    time.sleep(0.25)
                    item = self._pick(self._read(self._wins(pid=pid)), s["on"], s["do"])
                    if item.name != str(s["on"]) and item.name.lower() != str(s["on"]).lower():
                        raise Problem(f'"{s["on"]}" only appeared as {item.line()}. Look again and use its number')
                done.append(self._step(wins, pid, s, item, mouse))
                if k < len(plan):
                    time.sleep(0.05 if self.show else 0.12)
            except (Problem, inputs.Blocked, ValueError) as e:
                problem = f"Step {k} did not happen: {e}"
                break
            except self.reader.COMError as e:
                problem = f"Step {k} failed: the app did not answer ({e.hresult & 0xFFFFFFFF:#x})"
                break
        head = dict(done=done, problem=problem)
        if quick and done and not problem:
            self.seen.pop(pid, None)  # what was known about it is out of date now
            return {**head, "closed": False, "changed": True, "text": ""}
        # Apps answer in their own time. Look soon, and again for a moment before saying nothing happened.
        for pause in (0.12, 0.2, 0.35, 0.5, 0.6) if done else (0.05,):
            time.sleep(pause)
            try:
                wins = self._wins(pid=pid)
            except Problem:
                return {**head, "closed": True, "changed": True, "text": "The app has no window any more"}
            after = self._read(wins)
            new = {i.n: i.line() for i in after if i.n}
            lines = [v for n, v in new.items() if old.get(n) != v]
            texts = [i.line() for i in after if i.role == "text" and i.name not in old_text]
            gone = [v for n, v in old.items() if n not in new]
            changed = bool(lines or texts or gone)
            # A dialog on its way can leave the app unreadable for a moment. That is not the answer yet.
            between = len(gone) > 5 and len(gone) > len(old) * 0.6 and not any(i.role not in ("text", "words") for i in after)
            if (changed and not between) or self.stop.is_set():
                break
        if len(lines) + len(texts) > 45:
            text = "The app now shows:\n" + self._show(wins, after)
        elif changed:
            text = "\n".join((["New or changed:"] + lines + texts if lines or texts else []) + ([f"Gone: {'; '.join(gone[:12])}{f' and {len(gone) - 12} more' if len(gone) > 12 else ''}"] if gone else []))
        else:
            text = "Nothing I can read changed in the app"
        return {**head, "closed": False, "changed": changed, "text": text}

    def _check_stop(self, watch: inputs.StopWatch | None = None) -> None:
        if self.stop.is_set():
            raise Problem("stopped")
        if any(w and w.hit.is_set() for w in (watch, self.watch)):
            raise Problem("the user used the mouse or keyboard, so I let go")

    def _front(self, wins: list[Win], pid: int) -> None:
        if is_elevated(pid):
            raise Problem("this app runs as administrator, so Windows does not let me use it")
        if front_pid() != pid and not bring_to_front(wins[0].hwnd, pid):
            raise Problem("Windows would not bring the app to the front")

    def _step(self, wins: list[Win], pid: int, s: dict, it: Item | None, mouse: bool) -> str:
        do, r = s["do"], self.reader
        what = it.line() if it else ""
        if it and it.role != "words":
            r.check(it)
        shown = self.show
        if shown and it and do != "wait" and it.rect[2] > 0 and self._on_screen(*it.middle):
            self.pointer.go(*it.middle, self._check_stop)

        def pressed() -> None:
            if shown:
                self.pointer.press()

        def by_hand(why: str) -> None:
            if not mouse:
                raise Problem(f"{why} needs the real mouse or keyboard, which is off in Settings")
            self._front(wins, pid)

        if do == "wait":
            end = time.monotonic() + min(10, max(0.2, float(s.get("seconds") or 1)))
            while time.monotonic() < end:
                self._check_stop()
                time.sleep(0.1)
            return "waited"

        if do == "click":
            if it.role in ("field", "document") and r.focus(it):
                pressed()
                return f"put the cursor in {what}"
            pressed()
            if it.role != "words" and r.press(it):
                return f"pressed {what}"
        if do == "double_click" and it.role != "words" and not mouse and r.default_action(it):
            return f"opened {what}"
        if do in NEEDS_ITEM:
            by_hand(do.replace("_", " "))
            x, y = it.middle
            with inputs.StopWatch() as watch:
                self._check_stop(watch)
                self._under(x, y, pid)
                inputs.click(x, y, "right" if do == "right_click" else "left", 2 if do == "double_click" else 1)
            return f"{ {'click': 'clicked', 'double_click': 'double-clicked', 'right_click': 'right-clicked'}[do] } {what}"

        if do == "scroll":
            if shown and not it:
                self._to_middle(wins)
            way = s.get("direction") or "down"
            pages = min(20, max(1, int(s.get("pages") or 1)))
            if not it or it.role != "words":
                said = r.scroll(wins, it, way, pages)
                if said:
                    return said
            if way not in ("up", "down"):
                raise Problem(f"this app cannot scroll {way}")
            by_hand("scrolling here")
            items = [it] if it else sorted((i for i in self.seen.get(pid, []) if i.role in ("document", "item", "words", "text")), key=lambda i: -(i.rect[2] * i.rect[3]))
            area = rect_of(wins[0].hwnd)
            if not items and not area:
                raise Problem("I cannot tell where to scroll")
            x, y = items[0].middle if items else (area[0] + area[2] // 2, area[1] + area[3] // 2)
            self._under(x, y, pid)
            inputs.wheel(x, y, (4 if way == "up" else -4) * pages)
            return f"scrolled {way}"

        if do == "keys":
            keys = inputs.parse_keys(str(s["keys"]))
            if it:
                r.focus(it)
            by_hand("pressing keys")
            with inputs.StopWatch() as watch:
                self._check_stop(watch)
                inputs.press(keys)
            return f"pressed {'+'.join(keys)}"

        # type
        text = s["text"]
        replace = s.get("replace")
        if replace is None:
            replace = bool(it) and not it.multiline  # a one-line field is filled in, a document is added to
        if it and "read only" in it.flags:
            raise Problem(f"{what} is read only")
        if it and replace and "\n" not in text and r.set_value(it, text):
            return f'wrote "{short(text, 80)}" in {what}'
        if it and it.multiline and not mouse:
            whole = r.full_text(it, -1)
            if r.set_value(it, text if replace else whole + text):
                return f'wrote "{short(text, 80)}" in {what}'
        by_hand("typing here")
        if shown and not it:
            self._to_cursor(wins)
        if it and it.role == "words":
            x, y = it.middle
            self._under(x, y, pid)
            inputs.click(x, y)
        elif it and not r.focus(it):
            raise Problem(f"I could not put the cursor in {what}")
        time.sleep(0.08)
        with inputs.StopWatch() as watch:

            def check() -> None:
                self._check_stop(watch)
                if front_pid() != pid:
                    raise Problem(f"another window came to the front while I was typing, so only part of the text is in {what or 'the app'}")

            check()
            if it and replace:
                inputs.press(["ctrl", "a"])
                if not text:
                    inputs.tap("backspace")
            elif it and it.multiline:
                inputs.press(["ctrl", "end"])
            inputs.type_text(text, check)
        return f'typed "{short(text, 80)}"' + (f" in {what}" if it else "")

    @staticmethod
    def _on_screen(x: int, y: int) -> bool:
        left, top, w, h = (user32.GetSystemMetrics(i) for i in (76, 77, 78, 79))
        return left <= x < left + w and top <= y < top + h

    def _to_cursor(self, wins: list[Win]) -> None:
        """To the field the text will go into, or at least to the app."""
        area, r = rect_of(wins[0].hwnd), self.reader.focused()
        if area and r and r[2] > 0 and area[0] <= r[0] + r[2] // 2 < area[0] + area[2] and area[1] <= r[1] + r[3] // 2 < area[1] + area[3]:
            self.pointer.go(r[0] + min(r[2] // 2, 120), r[1] + min(r[3] // 2, 60), self._check_stop)
        else:
            self._to_middle(wins)

    def _to_middle(self, wins: list[Win]) -> None:
        r = rect_of(wins[0].hwnd)
        if r and self._on_screen(r[0] + r[2] // 2, r[1] + r[3] // 2):
            self.pointer.go(r[0] + r[2] // 2, r[1] + r[3] // 2, self._check_stop)

    # ------------------------------------------------------------- windows

    def window(self, app: str = "", do: str = "front", pid: int = 0) -> dict:
        """Bring an app to the front, put it away, or give it a place on the screen."""
        self.stop.clear()
        if do == "desktop":
            for w in windows(self.hidden):
                if not w.minimized:
                    user32.ShowWindow(w.hwnd, 6)
            return dict(app="", title="", did="showed the desktop")
        if do == "back":
            # The one that was in front before. Minimized ones were put away on purpose.
            open_now = [w for w in windows(self.hidden) if not w.minimized]
            front = front_pid()
            other = [w for w in open_now if w.pid != front] if any(w.pid == front for w in open_now) else open_now
            if not other:
                raise Problem("there is no other open app to go back to")
            wins, do = [other[0]], "front"
        elif app or pid:
            wins = self._wins(app, pid)
        else:
            wins = [w for w in windows(self.hidden) if not w.minimized][:1]
            if not wins:
                raise Problem("no app is in front")
        w = wins[0]
        if is_elevated(w.pid):
            raise Problem(f"{w.app} runs as administrator, so Windows does not let me move it")
        if do == "minimize":
            user32.ShowWindow(w.hwnd, 6)
            return dict(app=w.app, title=w.title, did="minimized")
        if do == "close":
            user32.PostMessageW(w.hwnd, 0x0010, 0, 0)
            for _ in range(25):
                time.sleep(0.1)
                if not user32.IsWindow(w.hwnd) or not user32.IsWindowVisible(w.hwnd):
                    return dict(app=w.app, title=w.title, did="closed")
            raise Problem(f"{w.app} did not close. It may be asking whether to save. Look at it with look_at_app")
        if not bring_to_front(w.hwnd, w.pid, exact=True):
            raise Problem("Windows would not bring the app to the front")
        if do == "maximize":
            user32.ShowWindow(w.hwnd, 3)
        elif do == "restore":
            user32.ShowWindow(w.hwnd, SW_RESTORE)
        elif do in ("left", "right", "top", "bottom", "full"):
            place(w.hwnd, do)
        elif do != "front":
            raise Problem(f"I cannot do \"{do}\" with a window")
        area = rect_of(w.hwnd)
        if area and self._on_screen(area[0] + area[2] // 2, area[1] + 18):
            self.pointer.go(area[0] + area[2] // 2, area[1] + 18)
        time.sleep(0.05)
        return dict(app=w.app, title=title_of(w.hwnd) or w.title, did={"front": "in front", "maximize": "maximized", "restore": "back to its size"}.get(do, f"on the {do}" if do != "full" else "over the whole screen"))

    @staticmethod
    def _under(x: int, y: int, pid: int) -> None:
        """The spot must belong to this app, so a click never lands on a window lying over it."""
        from ctypes import wintypes

        from .win32 import GA_ROOT, exe_of, store_app_pid

        root = user32.GetAncestor(user32.WindowFromPoint(wintypes.POINT(x, y)) or 0, GA_ROOT)
        owner = pid_of(int(root)) if root else 0
        if owner != pid and exe_of(owner) == "applicationframehost":
            owner = store_app_pid(int(root), owner)
        if owner != pid:
            raise Problem("another window covers that spot")
