"""Reads words off a window's picture with the text recognition built into Windows.

Not part of Freefall. It is the fallback for apps that describe nothing to Windows, such as games.
Everything stays on this PC. Returns nothing when Windows has no language pack for it.
"""

from __future__ import annotations

from .win32 import window_image


def read_words(hwnd: int) -> list[tuple[str, tuple[int, int, int, int]]]:
    try:
        from winrt.windows.graphics.imaging import BitmapPixelFormat, SoftwareBitmap
        from winrt.windows.media.ocr import OcrEngine
        from winrt.windows.storage.streams import DataWriter
    except ImportError:
        return []
    shot = window_image(hwnd)
    if not shot:
        return []
    data, w, h, left, top = shot
    engine = OcrEngine.try_create_from_user_profile_languages()
    if engine is None:
        return []
    out = DataWriter()
    out.write_bytes(data)
    bmp = SoftwareBitmap.create_copy_from_buffer(out.detach_buffer(), BitmapPixelFormat.BGRA8, w, h)

    async def go():
        return await engine.recognize_async(bmp)

    import asyncio

    found = []
    for line in asyncio.run(go()).lines:
        boxes = [x.bounding_rect for x in line.words]
        if not boxes:
            continue
        x0, y0 = min(b.x for b in boxes), min(b.y for b in boxes)
        x1, y1 = max(b.x + b.width for b in boxes), max(b.y + b.height for b in boxes)
        found.append((line.text, (int(left + x0), int(top + y0), int(x1 - x0), int(y1 - y0))))
    return found
