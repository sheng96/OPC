!macro customInstall
  ; Buddy 自行管理完整更新包，无需保留安装器为差分更新复制的副本。
  !ifdef APP_INSTALLER_STORE_FILE
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    ClearErrors
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  !endif
!macroend
