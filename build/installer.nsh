; Slint installer theme. Hooks are inserted by electron-builder's NSIS template at the matching page positions.
; Palette: blackberry #241024 / pale ink #F4E8F7. Wizard pages that Windows draws itself stay system-coloured.

!macro customHeader
  BrandingText "Slint ${VERSION}  |  development build, not code-signed"
!macroend

!macro customWelcomePage
  !define MUI_BGCOLOR "241024"
  !define MUI_TEXTCOLOR "F4E8F7"
  !define MUI_WELCOMEPAGE_TITLE "Meet Slint"
  !define MUI_WELCOMEPAGE_TEXT "A wallet that lives on this computer.$\r$\n$\r$\nYour keys are encrypted here, never uploaded, and no account is needed. Slint will install in a minute and does not run anything until you open it.$\r$\n$\r$\nClick Next to continue."
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customFinishPage
  Function StartApp
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd
  Function OpenExtensionFolder
    ExecShell "open" "$INSTDIR\resources\extension"
  FunctionEnd
  !define MUI_FINISHPAGE_TITLE "Slint is ready"
  !define MUI_FINISHPAGE_TEXT "Create a wallet or restore one with your recovery phrase.$\r$\n$\r$\nWrite your recovery phrase on paper and keep it offline: it is the only way to get your funds back.$\r$\n$\r$\nOptional: the Slint browser extension lets websites ask your wallet for approval. Load it from the folder below (Chrome, Edge, Brave: Extensions > Developer mode > Load unpacked)."
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Open Slint now"
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Show the browser extension folder"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION OpenExtensionFolder
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customUnWelcomePage
  !define MUI_BGCOLOR "241024"
  !define MUI_TEXTCOLOR "F4E8F7"
  !define MUI_WELCOMEPAGE_TITLE "Remove Slint?"
  !define MUI_WELCOMEPAGE_TEXT "This removes the Slint application.$\r$\n$\r$\nYour encrypted vault is kept in your user profile (AppData\Roaming\slint-wallet) and is not deleted. Make sure you still have your recovery phrase before you continue.$\r$\n$\r$\nClick Next to uninstall."
  !insertmacro MUI_UNPAGE_WELCOME
!macroend
