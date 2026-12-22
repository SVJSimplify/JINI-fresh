"""Takes one photo with the camera built into Windows' own capture service.

Not part of Freefall. Jini asks the user before every single photo; nothing here decides that.
"""

from __future__ import annotations

import asyncio
import ctypes
import os
import threading
import time
import uuid
from pathlib import Path

from .reader import Problem

NO_CAMERA = "There is no camera on this PC, or Windows cannot see it"
TURNED_OFF = "Camera access is turned off in Windows. The user can turn it on under Settings, Privacy & security, Camera, with \"Let desktop apps access your camera\""
BUSY = "The camera is being used by another app. Close that app first"
CONSENT = r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam"
PICTURES = "33E28130-4E1E-4676-835A-98395C3BC3BB"


def _in_own_thread(job):
    """Capture wants a thread set up for free threading, which the main one is not."""
    got: dict = {}

    def run() -> None:
        ctypes.windll.ole32.CoInitializeEx(None, 0)
        try:
            got["value"] = asyncio.run(job())
        except BaseException as e:  # noqa: BLE001 - handed to the caller
            got["error"] = e

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(40)
    if t.is_alive():
        raise Problem("The camera did not answer in time")
    if "error" in got:
        raise got["error"]
    return got["value"]


def allowed() -> bool:
    import winreg

    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for key in (CONSENT, CONSENT + r"\NonPackaged"):
            try:
                with winreg.OpenKey(root, key) as k:
                    if str(winreg.QueryValueEx(k, "Value")[0]).lower() == "deny":
                        return False
            except OSError:
                continue
    return True


async def _cameras() -> list[tuple[str, str]]:
    from winrt.windows.devices.enumeration import DeviceClass, DeviceInformation

    found = await DeviceInformation.find_all_async_device_class(DeviceClass.VIDEO_CAPTURE)
    return [(d.id, d.name) for d in found if d.is_enabled]


def cameras() -> dict:
    names = [n for _, n in _in_own_thread(_cameras)]
    if not names:
        raise Problem(NO_CAMERA)
    if not allowed():
        raise Problem(TURNED_OFF)
    return dict(cameras=names)


def pictures() -> Path:
    """The user's Pictures folder, wherever OneDrive or they have put it."""
    guid = ctypes.create_string_buffer(uuid.UUID(PICTURES).bytes_le, 16)
    out = ctypes.c_wchar_p()
    if ctypes.windll.shell32.SHGetKnownFolderPath(guid, 0, None, ctypes.byref(out)) == 0 and out.value:
        return Path(out.value)
    return Path.home() / "Pictures"


async def _shoot() -> bytes:
    from winrt.windows.media.capture import MediaCapture, MediaCaptureInitializationSettings, StreamingCaptureMode
    from winrt.windows.media.mediaproperties import ImageEncodingProperties
    from winrt.windows.storage.streams import DataReader, InMemoryRandomAccessStream

    found = await _cameras()
    if not found:
        raise Problem(NO_CAMERA)
    want = MediaCaptureInitializationSettings()
    want.streaming_capture_mode = StreamingCaptureMode.VIDEO  # never the microphone
    want.video_device_id = found[0][0]
    cam = MediaCapture()
    await cam.initialize_with_settings_async(want)
    try:
        # The first picture only wakes the camera, so it can find the light.
        for wait in (1.2, 0):
            stream = InMemoryRandomAccessStream()
            await cam.capture_photo_to_stream_async(ImageEncodingProperties.create_jpeg(), stream)
            await asyncio.sleep(wait)
        size = stream.size
        reader = DataReader(stream.get_input_stream_at(0))
        await reader.load_async(size)
        data = bytearray(size)
        reader.read_bytes(data)
        return bytes(data)
    finally:
        cam.close()


def photo(show: bool = True) -> dict:
    if not allowed():
        raise Problem(TURNED_OFF)
    try:
        data = _in_own_thread(_shoot)
    except OSError as e:
        code = (getattr(e, "winerror", None) or 0) & 0xFFFFFFFF
        if isinstance(e, PermissionError) or code in (5, 0x80070005):
            raise Problem(TURNED_OFF) from e
        if code in (0xC00D3704, 0xC00D3EA3, 0x800700AA, 0x80070020, 0xA00F4243):
            raise Problem(BUSY) from e
        raise Problem(f"The camera could not take a photo (error {code:#x})") from e
    if len(data) < 1000:
        raise Problem("The camera gave back an empty picture")
    folder = pictures() / "Jini"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / time.strftime("Photo %Y-%m-%d %H.%M.%S.jpg")
    path.write_bytes(data)
    if show:
        try:
            os.startfile(path)
        except OSError:
            show = False
    return dict(path=str(path), bytes=len(data), shown=show)
