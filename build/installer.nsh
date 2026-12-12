!ifndef BUILD_UNINSTALLER
  Var _mwRawInstDir
!endif

!macro preInit
  !ifndef BUILD_UNINSTALLER
    StrCpy $_mwRawInstDir "$INSTDIR"
  !endif
!macroend

!macro customInit
  !ifndef BUILD_UNINSTALLER
    ; Release any lingering media helper inside resources\ so silent auto-updates never hit a file lock
    ; (works even when launched by older v2.5.10-v2.5.14 updaters). Never touches javaw.exe.
    nsExec::ExecToStack 'taskkill /F /IM moonweel-media.exe'
    Pop $0
    Pop $1

    ; electron-builder does not set InstallDir, so $INSTDIR during preInit is populated ONLY when
    ; native NSIS parsed a /D=<path> switch (spaces intact; NSIS strips /D= from $CMDLINE itself).
    ; initMultiUser's StdUtils.GetParameter reads raw GetCommandLineW and splits unquoted /D= at spaces.
    ${If} $_mwRawInstDir != ""
      StrCpy $INSTDIR "$_mwRawInstDir"
    ${EndIf}
  !endif
!macroend

!macro customInstall
  ; Always guarantee Start Menu & Desktop shortcuts survive silent auto-updates
  CreateShortCut "$SMPROGRAMS\Moonweel Launcher.lnk" "$INSTDIR\Moonweel Launcher.exe" "" "$INSTDIR\resources\icon.ico" 0
  CreateShortCut "$DESKTOP\Moonweel Launcher.lnk" "$INSTDIR\Moonweel Launcher.exe" "" "$INSTDIR\resources\icon.ico" 0
!macroend
