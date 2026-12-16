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
- **Über GitHub (privates Repository):** Actions → „Release bauen“ → *Run workflow*. Version leer lassen = letzte + 1.
  Der Workflow (`.github/workflows/release.yml`) ruft `build.ps1` auf und legt ein Release `vX.Y.Z` mit dem Installer an.
- **Im Programm:** Zahnrad → *Updates…*: Repository (`besitzer/name`) und Token eintragen. Prüft beim Start und alle
  6 h (abschaltbar), oben rechts erscheint dann „Update X.Y.Z“. *Installieren* lädt den Installer, startet ihn still,
  das Dashboard wird beendet, ersetzt und neu gestartet. Code: `updater.py`, `src\lib\update.tsx`, `UpdateDialog.tsx`.
- **Token:** GitHub → Settings → Developer settings → Fine-grained tokens → nur dieses Repository,
  Repository permissions → *Contents: Read-only*. Wird per Windows-DPAPI verschlüsselt in
  `%APPDATA%\AdminDashboardReact\update.json` gespeichert, nie im Repository.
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
- Update-Funktionen `upd_*` (→ `updater.py`).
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
