; Jini's own helpers (the core, app control) run from the install folder. They end by themselves when
; the window closes, which can take a moment. Files in use cannot be replaced, so wait, then end them.
; Only programs started from this folder are touched.
!macro JINI_STOP
  System::Call 'Kernel32::SetEnvironmentVariable(t "JINI_DIR", t "$INSTDIR\")'
  nsExec::Exec `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "function mine { Get-Process | Where-Object { $$_.Path -and $$_.Path.StartsWith($$env:JINI_DIR, 'OrdinalIgnoreCase') -and $$_.Id -ne $$PID } }; mine | Where-Object { $$_.Path -eq ($$env:JINI_DIR + 'jini-desktop.exe') -or $$_.Path -eq ($$env:JINI_DIR + 'Jini.exe') } | Stop-Process -Force; for ($$i = 0; $$i -lt 16 -and (mine); $$i++) { if ($$i -ge 10) { mine | Stop-Process -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 500 }"`
  Pop $0
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro JINI_STOP
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro JINI_STOP
!macroend
