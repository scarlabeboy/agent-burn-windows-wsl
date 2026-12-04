; Runs at the end of the installer. An update installs without shortcuts, and the move from
; Agent Burn Windows arrives as an update of the old app: the new name gets its Start menu
; shortcut here. Only when missing, so a normal update changes nothing.
!macro NSIS_HOOK_POSTINSTALL
  ${IfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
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
