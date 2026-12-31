; Folio per-user installer, for Windows on Arm (-DARCH=arm64, the default) or for ordinary
; Intel/AMD Windows PCs (-DARCH=x64). No administrator
; rights are needed: everything goes under the current user's profile and
; HKEY_CURRENT_USER. It installs Folio on a computer that never had it, and
; updates any earlier version in place, keeping settings, saved signatures
; and Digital IDs (all in %APPDATA%\Folio, which it never touches).
;
;   makensis -DVERSION=1.7.8 -DSRC=../build [-DARCH=x64] folio.nsi

Unicode true
ManifestDPIAware true
ManifestSupportedOS Win10
RequestExecutionLevel user
SetCompressor /SOLID lzma

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef SRC
  !define SRC "..\build"
!endif

!ifndef ARCH
  !define ARCH "arm64"
!endif
!if "${ARCH}" == "x64"
  !define ARCHNAME "x64"
!else
  !define ARCHNAME "Arm64"
!endif

!define APP       "Folio"
!define EXE       "Folio.exe"
!define UNEXE     "Uninstall Folio.exe"
!define PROGID    "Folio.Document"
!define UNKEY     "Software\Microsoft\Windows\CurrentVersion\Uninstall\Folio"
!define CAPKEY    "Software\Folio\Capabilities"
; the single-instance mutex the running app holds (see host/main.go appID)
!define MUTEX     "wails-app-com.folio.pdf-editor.c6d1sim"

Name "${APP}"
OutFile "${SRC}\Folio-${VERSION}-${ARCHNAME}-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Folio"
InstallDirRegKey HKCU "${UNKEY}" "InstallLocation"
BrandingText "Folio ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Folio"
VIAddVersionKey "FileDescription" "Folio PDF editor setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Folio"

!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "..\assets\icon\app.ico"
!define MUI_UNICON "..\assets\icon\app.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "wizard.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "header.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Install Folio"
!define MUI_WELCOMEPAGE_TEXT "Folio is a PDF editor: organise pages, comment and mark up, fill and create forms, sign, and redact.$\r$\n$\r$\nIt installs for your Windows account only and doesn't need administrator rights."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "Folio is installed"
!define MUI_FINISHPAGE_TEXT "Open a PDF by right-clicking it and choosing Open with > Folio, or start Folio from the Start menu."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start Folio"
!define MUI_FINISHPAGE_SHOWREADME ""
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Choose Folio as my default PDF app (opens Windows Settings)"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION OpenDefaultApps
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_COMPONENTS
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; ------------------------------------------------------------------ install

Section "Folio" SecMain
  SectionIn RO
  SetRegView 64
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  ; Folio can't be running here (checked when setup starts), but a virus
  ; scanner or OneDrive can hold the file for a moment
  ${Do}
    ClearErrors
    File "/oname=${EXE}" "${SRC}\${ARCH}\${EXE}"
    ${IfNot} ${Errors}
      ${Break}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Folio.exe can't be replaced right now. Make sure every Folio window is closed, then choose Retry." IDRETRY +2
    Abort "Folio was not updated."
  ${Loop}
  ; left behind by the 1.6.x updates
  Delete "$INSTDIR\Folio-previous.old"
  SetOutPath "$INSTDIR\licenses"
  File "${SRC}\licenses\*.txt"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\${UNEXE}"

  CreateShortCut "$SMPROGRAMS\Folio.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0

  ; listed under Installed apps
  WriteRegStr   HKCU "${UNKEY}" "DisplayName" "Folio"
  WriteRegStr   HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr   HKCU "${UNKEY}" "Publisher" "Folio"
  WriteRegStr   HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr   HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr   HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\${UNEXE}"'
  WriteRegStr   HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\${UNEXE}" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" 47000

  ; "Open with" and the Default apps list
  WriteRegStr HKCU "Software\Classes\${PROGID}" "" "PDF document"
  WriteRegStr HKCU "Software\Classes\${PROGID}" "FriendlyTypeName" "PDF document"
  WriteRegStr HKCU "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\${EXE},-4"
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "${PROGID}" ""
  WriteRegStr HKCU "Software\Classes\Applications\${EXE}" "FriendlyAppName" "Folio"
  WriteRegStr HKCU "Software\Classes\Applications\${EXE}\DefaultIcon" "" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "Software\Classes\Applications\${EXE}\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\${EXE}\SupportedTypes" ".pdf" ""
  WriteRegStr HKCU "${CAPKEY}" "ApplicationName" "Folio"
  WriteRegStr HKCU "${CAPKEY}" "ApplicationIcon" "$INSTDIR\${EXE},0"
  WriteRegStr HKCU "${CAPKEY}" "ApplicationDescription" "Edit, comment on, fill, sign and redact PDF files."
  WriteRegStr HKCU "${CAPKEY}\FileAssociations" ".pdf" "${PROGID}"
  WriteRegStr HKCU "Software\RegisteredApplications" "Folio" "${CAPKEY}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\${EXE}" "" "$INSTDIR\${EXE}"

  ; Word documents: "Create PDF with Folio" when right-clicking them in File Explorer (as in 1.5.0),
  ; and Folio in their "Open with" list (Folio opens its Create PDF from Word window for them)
  !macro FolioWordVerb EXT
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\FolioCreatePdf" "" "Create PDF with Folio"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\FolioCreatePdf" "Icon" "$INSTDIR\${EXE},0"
    WriteRegStr HKCU "Software\Classes\SystemFileAssociations\${EXT}\shell\FolioCreatePdf\command" "" '"$INSTDIR\${EXE}" "%1"'
    WriteRegStr HKCU "Software\Classes\Applications\${EXE}\SupportedTypes" "${EXT}" ""
  !macroend
  !insertmacro FolioWordVerb ".docx"
  !insertmacro FolioWordVerb ".docm"
  !insertmacro FolioWordVerb ".doc"
  !insertmacro FolioWordVerb ".rtf"
  !insertmacro FolioWordVerb ".odt"

  ; tell Explorer the file associations changed
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section /o "Desktop shortcut" SecDesktop
  SetShellVarContext current
  CreateShortCut "$DESKTOP\Folio.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "The Folio app, a Start menu entry, and Folio in the Open with list for PDF files."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "A shortcut to Folio on your desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function OpenDefaultApps
  ExecShell "open" "ms-settings:defaultapps?registeredAppUser=Folio"
FunctionEnd

!macro FolioRunning out
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "${MUTEX}") p .${out}'
  ${If} ${out} P<> 0
    System::Call 'kernel32::CloseHandle(p ${out})'
    StrCpy ${out} 1
  ${Else}
    StrCpy ${out} 0
  ${EndIf}
!macroend

Function .onInit
  SetShellVarContext current
  SectionSetSize ${SecMain} 47000
!ifndef NOARCHCHECK
!if "${ARCH}" == "x64"
  ${If} ${IsNativeARM64}
    MessageBox MB_ICONSTOP "This is the version of Folio for ordinary (Intel or AMD) Windows PCs. This computer is a Windows on Arm computer: use Folio-${VERSION}-Arm64-Setup.exe instead."
    Abort
  ${ElseIfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "This version of Folio needs 64-bit Windows."
    Abort
  ${EndIf}
!else
  ${IfNot} ${IsNativeARM64}
    MessageBox MB_ICONSTOP "This is the version of Folio for Windows on Arm computers. For an ordinary (Intel or AMD) Windows PC, use Folio-${VERSION}-x64-Setup.exe instead."
    Abort
  ${EndIf}
!endif
!endif
  ; files can't be replaced while Folio is open
  ${Do}
    !insertmacro FolioRunning $0
    ${If} $0 == 0
      ${Break}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Folio is open. Close it (saving any work), then choose Retry." IDRETRY +2
    Abort
  ${Loop}
FunctionEnd

; ------------------------------------------------------------------ uninstall

Section "un.Folio" UnSecMain
  SectionIn RO
  SetRegView 64
  SetShellVarContext current
  Delete "$SMPROGRAMS\Folio.lnk"
  Delete "$DESKTOP\Folio.lnk"
  Delete "$INSTDIR\${EXE}"
  RMDir /r "$INSTDIR\licenses"
  Delete "$INSTDIR\${UNEXE}"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\Classes\${PROGID}"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "${PROGID}"
  DeleteRegKey HKCU "Software\Classes\Applications\${EXE}"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.docx\shell\FolioCreatePdf"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.docm\shell\FolioCreatePdf"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.doc\shell\FolioCreatePdf"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.rtf\shell\FolioCreatePdf"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.odt\shell\FolioCreatePdf"
  DeleteRegValue HKCU "Software\RegisteredApplications" "Folio"
  DeleteRegKey HKCU "Software\Folio"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\App Paths\${EXE}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section /o "un.Settings, saved signatures and Digital IDs" UnSecData
  SetShellVarContext current
  RMDir /r "$APPDATA\Folio"
  RMDir /r "$LOCALAPPDATA\Folio"
SectionEnd

!insertmacro MUI_UNFUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${UnSecMain} "Remove the Folio app and its Start menu entry."
  !insertmacro MUI_DESCRIPTION_TEXT ${UnSecData} "Also delete your Folio preferences, recent files list, saved signatures and initials, and the Digital IDs Folio made or imported (their keys can't be recovered). Your PDFs are not touched."
!insertmacro MUI_UNFUNCTION_DESCRIPTION_END

Function un.onInit
  !insertmacro FolioRunning $0
  ${If} $0 == 1
    MessageBox MB_OK|MB_ICONEXCLAMATION "Folio is open. Close it first, then uninstall."
    Abort
  ${EndIf}
FunctionEnd
