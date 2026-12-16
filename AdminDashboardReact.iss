; Installer für das Admin Dashboard (React-Version), Inno Setup 6. Gebaut von build.ps1 bzw. dem GitHub-Workflow:
;   ISCC.exe /DAppVer=6.0.0 AdminDashboardReact.iss
; Eigene AppId, eigener Ordner und eigene exe -> installiert sich NEBEN die alte App und ersetzt sie nicht.
; Erst beim endgültigen Umstieg auf die alte AppId/Namen umstellen.
; Installiert nur für den aktuellen Benutzer (keine Adminrechte) nach %LOCALAPPDATA%\Programs\AdminDashboardReact.
; Daten liegen in %APPDATA%\AdminDashboardReact und bleiben bei Update und Deinstallation erhalten.
;
; Update aus dem Programm: updater.py startet diesen Installer mit /VERYSILENT. Dann beendet [Code] das Dashboard,
; die Dateien werden ersetzt und der [Run]-Eintrag mit Check: WizardSilent startet es wieder.

#ifndef AppVer
  #define AppVer "0.0.0"
#endif

[Setup]
; AppId nie ändern - daran erkennt Windows Updates und die Deinstallation
AppId={{FA3B9C87-C236-4233-AFB9-7FC86EDB2138}
AppName=Admin Dashboard React
AppVersion={#AppVer}
AppVerName=Admin Dashboard React {#AppVer}
VersionInfoVersion={#AppVer}
DefaultDirName={localappdata}\Programs\AdminDashboardReact
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=installer
OutputBaseFilename=AdminDashboardReact-Setup-{#AppVer}
SetupIconFile=app.ico
UninstallDisplayIcon={app}\AdminDashboardReact.exe
UninstallDisplayName=Admin Dashboard React
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=no
RestartApplications=no

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"

[Tasks]
Name: "autostart"; Description: "Mit Windows starten (Autostart)"; GroupDescription: "Zusätzlich:"; Flags: unchecked
Name: "desktopicon"; Description: "Verknüpfung auf dem Desktop"; GroupDescription: "Zusätzlich:"; Flags: unchecked

[Files]
Source: "dist\AdminDashboardReact\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"

[Icons]
Name: "{autoprograms}\Admin Dashboard React"; Filename: "{app}\AdminDashboardReact.exe"
Name: "{autodesktop}\Admin Dashboard React"; Filename: "{app}\AdminDashboardReact.exe"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "AdminDashboardReact"; ValueData: """{app}\AdminDashboardReact.exe"""; Tasks: autostart

[Run]
Filename: "{app}\AdminDashboardReact.exe"; Description: "Admin Dashboard React jetzt starten"; Flags: nowait postinstall skipifsilent
; nach einem Update aus dem Programm (still) automatisch wieder starten
Filename: "{app}\AdminDashboardReact.exe"; Flags: nowait; Check: WizardSilent

[Code]
procedure StopDashboard();
var
  rc: Integer;
begin
  { nur die React-Version beenden - die alte App (AdminDashboard.exe) bleibt laufen }
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/f /im AdminDashboardReact.exe', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Sleep(600);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopDashboard();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  StopDashboard();
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\Microsoft\Windows\CurrentVersion\Run', 'AdminDashboardReact');
end;
