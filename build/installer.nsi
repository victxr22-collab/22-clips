; 22-clips Windows installer (per-user, no admin needed)
Unicode true
!include "MUI2.nsh"

!define APP      "22-clips"
!define VERSION  "1.4.1"
!define EXE      "22-clips.exe"
!define UNINST   "Software\Microsoft\Windows\CurrentVersion\Uninstall\22-clips"

Name "${APP}"
OutFile "..\dist\22-clips-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
InstallDirRegKey HKCU "Software\${APP}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APP} ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "22-clips"

!define MUI_ICON   "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "sidebar.bmp"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Welcome to 22-clips"
!define MUI_WELCOMEPAGE_TEXT "22-clips is your own video editor: cut, caption and turn long videos into Shorts.$\r$\n$\r$\nIt's free, it works offline, and your videos never leave your computer.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open 22-clips now"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  ; close a running copy so files can be replaced on update
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  ; remove the earlier test build that was called "Cutline", if it is installed
  IfFileExists "$LOCALAPPDATA\Programs\Cutline\Uninstall Cutline.exe" 0 +4
    nsExec::Exec 'taskkill /F /IM "Cutline.exe"'
    ExecWait '"$LOCALAPPDATA\Programs\Cutline\Uninstall Cutline.exe" /S _?=$LOCALAPPDATA\Programs\Cutline'
    RMDir /r "$LOCALAPPDATA\Programs\Cutline"
  SetOutPath "$INSTDIR"
  File /r "..\dist\win-unpacked\*.*"
  File "/oname=22-clips.ico" "icon.ico"
  WriteUninstaller "$INSTDIR\Uninstall 22-clips.exe"
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\22-clips.ico" 0
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\22-clips.ico" 0
  WriteRegStr HKCU "Software\${APP}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNINST}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST}" "Publisher" "22-clips"
  WriteRegStr HKCU "${UNINST}" "DisplayIcon" "$INSTDIR\22-clips.ico"
  WriteRegStr HKCU "${UNINST}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST}" "UninstallString" '"$INSTDIR\Uninstall 22-clips.exe"'
  WriteRegDWORD HKCU "${UNINST}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM "${EXE}"'
  Delete "$DESKTOP\${APP}.lnk"
  Delete "$SMPROGRAMS\${APP}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST}"
  DeleteRegKey HKCU "Software\${APP}"
SectionEnd
