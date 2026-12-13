; Moonweel Launcher v4 (Rust/Tauri) — NSIS installer hooks
; Seamless migration from the Electron v3.x build:
;  * Auto-update path (v3 updater runs: Setup.exe /S /currentuser /D=<old dir>): v4 is installed into the
;    SAME folder with the SAME exe name, so we only strip the Electron/Chromium leftovers + old uninstaller.
;  * Fresh install somewhere else while v3 exists: run the old uninstaller silently first (user data in
;    %APPDATA%\MoonweelLauncher is always kept), so there is never a second outdated launcher around.

!define MW_OLD_UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\3d3c63e2-cf1d-5434-8dc0-51804237ea62"

!macro MW_STRIP_ELECTRON DIR
  RMDir /r "${DIR}\resources"
  RMDir /r "${DIR}\locales"
  Delete "${DIR}\chrome_100_percent.pak"
  Delete "${DIR}\chrome_200_percent.pak"
  Delete "${DIR}\resources.pak"
  Delete "${DIR}\icudtl.dat"
  Delete "${DIR}\snapshot_blob.bin"
  Delete "${DIR}\v8_context_snapshot.bin"
  Delete "${DIR}\ffmpeg.dll"
  Delete "${DIR}\libEGL.dll"
  Delete "${DIR}\libGLESv2.dll"
  Delete "${DIR}\d3dcompiler_47.dll"
  Delete "${DIR}\vk_swiftshader.dll"
  Delete "${DIR}\vk_swiftshader_icd.json"
  Delete "${DIR}\vulkan-1.dll"
  Delete "${DIR}\LICENSE.electron.txt"
  Delete "${DIR}\LICENSES.chromium.html"
  Delete "${DIR}\Uninstall Moonweel Launcher.exe"
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Stop the old media helper (it locks files inside resources\)
  nsExec::Exec 'taskkill /F /IM moonweel-media.exe /T'
  Pop $0

  ReadRegStr $R0 HKCU "${MW_OLD_UNINST_KEY}" "UninstallString"
  ${If} $R0 != ""
    ; Old install dir = folder of the uninstaller
    StrCpy $R1 "$LOCALAPPDATA\Programs\Moonweel Launcher"
    ReadRegStr $R2 HKCU "${MW_OLD_UNINST_KEY}" "InstallLocation"
    ${If} $R2 != ""
      StrCpy $R1 $R2
    ${EndIf}

    ${If} $R1 == $INSTDIR
      ; In-place upgrade (v3 auto-updater): keep the folder, drop Electron leftovers.
      !insertmacro MW_STRIP_ELECTRON "$INSTDIR"
    ${Else}
      ${If} ${FileExists} "$R1\Uninstall Moonweel Launcher.exe"
        ExecWait '"$R1\Uninstall Moonweel Launcher.exe" /S /currentuser _?=$R1'
        !insertmacro MW_STRIP_ELECTRON "$R1"
        Delete "$R1\Moonweel Launcher.exe"
        RMDir /r "$R1\resources"
        RMDir "$R1"
      ${EndIf}
    ${EndIf}
    DeleteRegKey HKCU "${MW_OLD_UNINST_KEY}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec 'taskkill /F /IM moonweel-media.exe /T'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
!macroend
