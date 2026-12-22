"""What is playing right now, from the same place Windows shows it in the volume flyout.

Not part of Freefall. Works for browsers, Spotify, media players: anything that reports to Windows.
"""

from __future__ import annotations

import asyncio

STATES = {0: "closed", 1: "opened", 2: "changing", 3: "stopped", 4: "playing", 5: "paused"}


async def _sessions(play: str) -> list[dict]:
    from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager

    manager = await Manager.request_async()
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
