; Whether AI Usage Radar was already installed in this folder before this installer ran.
Var AlreadyInstalled
; Whether this folder holds 0.9.1 or earlier: the app without ai-usage-radar-cli.exe, so the CLI
; there is its agent-burn.exe. From 0.9.2 on, the new name is there and agent-burn.exe is never
; this app's file.
Var OldCliHere

; Runs before the files are copied.
!macro NSIS_HOOK_PREINSTALL
  StrCpy $AlreadyInstalled 0
  StrCpy $OldCliHere 0
  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $AlreadyInstalled 1
    ${IfNot} ${FileExists} "$INSTDIR\ai-usage-radar-cli.exe"
      StrCpy $OldCliHere 1
    ${EndIf}
  ${EndIf}
!macroend

; Runs at the end of the installer. An update installs without shortcuts, and the move from
; Agent Burn Windows arrives as an update of the old app, installing AI Usage Radar for the
; first time: only then the new name gets its Start menu shortcut here, and a desktop one when
; the old app had one. Later updates, and installs asked without shortcuts (/NS), leave the
; shortcuts as the user keeps them.
!macro NSIS_HOOK_POSTINSTALL
  ; The CLI was agent-burn.exe up to 0.9.1: an install over it writes the new name and leaves the
  ; old file. Only over 0.9.1 or earlier in this folder, never a file of someone else's.
  ${If} $OldCliHere = 1
    Delete "$INSTDIR\agent-burn.exe"
  ${EndIf}
  ${If} $UpdateMode = 1
  ${AndIf} $NoShortcutMode <> 1
  ${AndIf} $AlreadyInstalled = 0
    ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}
    ${If} ${FileExists} "$DESKTOP\Agent Burn Windows.lnk"
    ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
      CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
    ${EndIf}
  ${EndIf}
!macroend

; Runs at the end of the uninstaller. Tauri's template already removes the Windows startup entry
; (the product name, STARTUP_ENTRY in background.rs) on a real uninstall and keeps it on an update;
; this hook must not undo that, so everything here is skipped during an update ($UpdateMode).
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    ; Windows keeps the on/off state of a startup entry in a second place; remove it too.
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
    ; The installer's own keys (install folder, language). The template removes them only when
    ; the app data is deleted too, which left them behind when the data was kept.
    DeleteRegKey HKCU "${MANUPRODUCTKEY}"
    DeleteRegKey /ifempty HKCU "${MANUKEY}"
  ${EndIf}
!macroend
