; Cleo Studio's Windows installer, on top of electron-builder's assisted NSIS installer (package.json `nsis`:
; oneClick false, allowToChangeInstallationDirectory). Pages: who it is for (all users or only me), where it goes,
; then the page below: where its DATA goes (by default a `Data` folder inside the install folder) and which
; shortcuts to make.
;
; The data folder is named in `cleo-studio.ini` beside Studio's executable (dataLocation.js reads it at startup):
;   [Data]
;   Folder=<full path>
; Inside it Studio keeps `User Data` (its Electron profile: settings, caches, the Creator library) and `Projects`
; (the default home of new projects and installed examples).
;
; THE UNINSTALLER PART SHIPS FOREVER. Every update, silent (electron-updater: --updated /S) or by hand, runs the
; PREVIOUS version's uninstaller, whose stock removal is `RMDir /r $INSTDIR`. customRemoveFiles below moves a data
; folder that lives inside the install folder out of the way first and puts it back after; dropping it from a
; later release would delete every user's data on the update after that one.
;
; makensis runs with -WX and compiles this file twice, once for the uninstaller (BUILD_UNINSTALLER) and once for
; the installer. Everything here is inside a macro the right compile inserts: customPageAfterChangeDir, customInit
; and customInstall only reach the installer; customRemoveFiles only the uninstaller. An unreferenced Var or
; Function in the other compile would be a warning, so an error.

!include nsDialogs.nsh
!include LogicLib.nsh

; The installer's variables, and its page. Inserted at the top level of the installer script after the directory
; page, so before .onInit: the Vars are declared ahead of customInit and customInstall, which use them.
!macro customPageAfterChangeDir
  Var cleoDataFolder        ; the data folder this install records (empty: write none)
  Var cleoDataDefault       ; what the page last offered, so a folder the user did not touch follows the install folder
  Var cleoPrevDataUser      ; the data folder the existing per-user install recorded, if any
  Var cleoPrevDataMachine   ; the same, for an existing all-users install
  Var cleoPrevLocUser       ; where that per-user install is (empty: none)
  Var cleoPrevLocMachine    ; where that all-users install is
  Var cleoWantDesktop
  Var cleoWantMenu
  Var cleoDataField
  Var cleoDesktopBox
  Var cleoMenuBox

  Page custom cleoOptionsCreate cleoOptionsLeave

  Function cleoOptionsCreate
    ; An update keeps everything as it was.
    ${If} ${isUpdated}
      Abort
    ${EndIf}

    ; The folder Studio will really be installed in: the directory page's choice with `\Cleo Studio` appended
    ; unless it already names it (instFilesPre does the same, after this page; done here so this page and the
    ; data folder's default see the real place). The one-click installers of v1.2.0.x put Studio in
    ; ...\cleo-desktop: install beside that, as ...\Cleo Studio, not inside it.
    ${StrContains} $0 "${APP_FILENAME}" $INSTDIR
    ${If} $0 == ""
      ${GetFileName} $INSTDIR $1
      ${If} $1 == "cleo-desktop"
        ${GetParent} $INSTDIR $2
        StrCpy $INSTDIR "$2\${APP_FILENAME}"
      ${Else}
        StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
      ${EndIf}
    ${EndIf}

    ; Windows cannot move a file whose full path passes 260 characters, and an update moves every installed file
    ; aside first: Studio's deepest file is about 140 characters inside the install folder (package.json keeps the
    ; dev host's C/C++ sources out to keep it there), so the folder itself may not be longer than 100.
    StrLen $0 $INSTDIR
    ${If} $0 > 100
      MessageBox MB_OK|MB_ICONEXCLAMATION "This install folder's path is $0 characters long: $INSTDIR$\r$\n$\r$\nWindows could not update ${PRODUCT_NAME} there. Go Back and choose a folder with a path of at most 100 characters."
    ${EndIf}

    ; The data folder offered: the one this install already uses, else `Data` inside the install folder.
    ${If} $installMode == "all"
      StrCpy $1 $cleoPrevDataMachine
    ${Else}
      StrCpy $1 $cleoPrevDataUser
    ${EndIf}
    ${If} $1 == ""
      StrCpy $1 "$INSTDIR\Data"
    ${EndIf}
    ${If} $cleoDataFolder == ""
    ${OrIf} $cleoDataFolder == $cleoDataDefault
      StrCpy $cleoDataFolder $1
    ${EndIf}
    StrCpy $cleoDataDefault $1

    !insertmacro MUI_HEADER_TEXT "Data and shortcuts" "Choose where ${PRODUCT_NAME} keeps its data, and how it can be started."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 20u "${PRODUCT_NAME} will be installed in:$\r$\n$INSTDIR"
    Pop $0
    ${NSD_CreateLabel} 0 28u 100% 28u "Data folder: your projects, installed examples, the Creator library and ${PRODUCT_NAME}'s settings. Updates keep it; uninstalling asks first."
    Pop $0
    ${NSD_CreateDirRequest} 0 58u 245u 13u "$cleoDataFolder"
    Pop $cleoDataField
    ${NSD_CreateBrowseButton} 250u 57u 50u 15u "&Browse..."
    Pop $0
    ${NSD_OnClick} $0 cleoBrowseData

    ${NSD_CreateCheckbox} 0 86u 100% 12u "Create a &desktop shortcut"
    Pop $cleoDesktopBox
    ${If} $cleoWantDesktop != "0"
      ${NSD_Check} $cleoDesktopBox
    ${EndIf}
    ${NSD_CreateCheckbox} 0 102u 100% 12u "Create a &Start Menu shortcut"
    Pop $cleoMenuBox
    ${If} $cleoWantMenu != "0"
      ${NSD_Check} $cleoMenuBox
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function cleoBrowseData
    ${NSD_GetText} $cleoDataField $0
    nsDialogs::SelectFolderDialog "Choose where ${PRODUCT_NAME} keeps its data" "$0"
    Pop $0
    ${If} $0 != error
    ${AndIf} $0 != ""
      ${NSD_SetText} $cleoDataField "$0"
    ${EndIf}
  FunctionEnd

  ; Refuses (stays on the page) a data folder Studio could not use, or that would be unsafe to remove later.
  Function cleoOptionsLeave
    StrLen $0 $INSTDIR
    ${If} $0 > 100
      MessageBox MB_OK|MB_ICONEXCLAMATION "Go Back and choose an install folder with a path of at most 100 characters: Windows could not update ${PRODUCT_NAME} in $INSTDIR."
      Abort
    ${EndIf}
    ${NSD_GetState} $cleoDesktopBox $cleoWantDesktop
    ${NSD_GetState} $cleoMenuBox $cleoWantMenu
    ${NSD_GetText} $cleoDataField $0
    ; No trailing backslash.
    StrCpy $1 $0 1 -1
    ${If} $1 == "\"
      StrCpy $0 $0 -1
    ${EndIf}
    ; A full path, and not a whole drive: `D:\...` or `\\server\share\...`.
    StrCpy $1 $0 2 1
    StrCpy $2 $0 2
    ${If} $1 != ":\"
    ${AndIf} $2 != "\\"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Choose a folder with its full path, such as D:\Cleo Studio Data."
      Abort
    ${EndIf}
    StrLen $1 $0
    ${If} $1 <= 3
      MessageBox MB_OK|MB_ICONEXCLAMATION "Choose a folder, not a whole drive."
      Abort
    ${EndIf}
    ${If} $0 == $INSTDIR
      MessageBox MB_OK|MB_ICONEXCLAMATION "Choose a folder other than the install folder itself, such as $INSTDIR\Data."
      Abort
    ${EndIf}
    ; Inside the install folder it must sit directly in it (as `Data` does): that is the folder the uninstaller
    ; keeps when it removes ${PRODUCT_NAME}'s files.
    StrLen $1 "$INSTDIR\"
    StrCpy $2 $0 $1
    ${If} $2 == "$INSTDIR\"
      StrCpy $2 $0 "" $1
      ${StrContains} $3 "\" $2
      ${If} $3 != ""
        MessageBox MB_OK|MB_ICONEXCLAMATION "Inside the install folder, the data folder has to be directly in it, such as $INSTDIR\Data."
        Abort
      ${EndIf}
    ${EndIf}

    ; Both folders can be written, by whoever runs this installer (an all-users install runs elevated; the data
    ; folder is opened to every user in customInstall). Folders made only to try are removed again.
    ${IfNot} ${FileExists} "$INSTDIR\*.*"
      StrCpy $4 "made"
    ${Else}
      StrCpy $4 ""
    ${EndIf}
    ClearErrors
    CreateDirectory "$INSTDIR"
    FileOpen $3 "$INSTDIR\.cleo-write-test" w
    ${If} ${Errors}
      ${If} $4 == "made"
        RMDir "$INSTDIR"
      ${EndIf}
      MessageBox MB_OK|MB_ICONEXCLAMATION "${PRODUCT_NAME} cannot be installed in $INSTDIR: this account cannot write there. Go Back and choose another folder, or install it for all users."
      Abort
    ${EndIf}
    FileClose $3
    Delete "$INSTDIR\.cleo-write-test"

    ${IfNot} ${FileExists} "$0\*.*"
      StrCpy $5 "made"
    ${Else}
      StrCpy $5 ""
    ${EndIf}
    ClearErrors
    CreateDirectory "$0"
    FileOpen $3 "$0\.cleo-write-test" w
    ${If} ${Errors}
      ${If} $5 == "made"
        RMDir "$0"
      ${EndIf}
      ${If} $4 == "made"
        RMDir "$INSTDIR"
      ${EndIf}
      MessageBox MB_OK|MB_ICONEXCLAMATION "${PRODUCT_NAME} cannot write to $0. Choose another data folder."
      Abort
    ${EndIf}
    FileClose $3
    Delete "$0\.cleo-write-test"
    ${If} $5 == "made"
      RMDir "$0"
    ${EndIf}
    ${If} $4 == "made"
      RMDir "$INSTDIR"
    ${EndIf}
    StrCpy $cleoDataFolder $0
  FunctionEnd
!macroend

; The data folder an existing install at LOCATION recorded (into PREV), read before the old uninstaller removes
; its files. A `<install>.cleo-data` folder left beside it means an update stopped between moving the data folder
; aside and putting it back: put it back now.
!macro cleoReadPrevious ROOT LOCATION PREV
  ReadRegStr ${LOCATION} ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
  StrCpy ${PREV} ""
  ${If} ${LOCATION} != ""
    ClearErrors
    ReadINIStr ${PREV} "${LOCATION}\cleo-studio.ini" "Data" "Folder"
    ${If} ${Errors}
      StrCpy ${PREV} ""
    ${EndIf}
    ${If} ${FileExists} "${LOCATION}.cleo-data\*.*"
      ${If} ${PREV} == ""
        StrCpy ${PREV} "${LOCATION}\Data"
      ${EndIf}
      ${IfNot} ${FileExists} "${PREV}\*.*"
        CreateDirectory "${LOCATION}"
        Rename "${LOCATION}.cleo-data" "${PREV}"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  StrCpy $cleoDataFolder ""
  StrCpy $cleoDataDefault ""
  StrCpy $cleoWantDesktop ""
  StrCpy $cleoWantMenu ""
  !insertmacro cleoReadPrevious HKCU $cleoPrevLocUser $cleoPrevDataUser
  !insertmacro cleoReadPrevious HKLM $cleoPrevLocMachine $cleoPrevDataMachine
!macroend

!macro customInstall
  ; The data folder: the page's choice; else (a silent run: an update, or an install with no pages) the one the
  ; install being replaced recorded; else, for a fresh install, `Data` inside the install folder. An update of an
  ; install that never recorded one (v1.2.0.x) records none, so it keeps using %APPDATA% and Documents.
  ${If} $cleoDataFolder == ""
    ${If} $installMode == "all"
      StrCpy $cleoDataFolder $cleoPrevDataMachine
      StrCpy $0 $cleoPrevLocMachine
    ${Else}
      StrCpy $cleoDataFolder $cleoPrevDataUser
      StrCpy $0 $cleoPrevLocUser
    ${EndIf}
    ${If} $cleoDataFolder == ""
    ${AndIf} $0 == ""
      StrCpy $cleoDataFolder "$INSTDIR\Data"
    ${EndIf}
  ${EndIf}

  ${If} $cleoDataFolder != ""
    CreateDirectory "$cleoDataFolder"
    ; UTF-16LE with a byte-order mark, so a path with any characters reads back the same (ReadINIStr reads it too).
    ClearErrors
    FileOpen $0 "$INSTDIR\cleo-studio.ini" w
    ${IfNot} ${Errors}
      FileWriteWord $0 0xFEFF
      FileWriteUTF16LE $0 "[Data]$\r$\nFolder=$cleoDataFolder$\r$\n"
      FileClose $0
    ${EndIf}
    ; For all users: the data folder may sit in Program Files, which only administrators can write to. Every user
    ; of the machine runs Studio with it, so the Users group gets to change what is in it (not the app's files).
    ${If} $installMode == "all"
      nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$cleoDataFolder" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q'
      Pop $0
    ${EndIf}
  ${EndIf}

  ; The shortcuts the page left unticked. electron-builder made both just before this; a silent update keeps
  ; whatever the user had (--keep-shortcuts), and never shows the page, so nothing is unticked then.
  ${If} $cleoWantDesktop == "0"
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${EndIf}
  ${If} $cleoWantMenu == "0"
    WinShell::UninstShortcut "$newStartMenuLink"
    Delete "$newStartMenuLink"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i, i, i, i) v (0x08000000, 0, 0, 0)'
!macroend

; Puts the data folder back where it was (see customRemoveFiles).
!macro cleoPutDataBack
  ${If} $cleoDataChild != ""
    CreateDirectory "$INSTDIR"
    Rename "$INSTDIR.cleo-data" "$INSTDIR\$cleoDataChild"
  ${EndIf}
!macroend

; Replaces electron-builder's file removal (templates/nsis/uninstaller.nsh), which it repeats unchanged, around
; the data folder: one inside the install folder is moved aside first (a rename on the same drive) and put back
; after, so neither an update nor an uninstall that keeps the data deletes it. On an uninstall by hand the user
; is asked whether to delete the data too, No by default; a silent uninstall and an update never delete it.
!macro customRemoveFiles
  Var /GLOBAL cleoData        ; the data folder cleo-studio.ini names (empty: none)
  Var /GLOBAL cleoDataChild   ; its name, when it sits directly in $INSTDIR
  Var /GLOBAL cleoDeleteData  ; "1": the user chose to delete it

  StrCpy $cleoDataChild ""
  StrCpy $cleoDeleteData "0"
  ClearErrors
  ReadINIStr $cleoData "$INSTDIR\cleo-studio.ini" "Data" "Folder"
  ${If} ${Errors}
    StrCpy $cleoData ""
  ${EndIf}

  ${If} $cleoData != ""
    ; Directly in the install folder? Then its first path part there is what to keep.
    StrLen $R8 "$INSTDIR\"
    StrCpy $R9 $cleoData $R8
    ${If} $R9 == "$INSTDIR\"
      StrCpy $cleoDataChild $cleoData "" $R8
      StrCpy $R7 0
      ${Do}
        StrCpy $R9 $cleoDataChild 1 $R7
        ${If} $R9 == ""
          ${ExitDo}
        ${EndIf}
        ${If} $R9 == "\"
          StrCpy $cleoDataChild $cleoDataChild $R7
          ${ExitDo}
        ${EndIf}
        IntOp $R7 $R7 + 1
      ${Loop}
    ${EndIf}

    ${IfNot} ${Silent}
    ${AndIfNot} ${isUpdated}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete ${PRODUCT_NAME}'s data?$\r$\n$\r$\n$cleoData\Projects: your projects and installed examples$\r$\n$cleoData\User Data: the Creator library, settings and caches$\r$\n$\r$\nChoose No to keep them; installing ${PRODUCT_NAME} again finds them." IDNO cleoKeepData
      StrCpy $cleoDeleteData "1"
      cleoKeepData:
    ${EndIf}
  ${EndIf}

  ; Kept: out of the way of the removal below. If it cannot move (something has a file in it open), stop before
  ; anything is deleted.
  ${If} $cleoDataChild != ""
  ${AndIf} $cleoDeleteData == "0"
    ${If} ${FileExists} "$INSTDIR\$cleoDataChild\*.*"
      ClearErrors
      Rename "$INSTDIR\$cleoDataChild" "$INSTDIR.cleo-data"
      ${If} ${Errors}
        DetailPrint "The data folder $INSTDIR\$cleoDataChild is in use"
        Abort "${PRODUCT_NAME}'s data folder $INSTDIR\$cleoDataChild is in use. Close what has a file in it open and try again; nothing was removed."
      ${EndIf}
    ${Else}
      StrCpy $cleoDataChild ""
    ${EndIf}
  ${Else}
    StrCpy $cleoDataChild ""
  ${EndIf}

  ; electron-builder's removal, as in templates/nsis/uninstaller.nsh, with the data folder put back before it gives up.
  ${if} ${isUpdated}
    CreateDirectory "$PLUGINSDIR\old-install"

    Push ""
    Call un.atomicRMDir
    Pop $R0

    ${if} $R0 != 0
      DetailPrint "File is busy, aborting: $R0"

      # Attempt to restore previous directory
      Push ""
      Call un.restoreFiles
      Pop $R0

      !insertmacro cleoPutDataBack
      Abort `Can't rename "$INSTDIR" to "$PLUGINSDIR\old-install".`
    ${endif}

  ${endif}

  # Remove all files (or remaining shallow directories from the block above)
  RMDir /r $INSTDIR

  !insertmacro cleoPutDataBack

  ; Deleted, when the user said so: Studio's two folders, then the data folder itself if that left it empty (a
  ; folder the user also keeps other things in survives).
  ${If} $cleoDeleteData == "1"
    RMDir /r "$cleoData\User Data"
    RMDir /r "$cleoData\Projects"
    RMDir "$cleoData"
  ${EndIf}
!macroend
