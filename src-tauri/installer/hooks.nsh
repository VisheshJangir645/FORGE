; NSIS Installer Hooks for FORGE Desktop
; Sets up ONLY the FORGE application state directory and optional local Ollama runtime.

!macro NSIS_HOOK_POSTINSTALL
  ; 1. Create ~/.code-assistant state directory for bridge discovery
  nsExec::ExecToLog 'cmd.exe /c if not exist "%USERPROFILE%\.code-assistant" mkdir "%USERPROFILE%\.code-assistant"'

  ; 2. Check if Ollama is already installed; if not, offer/run winget or official installer
  nsExec::ExecToStack 'where ollama'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_YESNO|MB_ICONQUESTION "FORGE works best with Ollama for local AI models. Install Ollama automatically now? (You can also configure Gemini or OpenAI-compatible APIs in Settings later.)" IDNO skip_ollama
      DetailPrint "Installing Ollama runtime..."
      nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "if (Get-Command winget -ErrorAction SilentlyContinue) { winget install --id Ollama.Ollama -e --silent --accept-package-agreements --accept-source-agreements } else { $tmp = Join-Path $env:TEMP \"OllamaSetup.exe\"; Invoke-WebRequest -Uri \"https://ollama.com/download/OllamaSetup.exe\" -OutFile $tmp; Start-Process -FilePath $tmp -ArgumentList \"/VERYSILENT\",\"/NORESTART\" -Wait; Remove-Item $tmp -Force }"'
    skip_ollama:
  ${EndIf}
!macroend
