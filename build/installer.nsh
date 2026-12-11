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
    ; electron-builder does not set InstallDir, so $INSTDIR during preInit is populated ONLY when
    ; native NSIS parsed a /D=<path> switch (spaces intact; NSIS strips /D= from $CMDLINE itself).
    ; initMultiUser's StdUtils.GetParameter reads raw GetCommandLineW and splits unquoted /D= at spaces.
    ${If} $_mwRawInstDir != ""
      StrCpy $INSTDIR "$_mwRawInstDir"
    ${EndIf}
  !endif
!macroend
