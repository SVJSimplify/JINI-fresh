"""One JSON request per line in, one JSON answer per line out. Ends when its input closes, so it never outlives Jini."""

from __future__ import annotations

import argparse
import json
import queue
import sys
import threading
import traceback


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--hide-pid", type=int, action="append", default=[], help="programs never to read or touch, such as Jini itself")
    a.add_argument("--unpack", nargs=2, metavar=("FILE", "FOLDER"), help="unpack a .tar.bz2, which not every Windows can, and end")
    args = a.parse_args()
    if args.unpack:
        from .unpack import unpack

        unpack(*args.unpack, say=lambda part: print(f"{part:.2f}", flush=True))
        return
    out, lock = sys.stdout.buffer, threading.Lock()

    def say(o: dict) -> None:
        with lock:
            out.write(json.dumps(o, ensure_ascii=False).encode("utf-8", "replace") + b"\n")
            out.flush()

    from .control import Control
    from .reader import Problem

    control = Control(set(args.hide_pid))
    todo: queue.Queue = queue.Queue()

    running: list = [None]
    dropped: set = set()
    upto = [0]
    # What plays has its own thread, so a song can be paused while Jini is busy clicking somewhere.
    media: list = [None]

    def player():
        if media[0] is None:
            from .media import Watch

            media[0] = Watch(lambda now: say(dict(event="media", playing=now)))
        return media[0]

    def listen() -> None:
        for raw in sys.stdin.buffer:
            try:
                req = json.loads(raw)
            except ValueError:
                continue
            if req.get("op") == "stop":
                target = (req.get("params") or {}).get("target")
                if target is None:
                    upto[0] = req.get("id") or 0  # let go of everything asked before this
                elif target != running[0]:
                    dropped.add(target)  # still waiting its turn: never start it, leave the job under way alone
                    say(dict(id=target, ok=False, kind="problem", error="stopped"))
                if target is None or target == running[0]:
                    control.stop.set()  # taken at once, also in the middle of a job
                    control.pointer.hide()
                say(dict(id=req.get("id"), ok=True, result=dict(stopped=True)))
            elif req.get("op") in ("media_watch", "media_do"):
                rid, p = req.get("id"), req.get("params") or {}
                try:
                    if req["op"] == "media_do":
                        player().do(**p, answer=lambda ok, rid=rid: say(dict(id=rid, ok=True, result=dict(did=ok))))
                    else:
                        player().start() if p.get("on") else player().stop()
                        say(dict(id=rid, ok=True, result=dict(on=bool(p.get("on")))))
                except Exception as e:
                    say(dict(id=rid, ok=False, kind="problem", error=f"{type(e).__name__}: {e}"))
            else:
                todo.put(req)
        control.stop.set()
        todo.put(None)

    threading.Thread(target=listen, daemon=True).start()
    say(dict(ready=True))
    while (req := todo.get()) is not None:
        rid = req.get("id")
        if rid in dropped:
            continue
        if (rid or 0) < upto[0]:
            say(dict(id=rid, ok=False, kind="problem", error="stopped"))
            continue
        running[0] = rid
        control.stop.clear()
        if rid in dropped:
            continue
        if (rid or 0) < upto[0]:  # stopped in the moment between the two looks
            say(dict(id=rid, ok=False, kind="problem", error="stopped"))
            continue
        try:
            op, p = req.get("op"), req.get("params") or {}
            if op == "windows":
                r: object = control.windows()
            elif op == "look":
                r = control.look(**p)
            elif op == "check":
                r = control.check(**p)
            elif op == "act":
                r = control.act(**p)
            elif op == "window":
                r = control.window(**p)
            elif op == "pointer":
                if "on" in p:
                    control.pointer.on = bool(p["on"]) and sys.platform == "win32"
                if p.get("hide") or not control.pointer.on:
                    control.pointer.hide()
                r = dict(on=control.pointer.on)
            elif op == "idle":
                from .win32 import idle_seconds

                r = dict(seconds=round(idle_seconds(), 1))
            elif op == "camera":
                from .camera import cameras

                r = cameras()
            elif op == "photo":
                from .camera import photo

                r = photo(**p)
            elif op == "dictate":
                # Voice typing that comes with Windows. It writes into whatever has the cursor.
                from . import inputs

                inputs.press(["win", "h"])
                r = dict(ok=True)
            elif op == "media":
                from .media import playing

                r = playing(**p)
            else:
                raise Problem(f"unknown request {op}")
            say(dict(id=rid, ok=True, result=r))
        except Problem as e:
            say(dict(id=rid, ok=False, kind="problem", error=str(e)))
        except Exception as e:
            print(traceback.format_exc(), file=sys.stderr, flush=True)
            say(dict(id=rid, ok=False, kind="crash", error=f"{type(e).__name__}: {e}"))


if __name__ == "__main__":
    main()
