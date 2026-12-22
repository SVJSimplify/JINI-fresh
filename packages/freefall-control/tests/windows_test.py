"""Drives real apps on Windows through the built helper and checks what really happened.

python tests/windows_test.py [path to freefall-control.exe]
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).parent
CMD = [sys.argv[1]] if len(sys.argv) > 1 else [sys.executable, "-m", "freefall_control"]
fails: list[str] = []


class Helper:
    def __init__(self, *args: str) -> None:
        self.p = subprocess.Popen([*CMD, *args], cwd=HERE.parent, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=sys.stderr)
        self.got: queue.Queue = queue.Queue()
        self.kept: dict[int, dict] = {}
        self.n = 0
        threading.Thread(target=lambda: [self.got.put(json.loads(x)) for x in self.p.stdout], daemon=True).start()
        t = time.time()
        assert self.got.get(timeout=30)["ready"]
        print(f"helper ready in {time.time() - t:.1f} s")

    def send(self, op: str, **params) -> int:
        self.n += 1
        self.p.stdin.write(json.dumps(dict(id=self.n, op=op, params=params)).encode() + b"\n")
        self.p.stdin.flush()
        return self.n

    def wait(self, rid: int, timeout: float = 60) -> dict:
        while rid not in self.kept:
            m = self.got.get(timeout=timeout)
            self.kept[m["id"]] = m
        return self.kept.pop(rid)

    def __call__(self, op: str, **params) -> dict:
        t = time.time()
        m = self.wait(self.send(op, **params))
        body = m.get("result") if m["ok"] else m.get("error")
        print(f"\n--- {op} {json.dumps(params)[:200]} ({time.time() - t:.2f} s)\n{(body.get('text') and json.dumps({k: v for k, v in body.items() if k != 'text'}) + chr(10) + body['text']) if isinstance(body, dict) else body}"[:3500])
        return m

    def act(self, app: str, *steps: dict, **kw) -> dict:
        c = self("check", app=app, steps=list(steps))
        if not c["ok"]:
            return dict(problem=c["error"], text="", done=[], changed=False)
        r = self("act", pid=c["result"]["pid"], steps=list(steps), **kw)
        return r["result"] if r["ok"] else dict(problem=r["error"], text="", done=[], changed=False)

    def text(self, app: str, **kw) -> str:
        r = self("look", app=app, **kw)
        return r["result"]["text"] if r["ok"] else r["error"]


def ck(name: str, ok: object, note: object = "") -> None:
    print(("PASS " if ok else "FAIL ") + name + (f"   <- {note}" if note and not ok else ""), flush=True)
    if not ok:
        fails.append(name)


def until(f, seconds: float = 20):
    end = time.time() + seconds
    while time.time() < end:
        r = f()
        if r:
            return r
        time.sleep(0.4)
    return None


def has_window(h: Helper, word: str):
    return until(lambda: any(word.lower() in (w["title"] + w["app"]).lower() for w in h.wait(h.send("windows"))["result"]))


def notepad(h: Helper) -> None:
    print("\n===== Notepad")
    p = subprocess.Popen(["notepad.exe"])
    ck("notepad opens", has_window(h, "notepad"))
    r = h("look", app="Notepad")["result"]
    area = next((x for x in r["text"].splitlines() if "document" in x or 'field "Text' in x or "field" in x), "")
    n = int(area.split("]")[0].strip("[")) if area else 0
    ck("finds the text area", n, r["text"])
    a = h.act("Notepad", dict(do="type", on=n, text="Hello from Jini.\nSecond line, café ✓"))
    ck("types into it", not a["problem"] and "Hello from Jini" in h.text("Notepad", read=n), a)
    a = h.act("Notepad", dict(do="type", on=n, text=" And more."))
    whole = h.text("Notepad", read=n)
    ck("adds, never wipes what was there", "Hello from Jini." in whole and whole.rstrip().endswith("✓ And more."), whole)
    path = Path(tempfile.gettempdir()) / f"jini-{os.getpid()}.txt"
    a = h.act("Notepad", dict(do="keys", keys="ctrl+s"))
    ck("the save window shows up in the answer", "save" in a["text"].lower(), a)
    a = h.act("Notepad", dict(do="type", on="File name:", text=str(path)), dict(do="keys", keys="enter"))
    ck("the file is really on disk", until(path.exists, 8) and "And more." in path.read_text("utf-8"), a)
    path.unlink(missing_ok=True)
    subprocess.run(["taskkill", "/f", "/im", "notepad.exe"], capture_output=True)
    p.wait(5) if p.poll() is None else None


def form(h: Helper) -> None:
    print("\n===== Ordinary controls")
    p = subprocess.Popen(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", str(HERE / "form.ps1")], creationflags=subprocess.CREATE_NO_WINDOW)
    app = "Jini Test Form"
    try:
        ck("form opens", has_window(h, app))
        t = h.text(app)
        ck("reads labels, values and states", all(x in t for x in ('"Count is 0"', '"Add one"', "old value", "(off)", "(disabled)")), t)
        ck("a password is named but never read", "Secret code" in t and "hunter2" not in t, t)
        a = h.act(app, dict(do="click", on="Add one"), dict(do="click", on="Add one"), mouse=False)
        ck("presses without the mouse, once each", "Count is 2" in a["text"], a)
        a = h.act(app, dict(do="click", on="Shuffle"), dict(do="type", on="Full name", text="Asha Rao"), mouse=False)
        ck("ticks a box and fills a field", "(on)" in a["text"] and '= "Asha Rao"' in a["text"], a)
        a = h.act(app, dict(do="type", on="Notes", text="\nsecond line"))
        ck("adds to a note", "first line second line" in h.text(app, find="Notes"), a)
        a = h.act(app, dict(do="type", on="Secret code", text="x"))
        ck("will not type a password", "password" in a["problem"] and not a["done"], a)
        a = h.act(app, dict(do="click", on="Not now"))
        ck("says a disabled button is disabled", "disabled" in a["problem"], a)
        a = h.act(app, dict(do="click", on="No such thing"))
        ck("says when something is not there", 'no "No such thing"' in a["problem"], a)
        a = h.act(app, dict(do="click", on="Ask me"))
        ck("a question box shows up", "Are you sure" in a["text"] and '"Yes"' in a["text"], a)
        a = h.act(app, dict(do="click", on="Yes"), mouse=False)
        ck("answers it once", "Answer was Yes" in a["text"], a)
        a = h.act(app, dict(do="scroll", on="Songs", pages=3))
        ck("scrolls a list", "Song number 25" in a["text"] or "Song number 3" in a["text"], a)
        a = h.act(app, dict(do="click", on="Quality"), dict(do="click", on="High"))
        ck("picks from a dropdown", not a["problem"] and "High" in h.text(app, find="Quality"), a)
        user = "Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Milliseconds {}; [Windows.Forms.SendKeys]::SendWait('z')"
        c = h("check", app=app, steps=[dict(do="type", on="Full name", text="a" * 600, replace=False)])["result"]
        rid = h.send("act", pid=c["pid"], steps=[dict(do="type", on="Full name", text="a" * 600, replace=False)])
        time.sleep(1.5)
        h.wait(h.send("stop"))
        r = h.wait(rid)["result"]
        ck("stop works in the middle of typing", "stopped" in r["problem"], r)
        rid = h.send("act", pid=c["pid"], steps=[dict(do="type", on="Full name", text="b" * 900, replace=False)])
        subprocess.run(["powershell", "-NoProfile", "-Command", user.format(100)])
        r = h.wait(rid)["result"]
        ck("lets go when the user presses a key", "the user used" in r["problem"], r)
        quiet = Helper("--hide-pid", str(p.pid))
        ck("never sees a program it is told to leave alone", "no open window" in quiet.text(app))
        quiet.p.stdin.close()
        ck("ends when Jini ends", quiet.p.wait(10) == 0)
    finally:
        p.kill()


def chrome(h: Helper) -> None:
    page(h, r"C:\Program Files\Google\Chrome\Application\chrome.exe")


def edge(h: Helper) -> None:
    page(h, r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe")


def page(h: Helper, exe: str) -> None:
    print(f"\n===== Page in {Path(exe).stem}")
    if not Path(exe).exists():
        return print("not installed here")
    prof = tempfile.mkdtemp()
    p = subprocess.Popen([exe, f"--user-data-dir={prof}", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--new-window", (HERE / "page.html").as_uri()])
    try:
        ck("page opens", has_window(h, "Jini Test Page"))
        t = until(lambda: (lambda s: s if "Order tea" in s else None)(h.text("Jini Test Page")), 20) or ""
        ck("reads the page", "Order tea" in t and "Nothing ordered yet" in t, t)
        a = h.act("Jini Test Page", dict(do="type", on="Your name", text="Ravi"), dict(do="click", on="Order tea"))
        ck("fills in and presses on a page", "Hello Ravi, tea is coming" in a["text"] or "Hello Ravi" in h.text("Jini Test Page", find="Hello"), a)
        a = h.act("Jini Test Page", dict(do="scroll", pages=8))
        ck("scrolls the page", not a["problem"] and until(lambda: "The very bottom" in h.text("Jini Test Page"), 5), a)
    finally:
        p.kill()
        subprocess.run(["taskkill", "/f", "/im", Path(exe).name], capture_output=True)


def camera(h: Helper) -> None:
    print("\n===== Camera and what is playing")
    c = h("camera")
    if not c["ok"]:
        # The test machine has no camera. What counts is a plain sentence and no crash.
        ck("says plainly that there is no camera", c["kind"] == "problem" and "no camera" in c["error"], c)
        p = h("photo", show=False)
        ck("takes no photo without one", not p["ok"] and p["kind"] == "problem", p)
    else:
        p = h("photo", show=False)
        ck("takes a photo", p["ok"] and Path(p["result"]["path"]).stat().st_size > 1000, p)
    m = h("media")
    ck("can be asked what is playing", m["ok"] and isinstance(m["result"], list), m)
    time.sleep(2)
    a = h("idle")
    ck("knows how long nobody has touched the PC", a["ok"] and a["result"]["seconds"] >= 1.5, a)


def picture(h: Helper) -> None:
    print("\n===== Window with only a picture")
    p = subprocess.Popen([sys.executable, str(HERE / "picture.py")])
    try:
        ck("picture window opens", has_window(h, "Jini Picture Window"))
        time.sleep(1)
        t = h.text("Jini Picture Window")
        if "shows nothing" in t or "words" not in t:
            ck("reads words off the picture", os.environ.get("NO_OCR") == "1", t)
            return
        ck("reads words off the picture", "Start game" in t and "Space Garden" in t, t)
        a = h.act("Jini Picture Window", dict(do="click", on="Start game"))
        ck("clicks the right spot", has_window(h, "Window started"), a)
        a = h.act("Jini Picture Window", dict(do="click", on="Space Garden"), mouse=False)
        ck("without mouse permission it says so", "Settings" in a["problem"], a)
    finally:
        p.kill()


def main() -> None:
    h = Helper()
    for part in (form, notepad, chrome, edge, camera, picture):
        try:
            part(h)
        except Exception as e:
            ck(f"{part.__name__} ran to the end", False, repr(e))
    h.p.stdin.close()
    print(f"\n{len(fails)} failed: {fails}" if fails else "\nAll passed")
    sys.exit(bool(fails))


if __name__ == "__main__":
    main()
