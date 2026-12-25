"""What is playing right now, from the same place Windows shows it in the volume flyout.

Not part of Freefall. Works for browsers, Spotify, media players: anything that reports to Windows.
"""

from __future__ import annotations

import asyncio
import base64
import sys
import threading
import time
from typing import Callable

STATES = {0: "closed", 1: "opened", 2: "changing", 3: "stopped", 4: "playing", 5: "paused"}
#: Pictures of records are small. Anything bigger is not worth sending every time.
MOST_ART = 600_000


async def _manager():
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager

    return await Manager.request_async()


async def _sessions(play: str) -> list[dict]:
    manager = await _manager()
    if manager is None:
        return []
    out = []
    for s in manager.get_sessions():
        try:
            what = await s.try_get_media_properties_async()
        except OSError:
            continue
        title = (what.title if what else "") or ""
        info = s.get_playback_info()
        state = STATES.get(int(info.playback_status), "stopped") if info else "stopped"
        if play and state == "paused" and play.lower() in title.lower():
            await s.try_play_async()
            await asyncio.sleep(0.6)
            info = s.get_playback_info()
            state = STATES.get(int(info.playback_status), state) if info else state
        out.append(dict(app=s.source_app_user_model_id or "", title=title, artist=(what.artist if what else "") or "", state=state))
    return out


def playing(play: str = "") -> list[dict]:
    """`play` is part of a title: something paused with that title is started again."""

    async def go() -> list[dict]:
        return await asyncio.wait_for(_sessions(play), 10)

    return asyncio.run(go())


def changed(old: list[dict], new: list[dict], passed: float) -> bool:
    """Whether the window has to hear of it. That the song simply went on is no news."""
    if len(old) != len(new):
        return True
    for a, b in zip(old, new):
        if any(a.get(k) != b.get(k) for k in b if k not in ("at", "art")) or bool(a.get("art")) != bool(b.get("art")):
            return True
        go_on = passed * (b.get("speed") or 1) if a.get("state") == "playing" else 0
        if abs((b.get("at") or 0) - (a.get("at") or 0) - go_on) > 2.5:
            return True
    return False


class Watch:
    """Keeps an eye on everything that plays, on a thread of its own, so it never waits for a click that is under way."""

    def __init__(self, tell: Callable[[list[dict]], None]) -> None:
        self.tell = tell
        self.loop = asyncio.new_event_loop()
        self.on = False
        self.last: list[dict] = []
        self.told = 0.0
        self.art: dict[str, str] = {}
        self.manager = None
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self) -> None:
        if sys.platform == "win32":
            import ctypes

            ctypes.windll.ole32.CoInitializeEx(None, 0)  # this thread talks to Windows on its own
        self.loop.run_forever()

    def start(self) -> None:
        if not self.on:
            self.on = True
            asyncio.run_coroutine_threadsafe(self._go(), self.loop)
        else:
            self.tell(self.last)

    def stop(self) -> None:
        self.on = False

    async def _go(self) -> None:
        first = True
        while self.on:
            try:
                now = await asyncio.wait_for(self._look(), 6)
                t = time.monotonic()
                if first or changed(self.last, now, t - self.told):
                    self.last, self.told, first = now, t, False
                    self.tell(now)
            except Exception:  # an app that closes in the middle of an answer is nothing special
                self.manager = None
            await asyncio.sleep(0.9 if any(x["state"] == "playing" for x in self.last) else 1.6)

    async def _picture(self, key: str, ref) -> str:
        if key in self.art:
            return self.art[key]
        got = ""
        if ref is not None:
            try:
                from winrt.windows.storage.streams import Buffer, InputStreamOptions

                stream = await ref.open_read_async()
                size = int(stream.size)
                if 0 < size <= MOST_ART:
                    buf = await stream.read_async(Buffer(size), size, InputStreamOptions.NONE)
                    kind = stream.content_type or "image/jpeg"
                    if kind.startswith("image/"):
                        got = f"data:{kind.split(';')[0]};base64,{base64.b64encode(bytes(memoryview(buf))).decode()}"
            except Exception:
                return ""  # not there yet: asked again at the next look
        if got:
            if len(self.art) > 12:
                self.art.pop(next(iter(self.art)))
            self.art[key] = got
        return got

    async def _look(self) -> list[dict]:
        if self.manager is None:
            self.manager = await _manager()
        if self.manager is None:
            return []
        out = []
        for s in self.manager.get_sessions():
            info = s.get_playback_info()
            state = STATES.get(int(info.playback_status), "stopped") if info else "stopped"
            if state in ("closed", "stopped"):
                continue
            what = await s.try_get_media_properties_async()
            title = (what.title if what else "") or ""
            if not title:
                continue
            app = s.source_app_user_model_id or ""
            can = info.controls
            line = s.get_timeline_properties()
            long = max(0.0, (line.end_time - line.start_time).total_seconds()) if line else 0.0
            at = max(0.0, (line.position - line.start_time).total_seconds()) if line else 0.0
            speed = float(info.playback_rate or 1) or 1.0
            if line and long and state == "playing":
                # Apps say where they are only now and then. Since then it has gone on.
                since = time.time() - line.last_updated_time.timestamp()
                if 0 < since < 6 * 3600:
                    at = min(long, at + since * speed)
            artist = (what.artist or "") if what else ""
            out.append(
                dict(
                    app=app, title=title, artist=artist, album=(what.album_title or "") if what else "", state=state, long=round(long, 1), at=round(at, 1), speed=speed,
                    next=bool(can and can.is_next_enabled), back=bool(can and can.is_previous_enabled), pause=bool(can and (can.is_pause_enabled or can.is_play_enabled or can.is_play_pause_toggle_enabled)), seek=bool(can and can.is_playback_position_enabled and long),
                    art=await self._picture(f"{app}|{title}|{artist}", what.thumbnail if what else None),
                )
            )  # fmt: skip
        return out

    def do(self, what: str, app: str = "", to: float = 0.0, answer: Callable[[bool], None] = lambda ok: None) -> None:
        """Presses a button of one player, by the name Windows knows it by. Without a name, of the one that plays."""

        async def go() -> bool:
            if self.manager is None:
                self.manager = await _manager()
            all_of_them = list(self.manager.get_sessions()) if self.manager else []
            s = next((x for x in all_of_them if x.source_app_user_model_id == app), None) if app else (self.manager.get_current_session() if self.manager else None)
            if s is None:
                return False
            if what == "toggle":
                return bool(await s.try_toggle_play_pause_async())
            if what == "play":
                return bool(await s.try_play_async())
            if what == "pause":
                return bool(await s.try_pause_async())
            if what == "next":
                return bool(await s.try_skip_next_async())
            if what == "back":
                return bool(await s.try_skip_previous_async())
            if what == "stop":
                return bool(await s.try_stop_async()) or bool(await s.try_pause_async())
            if what == "seek":
                return bool(await s.try_change_playback_position_async(int(to * 10_000_000)))
            return False

        def over(f) -> None:
            try:
                answer(bool(f.result()))
            except Exception:
                answer(False)

        async def limited() -> bool:
            return await asyncio.wait_for(go(), 5)

        asyncio.run_coroutine_threadsafe(limited(), self.loop).add_done_callback(over)
