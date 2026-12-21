!macro customInstall
  WriteRegStr HKCU "Software\Classes\ZovikBrowser.Url" "" "ZOVIK Browser web link"
  WriteRegStr HKCU "Software\Classes\ZovikBrowser.Url" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\ZovikBrowser.Url\DefaultIcon" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Classes\ZovikBrowser.Url\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --zovik-link -- "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser" "" "ZOVIK Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser\DefaultIcon" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser\Capabilities" "ApplicationName" "ZOVIK Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser\Capabilities" "ApplicationDescription" "Browse HTTP and HTTPS links in ZOVIK Browser"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser\Capabilities\URLAssociations" "http" "ZovikBrowser.Url"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\ZovikBrowser\Capabilities\URLAssociations" "https" "ZovikBrowser.Url"
  WriteRegStr HKCU "Software\RegisteredApplications" "ZOVIK Browser" "Software\Clients\StartMenuInternet\ZovikBrowser\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "ZOVIK Browser"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\ZovikBrowser"
  DeleteRegKey HKCU "Software\Classes\ZovikBrowser.Url"
!macroend
