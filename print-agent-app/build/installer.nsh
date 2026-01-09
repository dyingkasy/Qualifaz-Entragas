!include "LogicLib.nsh"

!macro customInit
  ${IfNot} ${UAC_IsAdmin}
    ShowWindow $HWNDPARENT ${SW_HIDE}
    !insertmacro UAC_RunElevated
    Quit
  ${EndIf}
!macroend

!macro customInstall
  CreateDirectory "$INSTDIR\\service"
  CreateDirectory "$INSTDIR\\service\\logs"
  CopyFiles /SILENT "$INSTDIR\\resources\\app.asar.unpacked\\src\\service\\*.*" "$INSTDIR\\service"

  FileOpen $9 "$INSTDIR\\service\\install.log" w
  FileWrite $9 "Installing DeliveryHubPrintAgent service...$\r$\n"

  ExecWait '"$INSTDIR\\service\\DeliveryHubPrintAgentService.exe" install' $0
  FileWrite $9 "install exit=$0$\r$\n"
  ${If} $0 != 0
    FileWrite $9 "Install failed. Make sure you allowed UAC/admin elevation during install.$\r$\n"
  ${EndIf}

  ExecWait '"$INSTDIR\\service\\DeliveryHubPrintAgentService.exe" start' $2
  FileWrite $9 "start exit=$2$\r$\n"
  ${If} $2 != 0
    FileWrite $9 "Start failed. Check Windows Services and install.log.$\r$\n"
  ${EndIf}

  ExecWait '"$INSTDIR\\service\\DeliveryHubPrintAgentService.exe" status' $4
  FileWrite $9 "status exit=$4$\r$\n"

  FileClose $9

  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Falha ao instalar o serviço do Print Agent. Veja: $INSTDIR\\service\\install.log"
  ${EndIf}

  ${If} $2 != 0
    MessageBox MB_ICONSTOP "Falha ao iniciar o serviço do Print Agent. Veja: $INSTDIR\\service\\install.log"
  ${EndIf}
!macroend

!macro customUnInstall
  ExecWait '"$INSTDIR\\service\\DeliveryHubPrintAgentService.exe" stop'
  ExecWait '"$INSTDIR\\service\\DeliveryHubPrintAgentService.exe" uninstall'
!macroend
