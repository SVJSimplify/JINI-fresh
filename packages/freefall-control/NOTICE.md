# Freefall, control parts only

This folder is a cut-down and modified version of **Freefall**, used under the MIT licence in `LICENSE`.

- Original: https://github.com/walidboulanouar/freefall, Copyright (c) 2026 Walid Boulanouar & Freefall contributors
- Windows port it was taken from: https://github.com/ELEVENCROWN9350/freefall (commit 31a00bb), Copyright (c) 2026 ELEVENCROWN9350

## Kept, and changed
- Reading an app's controls through Windows UI Automation (`reader.py`, from `winclient/uia.py`)
- Mouse, keyboard and stopping when the user takes over (`inputs.py`, from `act/windows.py`, `act/keys.py`, `act/interrupt_win.py`)
- Finding windows and leaving password fields alone (`win32.py`, from `_win32.py`, `winclient/windows_api.py`)

## Left out
The AI planner and its providers, voice, the app and overlay, accounts, updates, telemetry and the MCP server.

## Added for Jini
Step runner and before/after report (`control.py`), Windows text recognition for apps that describe nothing (`words.py`), taking a photo (`camera.py`), what is playing (`media.py`) and the line protocol (`__main__.py`).

This is not an official Freefall release and its authors do not endorse it.
