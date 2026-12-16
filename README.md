# Admin Dashboard – React-Version (im Aufbau)

Neue Oberfläche mit React, TypeScript, Tailwind und shadcn/ui, Look „Glut“. Das Python-Backend bleibt:
`app.py` ist eine Kopie von `dev\app.py` mit wenigen Änderungen (siehe unten).

## Starten (Entwicklung)

```powershell
npm install        # einmalig
npm run build      # baut src\ zu dist\index.html und kopiert sie als dashboard.html hierher
python app.py      # startet die App
```

`npm run dev` zeigt die Oberfläche im Browser mit Beispieldaten (ohne pywebview).

## Bauen und Updates

- **Lokal:** `powershell -ExecutionPolicy Bypass -File build.ps1` → `installer\AdminDashboardReact-Setup-<Version>.exe`
  (braucht Inno Setup). Beendet keine laufende App.
- **Neue Version veröffentlichen** (wie bei mortel):
  1. Version in `VERSION.txt` erhöhen und oben in `src/changelog.json` einen Eintrag ergänzen.
  2. Hochladen (auf `main`). Der Workflow „Prüfen“ (`check.yml`) baut die Oberfläche und prüft, ob Changelog und Version zusammenpassen.
  3. Auf GitHub unter Actions → *Release* → *Run workflow* starten. Die Action baut den Installer, signiert ihn und
     legt Tag `vX.Y.Z` und Release mit Installer und `latest.json` an (`make_latest.py`). Installierte Apps finden das Update von selbst.
- **Im Programm:** 4 s nach dem Start und danach alle 6 h liest das Dashboard
  `https://github.com/leanderhertle/admin-dashboard/releases/latest/download/latest.json` (öffentlich, kein Token).
  Bei einer neuen Version erscheint unten rechts ein Hinweis mit *Installieren*. Das Dashboard lädt dann, prüft Prüfsumme
  und Signatur und startet den Installer passiv (Fortschrittsfenster, danach Neustart). Nach dem Update öffnet sich
  „Was ist neu“ einmal. Zahnrad → *Nach Updates suchen* / *Was ist neu*. Code: `updater.py`, `src\lib\update.tsx`,
  `UpdateDialog.tsx`, `WhatsNew.tsx`.
- **Signatur:** Ed25519 (`ed25519.py`, reines Python) über `<version>\n<sha256 des Installers>`. Der öffentliche Schlüssel
  steht in `updater.py` (`PUBKEY`). Der geheime Schlüssel muss als Repository-Secret `UPDATE_SIGNING_KEY` eingetragen sein
  und gehört nie ins Repository. Ohne passenden Schlüssel bricht der Workflow ab, bevor ein Release entsteht.
- **Eigene Installation:** eigene AppId, Ordner `%LOCALAPPDATA%\Programs\AdminDashboardReact`, exe
  `AdminDashboardReact.exe`, Autostart-Eintrag `AdminDashboardReact`. Ersetzt die alte App also nicht.
  Erst beim endgültigen Umstieg auf die alten Namen/AppId umstellen.

## Unterschiede von app.py zu dev\app.py

- Eigener Datenordner `%APPDATA%\AdminDashboardReact`. Beim ersten Start wird `state.json` aus
  `%APPDATA%\AdminDashboard` nur kopiert – die Daten der installierten App werden nie verändert.
- Eigene Sperre (`AdminDashboardReact-EinzigeInstanz`), eigener Fenstertitel (`MAIN_TITLE`), eigene App-ID,
  eigener Autostart-Name (`RUN_NAME`). Läuft also neben der installierten App bzw. `dev\app.py`.
- Eigener HTTP-Port 42011 (`HTTP_PORT`). pywebview nimmt sonst immer 42001; läuft schon eine andere
  Dashboard-Instanz, bekommt das Fenster sonst deren alte Oberfläche.
- Update-Funktionen `upd_get`, `upd_set(auto)`, `upd_check`, `upd_install`, `upd_progress` (→ `updater.py`).
- Pause/Sperre-Abdeckung nutzt vorerst noch die alte Oberfläche (`legacy_dashboard.html`).

## Stand

- Look „Glut“ (warmes Fast-Schwarz, Akzent Orange/Gelb, große Zahlen, Mini-Diagramme; Stile in `src\index.css`:
  `.tile`, `.gloss`, Farben `--glut`, `--ink`). Kacheln in `src\components\dash\`.
- Fertig: Grundgerüst, Brücke zu app.py (`src\lib\api.ts`), Zustand (`src\lib\state.tsx`),
  geteilte Daten für Server (`servers.tsx`) und Wetter (`weather.tsx`), Kopf mit Uhr, Leiste links,
  Kacheln Server, Wetter, Fällig, Arbeitstag (Arbeitszeit vorerst fest 07:30–16:30), Aufgaben, Antwortzeiten.
- Hintergrund (`src\components\bg\`): Holo aus dev\ als React-Komponente, neu mit Farbbereich (`hue0`/`hueSpan`),
  Wellenschärfe (`sharp`) und Randleuchten (`rim`). Wahl übers Zahnrad: „Holo warm“ (Standard), „Holo bunt“,
  „Ruhig“; gespeichert als `S.rbg`. GPU gemessen (16.12.2026, Fenster 2576×1408): Holo ≈ 28 % 3D-Last.
- Offen: übrige Widgets, Ansichten/Raster und Editor, Einstellungen, Notizblock-Anbindung, Hotkeys,
  Pause/Sperre in React, neuer Startbildschirm (splash.png ist noch der alte lila), Animationen (nur nach Absprache).
