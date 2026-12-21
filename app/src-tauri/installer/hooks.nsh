; Extra steps run by the Shift setup program (Tauri "installerHooks").
; 1. If the Ollama setup program was bundled (the "with Ollama" edition), run it quietly.
;    Ollama's own installer is signed by Ollama; Shift does not modify it.
; 2. Open Shift in setup mode so the plan wizard (same design as the app) walks through the rest.

!macro NSIS_HOOK_POSTINSTALL
  IfFileExists "$INSTDIR\resources\ollama\OllamaSetup.exe" 0 +3
    DetailPrint "Installing Ollama (runs AI models on this computer)..."
    ExecWait '"$INSTDIR\resources\ollama\OllamaSetup.exe" /SILENT /NORESTART'
  ${IfNot} ${Silent}
    Exec '"$INSTDIR\Shift.exe" --setup'
  ${EndIf}
!macroend
