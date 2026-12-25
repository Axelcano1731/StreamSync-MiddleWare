; installer.nsh — se incluye automáticamente en el instalador de StreamSync.
;
; Las versiones 1.0.x guardaban los ajustes, sonidos, alertas y entradas DENTRO
; de la carpeta del programa (resources\Backend\data). Al actualizar, el
; instalador quita la versión vieja y esa carpeta se borraba con todo.
;
; Antes de quitar nada, este paso copia esos datos a
;   %APPDATA%\StreamSync\datos-instalacion-anterior
; y la 1.1.0 los trae a su carpeta de datos la primera vez que se abre.

!include LogicLib.nsh

!macro streamsyncGuardarDatosAnteriores ROOT
  ReadRegStr $R0 ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\resources\Backend\data\*.json"
    CreateDirectory "$R1"
    CopyFiles /SILENT "$R0\resources\Backend\data\*.*" "$R1"
  ${EndIf}
!macroend

!macro customInit
  Push $R0
  Push $R1
  ; Carpeta del usuario actual (%APPDATA%), aunque luego se instale para todos.
  ReadEnvStr $R1 APPDATA
  StrCpy $R1 "$R1\StreamSync\datos-instalacion-anterior"
  ; Primero "para todos los usuarios" y después "solo para mí": si existen las
  ; dos, la de "solo para mí" queda encima (es la que usa esta persona).
  !insertmacro streamsyncGuardarDatosAnteriores HKLM
  !insertmacro streamsyncGuardarDatosAnteriores HKCU
  Pop $R1
  Pop $R0
!macroend
