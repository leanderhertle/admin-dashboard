import base64
import ctypes
import json
import math
import os
import re
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import webview

try:
    import psutil
except ImportError:
    psutil = None

# Anwesenheitserkennung per Kamera (optional): pip install opencv-python-headless
try:
    import cv2
    _CV_ERR = ""
    if not hasattr(cv2, "VideoCapture"):  # nur leere Hülle (OpenCV-Binärteil fehlt in der exe)
        _CV_ERR = "OpenCV unvollständig eingepackt (%s)" % (getattr(cv2, "__file__", None) or list(getattr(cv2, "__path__", [])))
        cv2 = None
except Exception as _e:  # nicht nur ImportError: in der exe scheitert cv2 manchmal an DLLs/numpy
    cv2 = None
    _CV_ERR = "%s: %s" % (type(_e).__name__, _e)

# pywin32: win32timezone MUSS ausdrücklich importiert werden - pywin32 braucht es, um Datumswerte aus Outlook
# (ReceivedTime, Start, End) zu erzeugen. Ohne den expliziten Import packt PyInstaller es nicht in die exe,
# obwohl es auf dem PC installiert ist -> "No module named win32timezone".
try:
    import pythoncom
    import pywintypes  # noqa: F401
    import win32com.client
    import win32timezone  # noqa: F401
    _PYWIN_ERR = ""
except ImportError as _e:
    pythoncom = win32com = None
    _PYWIN_ERR = str(_e)

# Startbildschirm der exe (PyInstaller --splash splash.png): erscheint sofort beim Doppelklick, noch während sich
# die exe entpackt, und wird geschlossen, sobald das Dashboard geladen ist. Beim Start als Skript gibt es ihn nicht.
try:
    import pyi_splash
except Exception:
    pyi_splash = None
_SPLASH_LOCK = threading.Lock()


def _splash_progress(p):
    """Ladebalken im Startbildschirm auf p Prozent schieben (das Splash-Skript animiert weich dorthin)."""
    with _SPLASH_LOCK:
        if pyi_splash is None:
            return
        try:
            pyi_splash.update_text(str(int(p)))
        except Exception:
            pass


def _splash_close():
    global pyi_splash
    with _SPLASH_LOCK:
        if pyi_splash is None:
            return
        try:  # Balken noch kurz voll laufen lassen, dann schließen
            pyi_splash.update_text("100")
            time.sleep(0.35)
        except Exception:
            pass
        try:
            pyi_splash.close()
        except Exception:
            pass
        pyi_splash = None


_splash_progress(30)  # Python läuft, Module geladen


BASE = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
# React-Version: eigener Datenordner, damit sie die Daten der installierten App nie anfasst.
# Beim ersten Start wird state.json aus %APPDATA%\AdminDashboard nur KOPIERT (gelesen, nicht verändert).
MAIN_TITLE = "Admin Dashboard React"
HTTP_PORT = 42011  # pywebview nimmt sonst immer 42001 - das belegt schon die alte App bzw. dev\app.py
_OLD_DATA = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "AdminDashboard")
DATA = os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "AdminDashboardReact")
os.makedirs(DATA, exist_ok=True)
if not os.path.exists(os.path.join(DATA, "state.json")) and os.path.exists(os.path.join(_OLD_DATA, "state.json")):
    import shutil as _sh
    _sh.copy2(os.path.join(_OLD_DATA, "state.json"), os.path.join(DATA, "state.json"))
STATE = os.path.join(DATA, "state.json")
_STATE_LOCK = threading.Lock()
DASHBOARD = os.path.join(BASE, "dashboard.html")  # von Vite gebaut (npm run build kopiert dist\index.html hierher), alles in einer Datei
LEGACY = os.path.join(BASE, "legacy_dashboard.html")  # alte Oberfläche - vorerst noch für Pause/Sperre-Abdeckung
try:  # Versionsnummer steht nur in VERSION.txt (wird mit in die exe gepackt)
    with open(os.path.join(BASE, "VERSION.txt"), encoding="utf-8") as _vf:
        APP_VERSION = _vf.read().strip() or "?"
except OSError:
    APP_VERSION = "?"
ICON = os.path.join(BASE, "app.ico")


def _cover_html(cfg):
    """Dashboard-HTML im Abdeck-Modus. cfg["mid"]=True -> mittlerer Monitor mit Fallblatt-Uhr/PAUSE und
    Entsperren, sonst nur der Ambient-Hintergrund."""
    with open(LEGACY, encoding="utf-8") as f:
        html = f.read()
    return html.replace("</head>", "<script>window.__CV=%s</script></head>" % json.dumps(cfg), 1)


def _monitors():
    """Alle Monitore (Windows, echte Pixel inkl. Taskleisten-Bereich), links -> rechts sortiert."""
    mons = []
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            u = ctypes.windll.user32

            class MI(ctypes.Structure):
                _fields_ = [("cb", wintypes.DWORD), ("rcMonitor", wintypes.RECT),
                            ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]
            CB = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HANDLE, wintypes.HDC,
                                    ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
            u.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.c_void_p]

            def cb(h, dc, r, l):
                mi = MI()
                mi.cb = ctypes.sizeof(MI)
                if u.GetMonitorInfoW(h, ctypes.byref(mi)):
                    rc = mi.rcMonitor
                    mons.append({"x": rc.left, "y": rc.top, "w": rc.right - rc.left, "h": rc.bottom - rc.top,
                                 "primary": bool(mi.dwFlags & 1)})
                return True
            f = CB(cb)
            u.EnumDisplayMonitors(None, None, f, 0)
        except Exception:
            mons = []
    if not mons:
        try:
            for s in webview.screens:
                mons.append({"x": s.x, "y": s.y, "w": s.width, "h": s.height, "primary": s.x == 0 and s.y == 0})
        except Exception:
            pass
    mons.sort(key=lambda m: (m["x"] + m["w"] / 2, m["y"]))
    return mons


def _mid_index(mons):
    """Mittlerer Monitor (bei 3 der mittlere; bei gerader Anzahl der Hauptmonitor)."""
    if len(mons) % 2:
        return len(mons) // 2
    for i, m in enumerate(mons):
        if m["primary"]:
            return i
    return 0


def _pin(title, m, activate=False):
    """Setzt das Abdeckfenster exakt auf den ganzen Monitor und ganz nach oben - damit ist auch die
    Taskleiste verdeckt (die ist sonst selbst 'immer oben')."""
    if os.name != "nt":
        return False
    try:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32
        u.FindWindowW.restype = wintypes.HWND
        u.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
        u.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                   ctypes.c_int, ctypes.c_int, wintypes.UINT]
        hwnd = u.FindWindowW(None, title)
        if not hwnd:
            return False
        # SWP_SHOWWINDOW | SWP_NOOWNERZORDER (+ SWP_NOACTIVATE wenn nicht aktivieren)
        u.SetWindowPos(hwnd, wintypes.HWND(-1), m["x"], m["y"], m["w"], m["h"],
                       0x0040 | 0x0200 | (0 if activate else 0x0010))
        if activate:
            u.SetForegroundWindow(hwnd)
        return True
    except Exception:
        return False


def _is_front(h, titles=()):
    """Ist eines unserer Abdeckfenster (oder ein Fenster mit einem der Titel) gerade das Vordergrundfenster?"""
    if os.name != "nt":
        return True
    try:
        from ctypes import wintypes as W
        u = ctypes.windll.user32
        u.GetForegroundWindow.restype = W.HWND
        fg = u.GetForegroundWindow()
        if not fg:
            return False
        if fg == h:
            return True
        b = ctypes.create_unicode_buffer(256)
        u.GetWindowTextW(W.HWND(fg), b, 256)
        return b.value in titles
    except Exception:
        return True


def _force_front(h):
    """Holt das Fenster wirklich in den Vordergrund inkl. Tastaturfokus. Windows blockt SetForegroundWindow sonst
    gern (Vordergrund-Sperre) - dann tippt man ins Fenster dahinter. Gibt True zurück, wenn es geklappt hat."""
    if os.name != "nt" or not h:
        return False
    try:
        from ctypes import wintypes as W
        u, k = ctypes.windll.user32, ctypes.windll.kernel32
        u.GetForegroundWindow.restype = W.HWND
        u.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.c_void_p]
        for f in (u.SetForegroundWindow, u.BringWindowToTop, u.SetFocus, u.SetActiveWindow, u.IsIconic):
            f.argtypes = [W.HWND]
        h = W.HWND(h) if not isinstance(h, W.HWND) else h
        if u.IsIconic(h):
            u.ShowWindow(h, 9)
        fg = u.GetForegroundWindow()
        me = k.GetCurrentThreadId()
        tf = u.GetWindowThreadProcessId(fg, None) if fg else 0
        th = u.GetWindowThreadProcessId(h, None)
        u.keybd_event(0x12, 0, 0, 0)  # kurz Alt -> hebt die Vordergrund-Sperre auf
        u.keybd_event(0x12, 0, 2, 0)
        att = [t for t in {tf, th} - {me, 0}]
        for t in att:
            u.AttachThreadInput(me, t, True)
        try:
            u.BringWindowToTop(h)
            u.SetForegroundWindow(h)
            u.SetActiveWindow(h)
            u.SetFocus(h)
        finally:
            for t in att:
                u.AttachThreadInput(me, t, False)
        return u.GetForegroundWindow() == h.value
    except Exception:
        return False


def _check(s):
    """Prüft einen Server per TCP-Port (wenn angegeben) sonst per Ping."""
    t = time.time()
    try:
        port = int(s.get("port") or 0)
        if port:
            socket.create_connection((s["host"], port), timeout=2).close()
        else:
            cmd = ["ping", "-n", "1", "-w", "1500", s["host"]] if os.name == "nt" \
                else ["ping", "-c", "1", "-W", "2", s["host"]]
            r = subprocess.run(cmd, capture_output=True, timeout=5,
                               creationflags=0x08000000 if os.name == "nt" else 0)
            if r.returncode != 0 or b"TTL" not in r.stdout.upper():
                raise OSError("kein Ping")
        return {"id": s["id"], "up": True, "ms": round((time.time() - t) * 1000)}
    except Exception:
        return {"id": s["id"], "up": False, "ms": None}


# ---------- IT-Widgets: Zertifikate & Domains, Backup, AD-Konten, Ping/Port, Security-News ----------
def _ssl_ctx(verify=True):
    """TLS-Kontext. Die Firewall prüft HTTPS (TLS-Inspection); ihr Zertifikat erfüllt die sehr strenge
    X509-Prüfung neuer Python-Versionen nicht ("Missing Authority Key Identifier") - diese Zusatzstrenge
    wird abgeschaltet, die normale Zertifikatsprüfung bleibt aktiv."""
    import ssl
    ctx = ssl.create_default_context()
    ctx.verify_flags &= ~getattr(ssl, "VERIFY_X509_STRICT", 0)
    if not verify:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _http(url, timeout=12):
    import urllib.request
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AdminDashboard",
                                               "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout, context=_ssl_ctx()) as r:
        return r.read()


def _cert_info(host, port):
    """Ablaufdatum des Zertifikats, das host:port ausliefert (auch interne/selbst signierte Zertifikate)."""
    import ssl
    import tempfile
    with socket.create_connection((host, port), timeout=6) as s:
        with _ssl_ctx(False).wrap_socket(s, server_hostname=host) as t:
            der = t.getpeercert(binary_form=True)
    fd, p = tempfile.mkstemp(suffix=".pem")
    try:
        os.write(fd, ssl.DER_cert_to_PEM_cert(der).encode("ascii"))
        os.close(fd)
        info = ssl._ssl._test_decode_cert(p)  # noqa: SLF001 - einziger Zertifikats-Parser der Standardbibliothek
    finally:
        try:
            os.remove(p)
        except OSError:
            pass
    pick = lambda key: next((v for rdn in info.get(key, ()) for k, v in rdn if k == "commonName"), "")  # noqa: E731
    return {"exp": ssl.cert_time_to_seconds(info["notAfter"]), "cn": pick("subject"), "iss": pick("issuer")}


def _rdap_exp(domain):
    """Ablaufdatum einer Domain über RDAP (Nachfolger von WHOIS). Manche Registries (z. B. DENIC für .de)
    veröffentlichen keins -> None."""
    import urllib.error
    import urllib.parse
    try:
        d = json.loads(_http("https://rdap.org/domain/" + urllib.parse.quote(domain), 15))
    except urllib.error.HTTPError as e:
        if e.code == 404:  # Registry ohne RDAP bzw. ohne öffentliches Ablaufdatum (z. B. .de)
            return None
        raise
    for e in d.get("events", []):
        if e.get("eventAction") == "expiration" and e.get("eventDate"):
            return datetime.fromisoformat(e["eventDate"].replace("Z", "+00:00")).timestamp()
    return None


def _ps_json(script, env=None, timeout=60):
    """PowerShell ausführen und JSON zurückgeben. Eingaben immer über env, nie in den Befehl einsetzen."""
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                        "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script],
                       capture_output=True, timeout=timeout, creationflags=0x08000000,
                       env={**os.environ, **(env or {})})
    if r.returncode != 0:
        raise RuntimeError((r.stderr.decode("utf-8", "replace").strip().splitlines() or ["Fehler"])[0][:300])
    raw = r.stdout.decode("utf-8-sig", "replace").strip()
    return json.loads(raw) if raw else None


BACKUP_PS = r"""
$out=@()
foreach($h in ($env:BK_HOSTS -split ',')){ $h=$h.Trim(); if(-not $h){continue}
 try{
  $a=@{FilterHashtable=@{LogName='Veeam Backup';StartTime=(Get-Date).AddHours(-[int]$env:BK_HOURS)}}
  if($h -notin @('.','localhost')){$a.ComputerName=$h}
  $n=0
  foreach($e in (Get-WinEvent @a)){
   $m=[string]$e.Message
   if($m -match "(?is)'(.+?)'.*?finished with (Success|Warning|Failed)" -or $m -match '(?is)^(.*?) finished with (Success|Warning|Failed)'){
    $out+=[pscustomobject]@{h=$h;job=$Matches[1].Trim();res=$Matches[2];t=$e.TimeCreated.ToUniversalTime().ToString('o');id=$e.Id;msg=$(if($m.Length -gt 4000){$m.Substring(0,4000)}else{$m})};$n++ } }
  if(-not $n){$out+=[pscustomobject]@{h=$h;none=1}}
 }catch{
  if($_.FullyQualifiedErrorId -like 'NoMatchingEventsFound*'){$out+=[pscustomobject]@{h=$h;none=1}}
  else{$out+=[pscustomobject]@{h=$h;err=$_.Exception.Message}} } }
ConvertTo-Json -InputObject @($out) -Compress -Depth 3
"""

AD_PS = r"""
$dn=([ADSI]'LDAP://RootDSE').defaultNamingContext; $base=[ADSI]('LDAP://'+$dn)
function S($f,$p,$scope){ $s=New-Object DirectoryServices.DirectorySearcher($base,$f,[string[]]$p); $s.PageSize=500; if($scope){$s.SearchScope=$scope}; $s }
function V($r,$k){ if($r.Properties[$k].Count){$r.Properties[$k][0]}else{$null} }
$d=(S '(objectClass=domainDNS)' @('lockoutduration','maxpwdage') 'Base').FindOne()
$lockDur=[math]::Abs([int64](V $d 'lockoutduration')); $maxAge=[math]::Abs([int64](V $d 'maxpwdage'))
$now=(Get-Date).ToFileTimeUtc(); $lim=(Get-Date).AddDays([double]$env:AD_DAYS).ToFileTimeUtc(); $from=(Get-Date).AddDays(-7).ToFileTimeUtc()
$locked=@(foreach($r in (S '(&(objectCategory=person)(objectClass=user)(lockoutTime>=1))' @('samaccountname','displayname','lockouttime')).FindAll()){
 $lt=[int64](V $r 'lockouttime'); if($lockDur -eq 0 -or ($lt+$lockDur) -gt $now){
  [pscustomobject]@{u=[string](V $r 'samaccountname');n=[string](V $r 'displayname');t=[DateTime]::FromFileTimeUtc($lt).ToString('o')} } })
$f='(&(objectCategory=person)(objectClass=user)(!(userAccountControl:1.2.840.113556.1.4.803:=2))(!(userAccountControl:1.2.840.113556.1.4.803:=65536))(pwdLastSet>=1))'
$exp=@(foreach($r in (S $f @('samaccountname','displayname','pwdlastset','msds-userpasswordexpirytimecomputed')).FindAll()){
 $e=[int64](V $r 'msds-userpasswordexpirytimecomputed'); if(-not $e -and $maxAge){$e=[int64](V $r 'pwdlastset')+$maxAge}
 if($e -gt $from -and $e -lt $lim){ [pscustomobject]@{u=[string](V $r 'samaccountname');n=[string](V $r 'displayname');t=[DateTime]::FromFileTimeUtc($e).ToString('o')} } })
ConvertTo-Json -InputObject @{locked=$locked;exp=$exp;dom=[string]$dn} -Compress -Depth 3
"""

NEWS_SRC = {
    "heise": ("heise Security", "https://www.heise.de/security/feed.xml"),
    "bsi": ("BSI", "https://wid.cert-bund.de/content/public/securityAdvisory/rss"),
    "bleep": ("BleepingComputer", "https://www.bleepingcomputer.com/feed/"),
    "kev": ("CISA KEV", "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"),
}


def _news_src(key, n=25):
    """Neueste Meldungen einer Quelle: [{s: Quelle, t: Titel, l: Link, d: ISO-Datum}]"""
    import xml.etree.ElementTree as ET
    from email.utils import parsedate_to_datetime
    name, url = NEWS_SRC[key]
    body = _http(url, 20)
    if key == "kev":
        v = sorted(json.loads(body).get("vulnerabilities", []), key=lambda x: x.get("dateAdded", ""), reverse=True)[:n]
        return [{"s": name, "t": "%s – %s" % (x.get("cveID", ""), x.get("vulnerabilityName", "")),
                 "l": "https://nvd.nist.gov/vuln/detail/" + x.get("cveID", ""), "d": x.get("dateAdded", "")} for x in v]
    loc = lambda tag: tag.rsplit("}", 1)[-1]  # noqa: E731
    out = []
    for it in [e for e in ET.fromstring(body).iter() if loc(e.tag) in ("item", "entry")][:n]:
        t = l = d = ""
        for c in it:
            k = loc(c.tag)
            if k == "title":
                t = (c.text or "").strip()
            elif k == "link":
                l = (c.get("href") or c.text or "").strip() or l
            elif k in ("pubDate", "published", "updated", "date") and not d:
                d = (c.text or "").strip()
        try:
            d = parsedate_to_datetime(d).isoformat() if d and d[:1].isalpha() else d
        except Exception:
            pass
        if t:
            out.append({"s": name, "t": t, "l": l, "d": d})
    return out


def _iso(d):
    try:
        return d.strftime("%Y-%m-%dT%H:%M:%S")
    except Exception:  # ältere pywin32-Versionen liefern PyTime ohne strftime
        return "%04d-%02d-%02dT%02d:%02d:%02d" % (d.year, d.month, d.day, d.hour, d.minute, d.second)


LOG = os.path.join(DATA, "outlook.log")


def _log(msg):
    """Schreibt Outlook-Schritte nach %APPDATA%\\AdminDashboard\\outlook.log (zur Fehlersuche)."""
    try:
        if os.path.exists(LOG) and os.path.getsize(LOG) > 100000:
            os.remove(LOG)
        with open(LOG, "a", encoding="utf-8") as f:
            f.write("%s %s\n" % (datetime.now().strftime("%d.%m. %H:%M:%S"), msg))
    except OSError:
        pass


def _ol_dt(d):
    """Datum/Zeit im Format der Windows-Regionseinstellung - genau so erwartet es Outlook in Restrict().
    (Das alte "%H:%M %p" war Mischmasch und funktionierte auf deutschen Systemen nicht.)"""
    try:
        import ctypes
        from ctypes import wintypes

        class ST(ctypes.Structure):
            _fields_ = [(n, wintypes.WORD) for n in
                        ("y", "m", "dow", "d", "h", "mi", "s", "ms")]
        st = ST(d.year, d.month, (d.weekday() + 1) % 7, d.day, d.hour, d.minute, 0, 0)
        b1, b2 = ctypes.create_unicode_buffer(64), ctypes.create_unicode_buffer(64)
        k = ctypes.windll.kernel32
        if k.GetDateFormatEx(None, 1, ctypes.byref(st), None, b1, 64, None) and \
           k.GetTimeFormatEx(None, 2, ctypes.byref(st), None, b2, 64):
            return "%s %s" % (b1.value, b2.value)
    except Exception:
        pass
    return d.strftime("%m/%d/%Y %I:%M %p")


def _hint(e):
    """Macht aus kryptischen COM-Fehlern eine verständliche Meldung."""
    s = str(e)
    if "win32timezone" in s:
        return ("Modul win32timezone fehlt in der exe - neu bauen mit --hidden-import win32timezone "
                "(installiert reicht nicht, PyInstaller muss es einpacken). (%s)" % s)
    if "pywin32 fehlt" in s:
        return s + " - beim Bauen: --hidden-import win32com.client --hidden-import pythoncom --hidden-import pywintypes --hidden-import win32timezone"
    if "-2147221005" in s or "Invalid class string" in s or "Klasse nicht registriert" in s:
        return "Outlook (Classic) nicht per COM gefunden - ist das klassische Outlook installiert und der Schalter 'Neues Outlook' aus? (%s)" % s
    if "-2147221021" in s or "-2147221164" in s:
        return "Vorgang nicht verfügbar - Outlook und Dashboard müssen mit denselben Rechten laufen (beide normal, nicht 'Als Administrator'). (%s)" % s
    if "-2147024156" in s or "-2146959355" in s or "-2147023174" in s:
        return "Outlook startet nicht per COM - bitte Outlook einmal selbst öffnen (Profilauswahl/Dialog bestätigen). (%s)" % s
    return s


_OL = threading.Lock()  # Outlook-COM nie parallel ansprechen (Mail-Abfrage und Kalender kommen aus verschiedenen Threads)

# Outlook-Kategoriefarben (OlCategoryColor 1..25) -> so sehen die Termine aus wie in Outlook
OL_COLORS = {1: "#e7a1a2", 2: "#f9ba89", 3: "#f7dd8f", 4: "#fcfa90", 5: "#78d168", 6: "#9fdcc9", 7: "#c6d2b0",
             8: "#9db7e8", 9: "#b5a1e2", 10: "#daaec2", 11: "#dad9dc", 12: "#6b7994", 13: "#bfbfbf",
             14: "#6f6f6f", 15: "#4f4f4f", 16: "#c11a25", 17: "#e2620d", 18: "#c79930", 19: "#b9b300",
             20: "#368f2b", 21: "#329b7a", 22: "#778b45", 23: "#2858a5", 24: "#5c3fa3", 25: "#93446b"}


def _ol_ns():
    """MAPI-Namespace des (laufenden) Outlook Classic."""
    if _PYWIN_ERR:
        raise RuntimeError("pywin32 fehlt (%s)" % _PYWIN_ERR)
    pythoncom.CoInitialize()  # jeder pywebview-Aufruf kommt aus einem eigenen Thread
    try:
        app = win32com.client.GetActiveObject("Outlook.Application")
    except Exception:
        app = win32com.client.Dispatch("Outlook.Application")
        _log("Outlook per COM gestartet")
    return app.GetNamespace("MAPI")


def _ol_stores(ns):
    out = []
    for i in range(1, ns.Stores.Count + 1):
        try:
            out.append(ns.Stores.Item(i))
        except Exception as ex:
            _log("Store %d nicht lesbar: %s" % (i, ex))
    return out


def _ol_folder(ns, store, kind):
    """Standardordner (6 = Posteingang, 9 = Kalender) des gewählten Postfachs; '' oder unbekannt -> Outlook-Standard.
    Gibt (Postfachname, Ordner) zurück."""
    if store:
        for st in _ol_stores(ns):
            try:
                if str(st.DisplayName) == store:
                    return str(st.DisplayName), st.GetDefaultFolder(kind)
            except Exception as ex:
                _log("Postfach '%s': Ordner %d fehlt (%s)" % (store, kind, ex))
        _log("Postfach '%s' nicht gefunden - nehme Outlook-Standard" % store)
    f = ns.GetDefaultFolder(kind)
    try:
        name = str(f.Store.DisplayName)
    except Exception:
        name = ""
    return name, f


def _g(o, attr, default=""):
    """COM-Eigenschaft lesen, ohne dass ein fehlendes Feld (z. B. Lesebestätigung ohne Absender) alles abbricht."""
    try:
        v = getattr(o, attr)
        return default if v is None else v
    except Exception:
        return default


def _ol_run(fn, *a):
    """Führt einen Outlook-Zugriff gesperrt und mit verständlicher Fehlermeldung aus."""
    if not _OL.acquire(timeout=80):
        return {"ok": False, "error": "Outlook ist gerade beschäftigt - gleich nochmal versuchen"}
    try:
        return fn(*a)
    except Exception as e:
        _log("FEHLER %s: %s" % (fn.__name__, e))
        return {"ok": False, "error": _hint(e)}
    finally:
        _OL.release()


def _mail_read(store, n, sync):
    ns = _ol_ns()
    if sync:
        try:
            so = ns.SyncObjects
            for i in range(1, so.Count + 1):
                so.Item(i).Start()
            time.sleep(4)
        except Exception as ex:
            _log("Senden/Empfangen Fehler: %s" % ex)
    name, ib = _ol_folder(ns, store, 6)
    sid = str(ib.StoreID)
    items = ib.Items
    items.Sort("[ReceivedTime]", True)
    mails, errs, k = [], [], 0
    m = items.GetFirst()
    while m is not None and len(mails) < n and k < 200:
        k += 1
        try:
            t = _g(m, "ReceivedTime", None) or m.CreationTime
            mails.append({"id": str(m.EntryID), "sid": sid, "from": str(_g(m, "SenderName")),
                          "subject": str(_g(m, "Subject")) or "(ohne Betreff)",
                          "time": _iso(t), "unread": bool(_g(m, "UnRead", False)),
                          "mtg": str(_g(m, "MessageClass") or "").lower().startswith("ipm.schedule.meeting")})
        except Exception as ex:
            errs.append(ex)
        m = items.GetNext()
    if errs:
        _log("%d Mails nicht lesbar, erster Fehler: %s" % (len(errs), errs[0]))
        if not mails:  # jede Mail scheitert -> Ursache anzeigen statt "keine Mails"
            raise errs[0]
    return {"ok": True, "store": name, "unread": int(_g(ib, "UnReadItemCount", 0)), "mails": mails}


def _cal_events(ns, store, wa, wb):
    """Termine zwischen wa und wb aus dem gewählten Kalender ('' = Standard, '*' = alle)."""
    a_iso, b_iso = _iso(wa), _iso(wb)
    flt = "[End] > '%s' AND [Start] < '%s'" % (_ol_dt(wa), _ol_dt(wb))
    cats = {}
    try:
        for i in range(1, ns.Categories.Count + 1):
            c = ns.Categories.Item(i)
            cats[str(c.Name).strip().lower()] = OL_COLORS.get(int(c.Color), "")
    except Exception as ex:
        _log("Kategorien nicht lesbar: %s" % ex)
    if store == "*":
        folders = []
        for st in _ol_stores(ns):
            try:
                folders.append((str(st.DisplayName), st.GetDefaultFolder(9)))
            except Exception:
                pass
    else:
        folders = [_ol_folder(ns, store, 9)]
    events, seen, names = [], set(), []
    for name, cf in folders:
        names.append(name)
        sid = str(cf.StoreID)
        it = cf.Items
        it.Sort("[Start]")
        it.IncludeRecurrences = True  # Serientermine einzeln liefern (erst sortieren, dann setzen)
        res = it.Restrict(flt)
        e, t0 = res.GetFirst(), time.time()
        while e is not None and len(events) < 250 and time.time() - t0 < 12:
            try:
                s, en = _iso(e.Start), _iso(e.End)
                if s >= b_iso:
                    break
                if en > a_iso or s >= a_iso:
                    subj = str(_g(e, "Subject"))
                    key = (subj, s, en)
                    if key not in seen:
                        seen.add(key)
                        cl = [c.strip().lower() for c in str(_g(e, "Categories")).replace(";", ",").split(",") if c.strip()]
                        rem = int(_g(e, "ReminderMinutesBeforeStart", 15)) if _g(e, "ReminderSet", False) else None
                        events.append({"id": str(e.EntryID), "sid": sid, "rec": bool(_g(e, "IsRecurring", False)),
                                       "subject": subj, "location": str(_g(e, "Location")), "start": s, "end": en,
                                       "allday": bool(_g(e, "AllDayEvent", False)), "busy": int(_g(e, "BusyStatus", 2)),
                                       "color": next((cats[c] for c in cl if cats.get(c)), ""), "cal": name, "rem": rem})
            except Exception as ex:
                _log("Termin übersprungen: %s" % ex)
                if not events and "win32timezone" in str(ex):
                    raise
            e = res.GetNext()
    events.sort(key=lambda x: (x["start"], x["subject"]))
    return names, events, flt


def _cal_read(store, monday):
    ns = _ol_ns()
    if monday:
        wa = datetime.strptime(monday, "%Y-%m-%d")
    else:
        t = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        wa = t - timedelta(days=t.weekday())
    names, events, flt = _cal_events(ns, store, wa, wa + timedelta(days=7))
    _log("Kalender %s: %d Termine (%s)" % (", ".join(names), len(events), flt))
    return {"ok": True, "cal": ", ".join(names), "events": events}


def _cal_upcoming(store):
    """Termine der nächsten 26 Stunden (für die Erinnerungen) - unabhängig von der angezeigten Woche."""
    ns = _ol_ns()
    now = datetime.now().replace(second=0, microsecond=0)
    names, events, flt = _cal_events(ns, store, now - timedelta(minutes=30), now + timedelta(hours=26))
    return {"ok": True, "events": [e for e in events if not e["allday"]]}


def _ol_item(ns, eid, sid):
    """Element per EntryID holen - erst mit StoreID, sonst ohne (z. B. wenn die StoreID nicht mehr passt)."""
    if sid:
        try:
            return ns.GetItemFromID(eid, sid)
        except Exception as ex:
            _log("GetItemFromID mit StoreID fehlgeschlagen, versuche ohne: %s" % ex)
    return ns.GetItemFromID(eid)


def _mark_read(it):
    """Mail in Outlook auf gelesen setzen und prüfen, ob es wirklich übernommen wurde."""
    if not _g(it, "UnRead", False):
        return True
    it.UnRead = False
    try:
        it.Save()
    except Exception as ex:  # UnRead greift meist auch ohne Save - nur protokollieren
        _log("Gelesen-Status speichern: %s" % ex)
    ok = not _g(it, "UnRead", True)
    _log("Als gelesen markiert: '%s' -> %s" % (str(_g(it, "Subject"))[:60], "ok" if ok else "NICHT übernommen"))
    return ok


def _ol_open(eid, sid, start):
    ns = _ol_ns()
    it = _ol_item(ns, eid, sid)
    if not start and int(_g(it, "Class", 0)) != 26:  # Mail (kein Termin) -> in Outlook auch als gelesen markieren
        try:
            _mark_read(it)
        except Exception as ex:
            _log("Beim Öffnen nicht als gelesen markiert: %s" % ex)
    if start:  # Serientermin -> genau dieses Vorkommen öffnen, nicht die Serie
        try:
            if _g(it, "IsRecurring", False):
                it = it.GetRecurrencePattern().GetOccurrence(datetime.strptime(start, "%Y-%m-%dT%H:%M:%S"))
        except Exception as ex:
            _log("Vorkommen nicht gefunden, öffne Serie: %s" % ex)
    if os.name == "nt":
        try:  # Outlook (anderer Prozess) darf sein Fenster nach vorn holen
            ctypes.windll.user32.AllowSetForegroundWindow(-1)  # ASFW_ANY
        except Exception:
            pass
    it.Display()
    insp = None
    try:
        insp = it.GetInspector
        insp.Activate()
    except Exception:
        pass
    if not start and int(_g(it, "Class", 0)) != 26:  # nach dem Öffnen nochmal - Outlook setzt den Status beim Anzeigen manchmal zurück
        try:
            _mark_read(it)
        except Exception as ex:
            _log("Nach dem Öffnen nicht als gelesen markiert: %s" % ex)
    _ol_front(insp, str(_g(it, "Subject")))
    return {"ok": True}


def _ol_front(insp, subject=""):
    """Holt das geöffnete Outlook-Fenster wirklich ganz nach vorn. Windows verhindert sonst, dass ein anderes
    Programm (Outlook) sich vor das aktive Fenster schiebt -> es ging bisher im Hintergrund auf."""
    if os.name != "nt":
        return
    from ctypes import wintypes as W
    u, k = ctypes.windll.user32, ctypes.windll.kernel32
    u.FindWindowW.restype = u.GetForegroundWindow.restype = W.HWND
    u.FindWindowW.argtypes = [W.LPCWSTR, W.LPCWSTR]
    u.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.c_void_p]
    u.SetWindowPos.argtypes = [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT]
    cap = ""
    try:
        cap = str(insp.Caption) if insp is not None else ""
    except Exception:
        pass
    h = None
    for _ in range(40):  # Fenster ist nach Display() nicht sofort da
        if cap:
            h = u.FindWindowW("rctrl_renwnd32", cap) or u.FindWindowW(None, cap)
        if not h and subject:
            found = []
            CB = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)

            def cb(hw, _l):
                if u.IsWindowVisible(hw):
                    b = ctypes.create_unicode_buffer(512)
                    u.GetWindowTextW(hw, b, 512)
                    c = ctypes.create_unicode_buffer(64)
                    u.GetClassNameW(hw, c, 64)
                    if c.value == "rctrl_renwnd32" and b.value.startswith(subject[:60]):
                        found.append(hw)
                        return False
                return True
            u.EnumWindows(CB(cb), 0)
            h = found[0] if found else None
        if h:
            break
        time.sleep(0.05)
    if not h:
        _log("Outlook-Fenster nicht gefunden (%s)" % (cap or subject))
        return
    try:
        if u.IsIconic(h):
            u.ShowWindow(h, 9)  # SW_RESTORE
        fg = u.GetForegroundWindow()
        me, tf, th = k.GetCurrentThreadId(), u.GetWindowThreadProcessId(fg, None), u.GetWindowThreadProcessId(h, None)
        u.keybd_event(0x12, 0, 0, 0)  # kurz Alt "drücken" -> hebt die Vordergrund-Sperre von Windows auf
        u.keybd_event(0x12, 0, 2, 0)
        for t in {tf, th} - {me, 0}:
            u.AttachThreadInput(me, t, True)
        u.SetWindowPos(h, W.HWND(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040)  # kurz "immer oben" ...
        u.SetWindowPos(h, W.HWND(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040)  # ... und wieder normal
        u.BringWindowToTop(h)
        u.SetForegroundWindow(h)
        u.SetFocus(h)
        for t in {tf, th} - {me, 0}:
            u.AttachThreadInput(me, t, False)
    except Exception as ex:
        _log("Fenster nach vorn: %s" % ex)


def _ol_read(eid, sid):
    """Mail als gelesen markieren (Knopf im Mail-Popup)."""
    it = _ol_item(_ol_ns(), eid, sid)
    if _mark_read(it):
        return {"ok": True}
    return {"ok": False, "error": "Outlook hat den Gelesen-Status nicht übernommen (siehe outlook.log)"}


def _ol_body(eid, sid, mark):
    """Kopf und Inhalt einer Mail für die Anzeige im Aufgaben-Fenster; mark=True -> zugleich als gelesen markieren."""
    it = _ol_item(_ol_ns(), eid, sid)
    t = _g(it, "ReceivedTime", None) or _g(it, "CreationTime", None)
    import re
    html = str(_g(it, "HTMLBody") or "")[:3000000]
    text = "" if html else str(_g(it, "Body") or "")
    att, budget = [], [20 * 1024 * 1024]  # max. ~20 MB Bilder pro Mail an die Anzeige schicken
    try:
        low = html.lower()
        for i in range(1, it.Attachments.Count + 1):
            a = it.Attachments.Item(i)
            name = str(_g(a, "FileName") or _g(a, "DisplayName") or "Anhang %d" % i)
            size = int(_g(a, "Size", 0) or 0)
            cid = mime = ""
            try:
                pa = a.PropertyAccessor
                cid = str(pa.GetProperty("http://schemas.microsoft.com/mapi/proptag/0x3712001F") or "").strip().strip("<>")
                mime = str(pa.GetProperty("http://schemas.microsoft.com/mapi/proptag/0x370E001F") or "")
            except Exception:
                pass
            inline = bool(cid) and ("cid:" + cid.lower()) in low
            if inline:  # eingebettetes Bild (z. B. Foto im Text) -> direkt in die Mail einsetzen, sonst bleibt es leer
                uri = _att_data(a, name, mime, size, budget)
                if uri:
                    html = re.sub(re.escape("cid:" + cid), lambda _m: uri, html, flags=re.I)
                continue
            e = {"i": i, "name": name, "size": size}
            if _img_mime(name, mime):  # angehängtes Foto -> Vorschaubild
                e["img"] = _att_data(a, name, mime, size, budget, 8 * 1024 * 1024)
            att.append(e)
    except Exception as ex:
        _log("Anhänge nicht lesbar: %s" % ex)
    ok = True
    if mark:
        try:
            ok = _mark_read(it)
        except Exception as ex:
            ok = False
            _log("Anzeige im Dashboard: nicht als gelesen markiert: %s" % ex)
    return {"ok": True, "read": ok, "from": str(_g(it, "SenderName")), "addr": str(_g(it, "SenderEmailAddress")),
            "to": str(_g(it, "To")), "cc": str(_g(it, "CC")), "subject": str(_g(it, "Subject")) or "(ohne Betreff)",
            "time": _iso(t) if t else "", "html": html, "text": text[:500000], "att": att,
            "meet": _ol_meet_info(it)}


IMG_EXT = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".bmp": "image/bmp",
           ".webp": "image/webp", ".svg": "image/svg+xml"}


def _img_mime(name, mime=""):
    if mime.lower().startswith("image/"):
        return mime.lower()
    return IMG_EXT.get(os.path.splitext(name.lower())[1], "")


def _att_data(a, name, mime, size, budget, limit=12 * 1024 * 1024):
    """Bild-Anhang als data:-URI (für die Anzeige im Aufgaben-Fenster); zu groß/kein Bild -> ''."""
    import base64
    import shutil
    import tempfile
    mt = _img_mime(name, mime) or "image/png"
    if size > limit or size > budget[0]:
        return ""
    d = tempfile.mkdtemp(prefix="bild_", dir=_att_dir())
    try:
        p = os.path.join(d, "x")
        a.SaveAsFile(p)
        with open(p, "rb") as f:
            raw = f.read()
        budget[0] -= len(raw)
        return "data:%s;base64,%s" % (mt, base64.b64encode(raw).decode("ascii"))
    except Exception as ex:
        _log("Bild '%s' nicht lesbar: %s" % (name, ex))
        return ""
    finally:
        shutil.rmtree(d, ignore_errors=True)


MEET_KIND = {"ipm.schedule.meeting.request": "req", "ipm.schedule.meeting.canceled": "cancel",
             "ipm.schedule.meeting.resp.pos": "acc", "ipm.schedule.meeting.resp.tent": "tent",
             "ipm.schedule.meeting.resp.neg": "dec", "ipm.schedule.meeting.notification.forward": "fwd"}


def _ol_meet_info(it):
    """Ist die Mail eine Besprechungsanfrage/-antwort/-absage? -> Art, Zeit, Ort, eigener Antwortstatus."""
    mc = str(_g(it, "MessageClass") or "").lower()
    if not mc.startswith("ipm.schedule.meeting"):
        return None
    kind = next((v for k, v in MEET_KIND.items() if mc.startswith(k)), "req")
    out = {"kind": kind}
    try:
        ap = it.GetAssociatedAppointment(False)
        if ap is not None:
            out.update({"start": _iso(ap.Start), "end": _iso(ap.End), "allday": bool(_g(ap, "AllDayEvent", False)),
                        "location": str(_g(ap, "Location")), "organizer": str(_g(ap, "Organizer")),
                        "status": int(_g(ap, "ResponseStatus", 0) or 0), "rec": bool(_g(ap, "IsRecurring", False))})
    except Exception as ex:
        _log("Termin zur Einladung nicht lesbar: %s" % ex)
    return out


def _ol_meet(eid, sid, resp):
    """Auf eine Besprechungsanfrage antworten (accept/tentative/decline) bzw. abgesagten Termin entfernen (remove)."""
    it = _ol_item(_ol_ns(), eid, sid)
    ap = it.GetAssociatedAppointment(True)
    if ap is None:
        return {"ok": False, "error": "Kein Termin zu dieser Einladung gefunden"}
    if resp == "remove":
        ap.Delete()
    else:
        code = {"accept": 3, "tentative": 2, "decline": 4}[resp]  # olMeetingAccepted / Tentative / Declined
        r = ap.Respond(code, True)
        if r is not None and _g(ap, "ResponseRequested", True):
            r.Send()
    try:
        _mark_read(it)
    except Exception:
        pass
    _log("Einladung '%s' -> %s" % (str(_g(ap, "Subject", ""))[:60], resp))
    return {"ok": True}


def _ol_att(eid, sid, idx):
    """Anhang in einen Temp-Ordner speichern und mit dem Standardprogramm öffnen."""
    import tempfile
    it = _ol_item(_ol_ns(), eid, sid)
    a = it.Attachments.Item(int(idx))
    name = str(_g(a, "FileName") or "") or "Anhang"
    name = "".join("_" if c in '<>:"/\\|?*' or ord(c) < 32 else c for c in name).strip(" .") or "Anhang"
    d = tempfile.mkdtemp(prefix="anhang_", dir=_att_dir())
    p = os.path.join(d, name)
    a.SaveAsFile(p)
    os.startfile(p)
    return {"ok": True}


def _att_dir():
    import tempfile
    d = os.path.join(tempfile.gettempdir(), "AdminDashboard-Anhaenge")
    os.makedirs(d, exist_ok=True)
    return d


def _ol_inbox():
    """Outlook mit dem Posteingang nach vorn holen."""
    ns = _ol_ns()
    f = ns.GetDefaultFolder(6)
    try:
        ex = ns.Application.ActiveExplorer()
    except Exception:
        ex = None
    if ex is not None:
        ex.CurrentFolder = f
        ex.Activate()
    else:
        f.Display()
    return {"ok": True}


def _ol_list():
    ns = _ol_ns()
    try:
        dflt = str(ns.GetDefaultFolder(6).Store.DisplayName)
    except Exception:
        dflt = ""
    out = []
    for st in _ol_stores(ns):
        try:
            name = str(st.DisplayName)
        except Exception:
            continue
        has = {}
        for k, kind in (("inbox", 6), ("cal", 9)):
            try:
                st.GetDefaultFolder(kind)
                has[k] = True
            except Exception:
                has[k] = False
        out.append({"name": name, "default": name == dflt, **has})
    return {"ok": True, "stores": out}



RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
RUN_NAME = "AdminDashboardReact"  # eigener Autostart-Eintrag - der der alten App ("AdminDashboard") bleibt unberührt


def _autostart_cmd():
    """Befehl für den Autostart: die exe selbst, beim Start als Skript pythonw (ohne Konsolenfenster)."""
    if getattr(sys, "frozen", False):
        return '"%s"' % sys.executable
    pw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    return '"%s" "%s"' % (pw if os.path.exists(pw) else sys.executable, os.path.abspath(__file__))


# Sticky Note: eigenes, kleines, rahmenloses Fenster, immer im Vordergrund. Inhalt/Änderungen laufen über das Dashboard.
NOTE_HTML = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
:root{--c:#8b7bff;--fg:#fff}
*{box-sizing:border-box;margin:0}html,body{height:100%;overflow:hidden}
body{font:12.5px/1.4 "Segoe UI",Poppins,sans-serif;color:var(--fg);background:linear-gradient(150deg,color-mix(in srgb,var(--c) 82%,#fff),var(--c));
display:flex;flex-direction:column;border:1px solid rgba(0,0,0,.28);user-select:none;-webkit-font-smoothing:antialiased}
header{display:flex;align-items:center;gap:1px;padding:3px 3px 0 8px;flex:none}
.dr{flex:1;min-width:0;height:24px;display:flex;align-items:center;gap:6px;cursor:move;font-size:10.5px;opacity:.8;white-space:nowrap;overflow:hidden}
header button{background:none;border:0;color:var(--fg);opacity:.7;font-size:14px;width:24px;height:24px;border-radius:6px;cursor:pointer;flex:none}
header button:hover{opacity:1;background:rgba(0,0,0,.14)}
main{flex:1;min-height:0;overflow:auto;padding:2px 11px 12px;display:flex;flex-direction:column;gap:4px;scrollbar-width:thin}
h1{font-size:15px;font-weight:600;line-height:1.25;word-break:break-word}
p{white-space:pre-wrap;opacity:.88;word-break:break-word}
label{display:flex;gap:6px;align-items:flex-start;cursor:pointer}label input{accent-color:var(--fg);margin-top:3px;flex:none}
/* gleiche Häkchen-Kästchen wie im Dashboard */
input[type=checkbox]{-webkit-appearance:none;appearance:none;width:15px;height:15px;margin:2px 0 0;border-radius:5px;cursor:pointer;display:grid;place-items:center;
border:1.5px solid color-mix(in srgb,var(--fg) 60%,transparent);background:color-mix(in srgb,var(--fg) 13%,transparent);transition:background .18s,border-color .18s,transform .12s}
input[type=checkbox]::after{content:"";width:4px;height:8px;margin-top:-2px;border:solid var(--c);border-width:0 2px 2px 0;transform:rotate(45deg) scale(0);transition:transform .2s cubic-bezier(.3,1.6,.5,1)}
input[type=checkbox]:hover{background:color-mix(in srgb,var(--fg) 26%,transparent);border-color:var(--fg)}
input[type=checkbox]:checked{background:var(--fg);border-color:var(--fg);animation:ckPop .25s ease}
input[type=checkbox]:checked::after{transform:rotate(45deg) scale(1)}
@keyframes ckPop{50%{transform:scale(1.18)}}
.fin input[type=checkbox]{border-radius:50%}
label.on span{text-decoration:line-through;opacity:.55}
/* Erscheinen der Sticky Note: Inhalt schwingt von links herein */
header,main{animation:ntIn .55s cubic-bezier(.2,1.3,.4,1) both}main{animation-delay:.06s}
@keyframes ntIn{from{opacity:0;transform:translateX(-14px) rotate(-3deg) scale(.92)}}
body.fly header,body.fly main,body.fly .rz{opacity:0;animation:none}
.fin{margin-top:auto;padding-top:8px;opacity:.85;font-size:11px}
/* Bearbeiten direkt in der Notiz */
#ef{display:flex;flex-direction:column;gap:6px;user-select:text}
#ef label{display:block;cursor:default;font-size:10.5px;opacity:.9}
#ef input,#ef textarea,#ef select{display:block;width:100%;margin-top:2px;font:inherit;font-size:12px;color:var(--fg);background:rgba(255,255,255,.2);
border:1px solid rgba(0,0,0,.2);border-radius:7px;padding:4px 7px;user-select:text;resize:vertical}
#ef input[name=title]{font-size:14px;font-weight:600}
#ef select option{color:#111;background:#fff}
#ef input:focus,#ef textarea:focus,#ef select:focus{outline:2px solid color-mix(in srgb,var(--fg) 55%,transparent);outline-offset:0}
.rr{display:flex;gap:4px;align-items:center;margin-top:3px}.rr input{margin-top:0!important}
.ebt{background:rgba(0,0,0,.14);border:0;color:var(--fg);font:inherit;font-size:11.5px;font-weight:600;border-radius:999px;padding:4px 11px;cursor:pointer}
.ebt:hover{background:rgba(0,0,0,.26)}.ebt.sm{padding:2px 8px}.eb{display:flex;gap:6px;justify-content:flex-end;margin-top:2px}
body.edm #ed{opacity:1;background:rgba(0,0,0,.14)}
.rz{position:fixed;right:1px;bottom:1px;width:16px;height:16px;cursor:nwse-resize;opacity:.55;touch-action:none;
background:linear-gradient(135deg,transparent 48%,var(--fg) 48% 56%,transparent 56% 70%,var(--fg) 70% 78%,transparent 78%)}.rz:hover{opacity:1}
</style></head><body><header><div class="dr" id="dr" title="Ziehen = verschieben"><span id="pr"></span></div>
<button id="ed" title="Bearbeiten">✎</button><button id="bk" title="Zurück ins Dashboard">↩</button></header><main id="m"></main><i class="rz" id="rz" title="Größe ziehen"></i>
<script>
const ID=__ID__,$=s=>document.getElementById(s),api=()=>window.pywebview&&window.pywebview.api,
esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let T=null,ED=null;
/* Flug vom Dashboard hierher: Inhalt erst zeigen, wenn das Fenster angekommen ist */
if(__FLY__)document.body.classList.add('fly');window.__ntArrive=()=>document.body.classList.remove('fly');
/* app.py fragt nach dem Einblenden: sobald Farbe/Daten da sind und zwei Bilder gezeichnet wurden -> melden */
let PQ=0;window.__ntPaintReq=()=>{if(PQ||!T)return;PQ=1;requestAnimationFrame(()=>requestAnimationFrame(()=>{PQ=0;try{api().note_painted(ID)}catch(e){}}))};
window.__ntSet=t=>{if(!t)return;T=t;const r=document.documentElement.style,it=t.items||[];r.setProperty('--c',t.c);r.setProperty('--fg',t.fg);
document.documentElement.style.colorScheme=String(t.fg).toLowerCase()=='#fff'?'dark':'light';if(ED)return;
$('pr').textContent=(t.pri||'')+(it.length?' · '+it.filter(i=>i.d).length+'/'+it.length:'');document.title='Notiz - '+t.title;
$('m').innerHTML=`<h1>${esc(t.title)}</h1>${t.text?`<p>${esc(t.text)}</p>`:''}${it.map((i,k)=>`<label class="${i.d?'on':''}"><input type="checkbox" data-i="${k}"${i.d?' checked':''}><span>${esc(i.t)}</span></label>`).join('')}<label class="fin"><input type="checkbox" data-done="1"> erledigt</label>`};
addEventListener('pywebviewready',async()=>{try{__ntSet(await api().note_ready(ID))}catch(e){}});
document.addEventListener('change',e=>{const d=e.target.dataset;if(d.done)api().note_ev(ID,'done',0);else if(d.i!=null)api().note_ev(ID,'it',+d.i)});
$('bk').onclick=()=>api().note_ev(ID,'close',0);
/* ✎ = direkt hier in der Notiz bearbeiten (Fenster wird dafür kurz größer, danach wieder wie vorher) */
const RMO=['automatisch','selbst wählen','keine'],rrow=v=>`<div class="rr"><input type="datetime-local" data-r value="${esc(v||'')}"><button type="button" class="ebt sm" data-rx title="Entfernen">×</button></div>`;
function edOpen(){if(ED||!T)return;ED={w:outerWidth,h:outerHeight};document.body.classList.add('edm');
const rm=T.rm||'automatisch',rs=(T.rems||[]).length?T.rems:[''];
$('m').innerHTML=`<form id="ef" autocomplete="off"><input name="title" value="${esc(T.title)}" placeholder="Titel" required>
<label>Notiz<textarea name="text" rows="2">${esc(T.text||'')}</textarea></label>
<label>Checkliste (ein Punkt pro Zeile)<textarea name="items" rows="3">${esc((T.items||[]).map(i=>i.t).join('\n'))}</textarea></label>
<label>Fällig am<input type="datetime-local" name="due" value="${esc(T.due||'')}"></label>
<label>Erinnerungen<select name="rm">${RMO.map(o=>`<option${o==rm?' selected':''}>${o}</option>`).join('')}</select></label>
<div id="rl"><div id="rls">${rs.map(rrow).join('')}</div><button type="button" class="ebt sm" id="ra" style="margin-top:4px">+ Erinnerung</button></div>
<div class="eb"><button type="button" class="ebt" id="ec">Abbrechen</button><button class="ebt">Speichern</button></div></form>`;
const f=$('ef'),q=n=>f.querySelector('[name='+n+']'),sr=q('rm'),up=()=>{$('rl').style.display=sr.value=='selbst wählen'?'':'none'};sr.onchange=up;up();
$('ra').onclick=()=>$('rls').insertAdjacentHTML('beforeend',rrow(''));
$('rls').onclick=e=>{const x=e.target.closest('[data-rx]');if(x)x.parentNode.remove()};
$('ec').onclick=edClose;
f.onsubmit=e=>{e.preventDefault();const v={title:q('title').value.trim(),text:q('text').value,items:q('items').value.split('\n'),due:q('due').value,rm:sr.value,
rems:[...f.querySelectorAll('[data-r]')].map(i=>i.value).filter(Boolean)};if(!v.title){q('title').focus();return}
try{api().note_ev(ID,'save',JSON.stringify(v))}catch(x){}edClose()};
try{api().note_resize(ID,Math.max(ED.w,300),Math.max(ED.h,430))}catch(x){}setTimeout(()=>{q('title').focus();q('title').select()},60)}
function edClose(){if(!ED)return;const s=ED;ED=null;document.body.classList.remove('edm');try{api().note_resize(ID,s.w,s.h)}catch(x){}__ntSet(T)}
$('ed').onclick=()=>ED?edClose():edOpen();
addEventListener('keydown',e=>{if(e.key=='Escape'&&ED)edClose()});
/* Verschieben: eigenes Ziehen mit Pointer-Capture (pywebview verliert die Maus bei schnellen Bewegungen) */
const dr=$('dr');dr.onpointerdown=e=>{if(e.button)return;e.preventDefault();dr.setPointerCapture(e.pointerId);
const sx=e.screenX,sy=e.screenY,k=devicePixelRatio||1;let pend=0,last=null;try{api().note_drag(ID,0,0,1,document.title)}catch(x){}
dr.onpointermove=m=>{last=[Math.round((m.screenX-sx)*k),Math.round((m.screenY-sy)*k)];if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().note_drag(ID,last[0],last[1],0,'')}catch(x){}pend=0})}};
dr.onpointerup=dr.onpointercancel=()=>{dr.onpointermove=dr.onpointerup=dr.onpointercancel=null;try{api().note_drag(ID,last?last[0]:0,last?last[1]:0,2,'')}catch(x){}}};
const rz=$('rz');rz.onpointerdown=e=>{e.preventDefault();rz.setPointerCapture(e.pointerId);const x0=e.screenX,y0=e.screenY,w0=outerWidth,h0=outerHeight;let pend=0,last;
rz.onpointermove=m=>{last=[Math.max(170,Math.round(w0+m.screenX-x0)),Math.max(110,Math.round(h0+m.screenY-y0))];if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().note_resize(ID,last[0],last[1])}catch(x){}pend=0})}};
rz.onpointerup=rz.onpointercancel=()=>{rz.onpointermove=rz.onpointerup=rz.onpointercancel=null}};
</script></body></html>"""


# Salesforce-Leiste: rahmenloses Fenster wie die Sticky Notes, immer im Vordergrund, frei verschiebbar,
# Position sperrbar. Die Buttons werden im Dashboard angelegt/bearbeitet und hierher geschickt.
SF_TITLE = "Salesforce-Leiste"
SF_HTML = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Salesforce-Leiste</title><style>
/* gleicher Glas-Look wie die Popups, Farben wie die Outlook-/Kalender-Kachel */
:root{--ac:#ffb547;--a2:#ff8a3d;--a3:#ff7ac8;--rad:999px}
*{box-sizing:border-box;margin:0}html,body{height:100%;overflow:hidden}html{background:color-mix(in srgb,#ffb547 40%,#101226)}body{background:transparent;isolation:isolate}
body{font:12px/1.2 "Segoe UI",Poppins,sans-serif;color:#fff;user-select:none;-webkit-font-smoothing:antialiased}
.v{--rad:22px}
#bar{position:absolute;left:0;top:0;width:max-content}
/* flüssiger Untergrund: farbige Blasen, durch Turbulenz verzerrt */
.lq{position:fixed;inset:-30px;z-index:-2;filter:url(#lq) blur(12px) saturate(160%);pointer-events:none}
.lq i{position:absolute;border-radius:50%;opacity:.9;animation:fl 14s ease-in-out infinite alternate}
.lq i:nth-child(1){width:max(160px,42%);aspect-ratio:1;left:-6%;top:-70%;background:var(--ac)}
.lq i:nth-child(2){width:max(150px,38%);aspect-ratio:1;right:-4%;top:-40%;background:var(--a2);animation-duration:17s;animation-delay:-5s}
.lq i:nth-child(3){width:max(130px,30%);aspect-ratio:1;left:38%;top:10%;background:var(--a3);opacity:.55;animation-duration:20s;animation-delay:-9s}
.v .lq i:nth-child(1){width:200px;left:-60px;top:-40px}.v .lq i:nth-child(2){width:180px;right:-70px;top:35%}.v .lq i:nth-child(3){width:160px;left:-40px;top:auto;bottom:-60px}
@keyframes fl{to{transform:translate(30px,12px) scale(1.15)}}
/* Glasscheibe */
.gl{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;
background:linear-gradient(140deg,rgba(255,255,255,.26),rgba(255,255,255,.06) 45%,rgba(255,255,255,.12));
box-shadow:inset 0 1px 0 rgba(255,255,255,.65),inset 0 -1px 0 rgba(255,255,255,.15),inset 0 0 0 1px rgba(255,255,255,.25)}
/* weicher Lichtschimmer, der langsam übers Glas treibt (statt hartem Wisch-Streifen) */
.gl::before{content:"";position:absolute;inset:0;background:linear-gradient(115deg,transparent 25%,rgba(255,255,255,.08) 40%,rgba(255,255,255,.15) 50%,rgba(255,255,255,.08) 60%,transparent 75%);
background-size:300% 300%;animation:gw 16s ease-in-out infinite alternate}
@keyframes gw{from{background-position:100% 0}to{background-position:0 100%}}
.gl::after{content:"";position:absolute;inset:0;background:radial-gradient(130% 60% at 50% 0%,rgba(255,255,255,.16),rgba(255,255,255,.05) 55%,transparent 80%);animation:br 8s ease-in-out infinite}
@keyframes br{50%{opacity:.5}}
@media(prefers-reduced-motion:reduce){.gl::before,.gl::after{animation:none}}
#in{display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding:6px 8px 6px 6px}
.v #in{flex-direction:column;align-items:stretch;padding:8px 7px}
#gr{display:flex;align-items:center;gap:6px;padding-right:4px;cursor:move;font-weight:600;font-size:11px;letter-spacing:.4px;text-transform:uppercase;white-space:nowrap;text-shadow:0 1px 6px rgba(0,0,0,.35)}
.v #gr{justify-content:center;padding:0 0 2px}.lk #gr{cursor:default}
#gr .ic{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;font-size:15px;
background:linear-gradient(150deg,rgba(255,255,255,.45),rgba(255,255,255,.1));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 4px 12px -5px rgba(0,0,0,.5)}
#bs{display:contents}#xw{display:flex;align-items:center;gap:5px}.v #xw{flex-direction:column}#ex{display:none}.xo #ex{display:contents}#fo{cursor:default}.pin #fo{opacity:.6}.dgw,.dgw *{cursor:grabbing!important}
button{font:inherit;font-size:12px;font-weight:600;color:#fff;cursor:pointer;height:28px;padding:0 13px;border-radius:999px;white-space:nowrap;flex:none;
border:1px solid rgba(255,255,255,.35);background:linear-gradient(rgba(255,255,255,.28),rgba(255,255,255,.08));
box-shadow:inset 0 1px 0 rgba(255,255,255,.5);text-shadow:0 1px 4px rgba(0,0,0,.3);transition:transform .15s,background .15s}
button:hover{transform:translateY(-1px);background:linear-gradient(rgba(255,255,255,.42),rgba(255,255,255,.14))}
button:active{transform:translateY(0)}
button.c.err{border-color:#ff5d7a;background:linear-gradient(rgba(255,93,122,.55),rgba(255,93,122,.25))}
button.c.empty{opacity:.65;font-style:italic;font-weight:500}
.ic2{width:28px;padding:0;font-size:13px;background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.22)}.v .ic2{align-self:center}
.sep{width:1px;height:18px;background:rgba(255,255,255,.35);flex:none;margin:0 2px}.v .sep{width:auto;height:1px;margin:2px 4px}
button.dg{position:relative;z-index:3;transition:none;cursor:grabbing;background:linear-gradient(rgba(255,255,255,.55),rgba(255,255,255,.22));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 8px 18px -6px rgba(0,0,0,.55)}
.dz{position:absolute;z-index:4;border-radius:4px;pointer-events:none;opacity:0;background:#fff;box-shadow:0 0 0 2px rgba(255,255,255,.3),0 0 12px #fff;transition:left .12s,top .12s,opacity .15s}
.dz.on{opacity:1;animation:dzp 1s ease-in-out infinite}@keyframes dzp{50%{box-shadow:0 0 0 4px rgba(255,255,255,.2),0 0 18px #fff}}
.hint{opacity:.85;font-size:11px;padding:0 4px;white-space:nowrap;text-shadow:0 1px 4px rgba(0,0,0,.3)}
</style></head><body>
<svg width="0" height="0" style="position:absolute"><filter id="lq"><feTurbulence type="fractalNoise" baseFrequency="0.011 0.018" numOctaves="2" seed="4"/>
<feDisplacementMap in="SourceGraphic" scale="45"/></filter></svg>
<div class="lq"><i></i><i></i><i></i></div><div class="gl"></div><div id="bar"><div id="in">
<div id="gr" title="Ziehen = verschieben"><span class="ic">☁</span><span>Salesforce</span></div>
<span id="bs"></span><button class="ic2" id="sn" title="Bildschirmausschnitt (Snipping Tool) · Rechtsklick = Snipping Tool öffnen">✂</button>
<button class="ic2" id="wb" title="Netz-Browser (läuft über das Netz aus den Dashboard-Einstellungen)"><svg viewBox="0 0 24 24" width="14" height="14" style="display:block;margin:auto;filter:drop-shadow(0 1px 3px rgba(0,0,0,.3))"><g fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></g></svg></button>
<span id="xw"><button class="ic2" id="fo" tabindex="-1"></button><span id="ex"><i class="sep"></i><button class="ic2" id="ad" title="Button hinzufügen (öffnet im Dashboard)">+</button>
<button class="ic2" id="ce" title="Waagerecht in die Bildschirmmitte">◎</button><button class="ic2" id="lk"></button><button class="ic2" id="vt" title="Waagerecht / senkrecht">⇅</button><button class="ic2" id="cl" title="Leiste schließen (über das Dashboard wieder öffnen)">×</button></span></span></div></div>
<script>
const $=s=>document.getElementById(s),api=()=>window.pywebview&&window.pywebview.api,
esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let D={btns:[],lock:0,vert:0,fold:0},lastFit='';
function render(){const B=document.body;B.classList.toggle('v',!!D.vert);B.classList.toggle('lk',!!D.lock);
foTx();
$('gr').title=D.lock?'Position gesperrt – 🔒 klicken zum Entsperren':'Ziehen = verschieben';
$('lk').textContent=D.lock?'🔒':'🔓';$('lk').title=D.lock?'Position entsperren':'Position sperren';
$('bs').innerHTML=D.btns.map(x=>`<button class="c${x.t?'':' empty'}" data-c="${esc(x.id)}" title="${esc(x.t||'noch kein Ziel – klicken zum Einrichten')} · Halten = verschieben · Rechtsklick = bearbeiten/löschen">${esc(x.n)}</button>`).join('')||'<span class="hint">Mit + Buttons anlegen</span>';
fit()}
function fit(){const b=$('bar');b.style.maxWidth=D.vert?'':(screen.availWidth-40)+'px';b.style.maxHeight=D.vert?(screen.availHeight-40)+'px':'';
requestAnimationFrame(()=>{const r=b.getBoundingClientRect(),w=Math.ceil(r.width),h=Math.ceil(r.height),k=w+'x'+h;if(k==lastFit)return;lastFit=k;
try{api().sf_fit(w,h,devicePixelRatio||1)}catch(e){}})}
window.__sfSet=d=>{if(!d)return;D=d;render()};
addEventListener('pywebviewready',async()=>{try{__sfSet(await api().sf_ready())}catch(e){}});
document.addEventListener('contextmenu',e=>{e.preventDefault();const b=e.target.closest('[data-c]');b&&api().sf_ev('edit',b.dataset.c)});
$('bs').onclick=async e=>{const b=e.target.closest('[data-c]');if(!b)return;const x=D.btns.find(y=>y.id==b.dataset.c);if(!x)return;
if(!x.t)return api().sf_ev('edit',x.id);
if(x.f&&!x.w&&await api().focus_window(x.f))return;
if(/^https?:/i.test(x.t))return x.w?api().open_window(x.t,x.n):api().open_browser(x.t);
const r=await api().launch(x.t);if(r){b.classList.add('err');b.title='Fehler: '+r;setTimeout(()=>b.classList.remove('err'),4000)}};
/* Halten (350 ms) = Button in der Reihenfolge verschieben – wie bei den Aufgaben im Dashboard */
let dgEnd=0;
$('bs').addEventListener('pointerdown',e=>{const c=e.target.closest('[data-c]');if(!c||e.button)return;
const x0=e.clientX,y0=e.clientY,id=e.pointerId;let t=0;
const off=()=>{clearTimeout(t);removeEventListener('pointermove',mv);removeEventListener('pointerup',off);removeEventListener('pointercancel',off)},
mv=m=>{if(Math.hypot(m.clientX-x0,m.clientY-y0)>6)off()};
addEventListener('pointermove',mv);addEventListener('pointerup',off);addEventListener('pointercancel',off);
t=setTimeout(()=>{off();drag(c,id,x0,y0)},350)});
function drag(c,id,x0,y0){try{c.setPointerCapture(id)}catch(e){}
const V=!!D.vert,all=()=>[...$('bar').querySelectorAll('[data-c]')],dz=document.createElement('i');dz.className='dz';$('bar').appendChild(dz);
c.classList.add('dg');document.body.style.cursor='grabbing';let slot=null;
const tf=e=>(V?`translateY(${e.clientY-y0}px)`:`translateX(${e.clientX-x0}px)`)+' scale(1.06)';c.style.transform=tf({clientX:x0,clientY:y0});
const pick=e=>{const L=all(),x=e.clientX,y=e.clientY;let best=null;
L.forEach(t=>{if(t==c)return;const b=t.getBoundingClientRect(),dx=x<b.left?b.left-x:x>b.right?x-b.right:0,dy=y<b.top?b.top-y:y>b.bottom?y-b.bottom:0,d=V?dx*dx*4+dy*dy:dx*dx+dy*dy*4;if(!best||d<best.d)best={t,b,d}});
if(!best)return null;const after=V?y>best.b.top+best.b.height/2:x>best.b.left+best.b.width/2,ci=L.indexOf(c),ni=L.indexOf(best.t)+(after?1:0);
if(ni==ci||ni==ci+1)return null;return{t:best.t,b:best.b,after}};
const show=s=>{if(!s)return dz.classList.remove('on');const b=s.b;
Object.assign(dz.style,V?{left:b.left+6+'px',width:b.width-12+'px',height:'3px',top:(s.after?b.bottom+1:b.top-4)+'px'}
:{top:b.top+3+'px',height:b.height-6+'px',width:'3px',left:(s.after?b.right+1:b.left-4)+'px'});dz.classList.add('on')};
c.onpointermove=e=>{c.style.transform=tf(e);slot=pick(e);show(slot)};
c.onpointerup=c.onpointercancel=ev=>{c.onpointermove=c.onpointerup=c.onpointercancel=null;dgEnd=Date.now();dz.remove();document.body.style.cursor='';
const cur=c.style.transform,vis=c.getBoundingClientRect(),EZ='cubic-bezier(.2,.8,.2,1)';c.style.transform='';c.classList.remove('dg');
if(slot&&ev.type=='pointerup'){const L=all(),old=new Map(L.map(t=>[t,t.getBoundingClientRect()]));slot.after?slot.t.after(c):slot.t.before(c);
L.forEach(t=>{const o=t==c?vis:old.get(t),n=t.getBoundingClientRect(),dx=o.left-n.left,dy=o.top-n.top;
if(dx||dy)t.animate([{transform:`translate(${dx}px,${dy}px)`+(t==c?' scale(1.06)':'')},{transform:'none'}],{duration:260,easing:EZ})});
const ids=all().map(t=>t.dataset.c);D.btns.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));fit();api().sf_ev('order',ids.join(','))}
else c.animate([{transform:cur},{transform:'none'}],{duration:220,easing:EZ})}}
$('bs').addEventListener('click',e=>{if(Date.now()-dgEnd<400){e.preventDefault();e.stopImmediatePropagation()}},true);
/* Verschieben am Griff: eigenes Ziehen mit Pointer-Capture (pywebview verliert die Maus, sobald sie das schmale Fenster verlässt) */
$('gr').onpointerdown=e=>{if(e.button||D.lock)return;e.preventDefault();const g=$('gr');g.setPointerCapture(e.pointerId);
const sx=e.screenX,sy=e.screenY,k=devicePixelRatio||1;let pend=0,last=null,moved=0;document.body.classList.add('dgw');try{api().sf_drag(0,0,1)}catch(x){}
g.onpointermove=m=>{last=[Math.round((m.screenX-sx)*k),Math.round((m.screenY-sy)*k)];moved=1;if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().sf_drag(last[0],last[1],0)}catch(x){}pend=0})}};
g.onpointerup=g.onpointercancel=()=>{g.onpointermove=g.onpointerup=g.onpointercancel=null;document.body.classList.remove('dgw');try{api().sf_drag(last?last[0]:0,last?last[1]:0,2)}catch(x){}}};
$('sn').onclick=async()=>{const r=await api().launch('ms-screenclip:');r&&($('sn').title='Fehler: '+r)};
$('wb').onclick=()=>{try{api().wb_toggle()}catch(e){}};
$('sn').oncontextmenu=e=>{e.preventDefault();e.stopPropagation();api().launch('snippingtool.exe').then(r=>r&&api().launch('ms-screensketch:'))};
/* Zusatz-Buttons: aufklappen beim Drüberfahren, offen solange die Maus im Bereich ist, danach wieder zu */
/* D.fold = 1: Zusatz-Buttons dauerhaft zu (Drüberfahren öffnet nichts), Rechtsklick auf den Pfeil schaltet um */
let xt=0;function foTx(){const B=document.body,o=B.classList.contains('xo');B.classList.toggle('pin',!!D.fold);if(D.fold&&o){B.classList.remove('xo');fit()}
$('fo').textContent=D.fold?'⋯':o?(D.vert?'⌃':'‹'):(D.vert?'⌄':'›');
$('fo').title=D.fold?'Zusatz-Buttons dauerhaft zu · Rechtsklick = wieder beim Drüberfahren öffnen':'Zusatz-Buttons beim Drüberfahren · Rechtsklick = dauerhaft zu'}
function xo(on){clearTimeout(xt);const B=document.body;if(D.fold)return;if(on){if(!B.classList.contains('xo')){B.classList.add('xo');foTx();fit()}}
else xt=setTimeout(()=>{if(document.querySelector('.dgw')||D.fold)return;B.classList.remove('xo');foTx();fit()},350)}
$('fo').oncontextmenu=e=>{e.preventDefault();e.stopPropagation();D.fold=D.fold?0:1;if(!D.fold&&$('xw').matches(':hover'))document.body.classList.add('xo');foTx();fit();api().sf_ev('fold',D.fold)};
$('xw').onpointerenter=()=>xo(1);$('xw').onpointerleave=()=>xo(0);document.documentElement.addEventListener('pointerleave',()=>xo(0));
$('ce').onclick=()=>{const B=document.body,o=B.classList.contains('xo');B.classList.remove('xo');const w=$('bar').getBoundingClientRect().width;o&&B.classList.add('xo');
api().sf_center(Math.round(w*(devicePixelRatio||1)))};
$('ad').onclick=()=>api().sf_ev('add','');
$('lk').onclick=()=>{D.lock=D.lock?0:1;render();api().sf_ev('lock',D.lock)};
$('vt').onclick=()=>{D.vert=D.vert?0:1;render();api().sf_ev('vert',D.vert)};
$('cl').onclick=()=>api().sf_ev('close','');
</script></body></html>"""


def _on_screen(x, y):
    """Liegt die gespeicherte Position noch auf einem vorhandenen Monitor? (z. B. nach Abstecken eines Bildschirms)"""
    try:
        return any(m["x"] - 50 <= x < m["x"] + m["w"] - 40 and m["y"] - 10 <= y < m["y"] + m["h"] - 40 for m in _monitors())
    except Exception:
        return True


# ---------- Tastenkürzel (systemweit) ----------
_HK_MODS = {"strg": 2, "ctrl": 2, "control": 2, "alt": 1, "shift": 4, "umschalt": 4, "win": 8}


def _parse_hk(spec):
    mod, vk = 0, 0
    for p in [x.strip().lower() for x in str(spec or "").replace("-", "+").split("+") if x.strip()]:
        if p in _HK_MODS:
            mod |= _HK_MODS[p]
        elif len(p) == 1 and p.isalnum():
            vk = ord(p.upper())
        elif p[:1] == "f" and p[1:].isdigit() and 1 <= int(p[1:]) <= 24:
            vk = 0x6F + int(p[1:])
        else:
            return 0, 0
    return mod, vk


# ---------- Terminerinnerung (Glas-Popup oben rechts auf dem Hauptbildschirm) ----------
RW, RH = 380, 158

REM_HTML = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><style>
:root{--ac:#8b7bff}
*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%;overflow:hidden;background:#101226}
body{font:13px/1.35 "Segoe UI",Poppins,sans-serif;color:#fff;user-select:none;-webkit-font-smoothing:antialiased}
/* flüssiger Untergrund: farbige Blasen, durch Turbulenz verzerrt */
.lq{position:fixed;inset:-30px;filter:url(#lq) blur(14px) saturate(160%)}
.lq i{position:absolute;border-radius:50%;opacity:.9;animation:fl 9s ease-in-out infinite alternate}
.lq i:nth-child(1){width:230px;height:230px;left:-20px;top:-60px;background:var(--ac)}
.lq i:nth-child(2){width:200px;height:200px;right:-30px;top:10px;background:#38e1d0;animation-duration:11s;animation-delay:-4s}
.lq i:nth-child(3){width:180px;height:180px;left:120px;bottom:-90px;background:#ff7ac8;animation-duration:13s;animation-delay:-7s;opacity:.7}
@keyframes fl{to{transform:translate(40px,25px) scale(1.18)}}
/* Glasscheibe */
.w{position:fixed;inset:0}
.g{position:absolute;inset:0;background:linear-gradient(140deg,rgba(255,255,255,.26),rgba(255,255,255,.06) 45%,rgba(255,255,255,.12));
-webkit-backdrop-filter:blur(22px) saturate(190%);backdrop-filter:blur(22px) saturate(190%);
box-shadow:inset 0 1px 0 rgba(255,255,255,.65),inset 0 -1px 0 rgba(255,255,255,.15),inset 0 0 0 1px rgba(255,255,255,.22),inset 0 0 40px rgba(255,255,255,.08);overflow:hidden}
.g::before{content:"";position:absolute;top:-50%;left:-60%;width:45%;height:200%;transform:rotate(20deg);
background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);animation:sh 4.5s ease-in-out .6s infinite}
@keyframes sh{0%{left:-60%}55%,100%{left:140%}}
.g::after{content:"";position:absolute;left:10%;right:10%;top:0;height:40%;border-radius:0 0 50% 50%/0 0 100% 100%;background:linear-gradient(rgba(255,255,255,.22),transparent)}
.c{position:relative;height:100%;display:grid;grid-template-columns:46px minmax(0,1fr) 22px;grid-template-rows:auto 1fr auto;gap:2px 12px;padding:13px 12px 12px 14px}
.ic{grid-row:1/3;width:46px;height:46px;border-radius:15px;display:grid;place-items:center;font-size:22px;
background:linear-gradient(150deg,rgba(255,255,255,.45),rgba(255,255,255,.1));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 6px 16px -6px rgba(0,0,0,.5);animation:bob 2.6s ease-in-out infinite}
@keyframes bob{50%{transform:translateY(-3px) rotate(-4deg)}}
.hd{font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;opacity:.9;display:flex;gap:6px;align-items:center}
.hd b{padding:1px 8px;border-radius:999px;background:rgba(255,255,255,.22);text-transform:none;letter-spacing:0}
body.now .hd b{background:#ff5d7a;animation:pu 1.2s ease-in-out infinite}@keyframes pu{50%{box-shadow:0 0 0 5px rgba(255,93,122,.25)}}
.su{font-size:15.5px;font-weight:600;line-height:1.25;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;text-shadow:0 1px 8px rgba(0,0,0,.35)}
.tm{font-size:11.5px;opacity:.88;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.x{grid-column:3;grid-row:1;background:none;border:0;color:#fff;opacity:.7;font-size:16px;cursor:pointer;width:22px;height:22px;border-radius:7px}.x:hover{opacity:1;background:rgba(255,255,255,.18)}
.bt{grid-column:1/-1;display:flex;gap:6px;align-items:center;margin-top:6px}
.bt button{font:inherit;font-size:12px;font-weight:600;color:#fff;cursor:pointer;padding:5px 13px;border-radius:999px;border:1px solid rgba(255,255,255,.35);
background:linear-gradient(rgba(255,255,255,.28),rgba(255,255,255,.08));box-shadow:inset 0 1px 0 rgba(255,255,255,.5);transition:transform .15s}
.bt button:hover{transform:translateY(-1px);background:linear-gradient(rgba(255,255,255,.4),rgba(255,255,255,.14))}.bt .sp{flex:1}
.pb{position:absolute;left:0;bottom:0;height:3px;width:0;background:linear-gradient(90deg,rgba(255,255,255,.4),#fff);box-shadow:0 0 10px #fff;transition:width 1s linear;border-radius:0 3px 3px 0}
/* Aufgaben-Erinnerung: gleiches Glas-Popup, aber komplett in der Farbe der Aufgabe */
body{color:var(--tx,#fff)}.x,.bt button{color:var(--tx,#fff)}
/* klare, gut lesbare Schrift (Segoe UI) statt weichgezeichnetem Text */
body,button{font-family:"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif!important}
body{-webkit-font-smoothing:auto}
.su{font-size:15px;font-weight:600;letter-spacing:0;text-shadow:0 1px 2px rgba(0,0,0,.25)}
.tm{font-size:12px;opacity:.95}
.hd{font-size:11px;letter-spacing:.3px}
.bt button{font-size:12.5px;font-weight:600}
body.task{background:color-mix(in srgb,var(--ac) 42%,#101226)}
body.task .lq i:nth-child(2){background:color-mix(in srgb,var(--ac) 55%,#fff)}
body.task .lq i:nth-child(3){background:color-mix(in srgb,var(--ac) 55%,#000);opacity:.8}
body.task .hd b{background:rgba(255,255,255,.3)}
body.dk .su{text-shadow:none}body.dk .bt button{border-color:rgba(0,0,0,.22)}body.dk .x:hover{background:rgba(0,0,0,.1)}
body.dk .pb{background:linear-gradient(90deg,rgba(0,0,0,.15),var(--tx));box-shadow:none}
</style></head><body>
<svg width="0" height="0" style="position:absolute"><filter id="lq"><feTurbulence type="fractalNoise" baseFrequency="0.011 0.018" numOctaves="2" seed="4">
<animate attributeName="baseFrequency" dur="16s" values="0.011 0.018;0.018 0.011;0.011 0.018" repeatCount="indefinite"/></feTurbulence><feDisplacementMap in="SourceGraphic" scale="55"/></filter></svg>
<div class="lq"><i></i><i></i><i></i></div>
<div class="w"><div class="g"></div><div class="c"><div class="ic" id="ico">📅</div><div class="hd"><span id="kd">Termin</span> <b id="cd"></b></div><button class="x" id="x" title="Schließen">✕</button>
<div style="grid-column:2/4;min-width:0"><div class="su" id="su"></div><div class="tm" id="tm"></div></div>
<div class="bt"><button id="op">In Outlook öffnen</button><button id="sn">5 Min später</button><span class="sp"></span><button id="ed" style="display:none">Öffnen</button><button id="ok">OK</button></div></div><i class="pb" id="pb"></i></div>
<script>
const K=__KEY__,D=__D__,$=s=>document.getElementById(s),api=()=>window.pywebview&&window.pywebview.api,st=new Date(D.start),en=new Date(D.end),
f=d=>d.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'}),lead=(D.lead||15)*6e4;
if(D.color)document.documentElement.style.setProperty('--ac',D.color);
const T=D.kind=='task';if(T){document.body.classList.add('task');if(D.fg){document.documentElement.style.setProperty('--tx',D.fg);D.fg.toLowerCase()!='#fff'&&document.body.classList.add('dk')}
$('ico').textContent='📝';$('kd').textContent='Aufgabe';$('op').textContent='✓ Erledigt';$('sn').textContent='+10 Min';$('ed').style.display=''}
/* Neue Mail: gleiches Glas-Popup in Outlook-Blau, schließt sich nach 25 s von selbst (Maus drauf = bleibt) */
const M=D.kind=='mail',AUTO=25e3;let left=AUTO,hov=0;if(M){document.body.classList.add('task');
$('ico').textContent='✉️';$('kd').textContent=D.n?'Neue Mails':'Neue Mail';$('op').textContent='Öffnen';$('sn').textContent='Als gelesen';
if(!D.id){$('op').textContent='Posteingang';$('sn').style.display='none'}
document.addEventListener('mouseenter',()=>hov=1);document.addEventListener('mouseleave',()=>hov=0)}
$('su').textContent=D.subject||'(ohne Betreff)';$('tm').textContent=M?(D.from||'')+(D.start&&!D.n?' · '+f(st):''):T?['🔔 '+f(st),D.due||(D.pri&&'Priorität '+D.pri),D.prog,D.location].filter(Boolean).join(' · '):f(st)+' – '+f(en)+(D.location?' · '+D.location:'');
function tick(){if(D.kind=='drink')return;if(D.kind=='eye'){const r=D.due-Date.now(),s=Math.max(0,Math.ceil(r/1e3));$('cd').textContent=s?'in '+s+' s':'jetzt';
$('pb').style.width=Math.max(0,Math.min(100,(1-r/(D.pre||3e4))*100))+'%';return}if(M){const s=Math.floor((Date.now()-st)/6e4);$('cd').textContent=D.n?D.n+' neu':isNaN(s)||s<1?'gerade eben':'vor '+s+' Min';
if(!hov&&(left-=1e3)<=0)go('close');$('pb').style.width=Math.max(0,left/AUTO*100)+'%';return}
if(T){const s=Math.floor((Date.now()-st)/6e4);$('cd').textContent=s<1?'jetzt fällig':s<60?'seit '+s+' Min':'seit '+Math.floor(s/60)+' Std';$('pb').style.width='100%';return}
const n=Date.now(),d=st-n,m=Math.ceil(d/6e4);let t;
if(d>0)t=m>=60?'in '+Math.floor(m/60)+' Std '+(m%60?m%60+' Min':''):'in '+m+' Min';else if(n<en){const s=Math.floor(-d/6e4);t=s<1?'beginnt jetzt':'läuft seit '+s+' Min';document.body.classList.add('now');$('sn').style.display='none'}else t='vorbei';
$('cd').textContent=t;$('pb').style.width=Math.max(0,Math.min(100,(1-d/lead)*100))+'%'}
tick();setInterval(tick,1000);
/* Rein-/Rausfahren macht das ganze Fenster (app.py), nicht der Inhalt */
let gone=0;const go=(a,m)=>{if(gone)return;gone=1;try{api().rem_action(K,a,m||0)}catch(e){}};
$('x').onclick=$('ok').onclick=()=>go('close');$('sn').onclick=()=>M?go('read'):go('snooze',T?10:5);$('op').onclick=()=>go(T?'done':M&&!D.id?'inbox':'open');$('ed').onclick=()=>go('open');
/* Augenschutz: kurz vor der Augenpause – verschieben (wenn erlaubt) oder sofort starten; ✕ blendet nur den Hinweis aus */
if(D.kind=='eye'){document.body.classList.add('task');$('ico').textContent='👁️';$('kd').textContent='Augenschutz';
const mi=Math.round((D.secs||60)/60);$('su').textContent=`Gleich ${mi>1?mi+' Min':'1 Min'} Augenpause`;$('tm').textContent='Alle Bildschirme werden schwarz – schau aus dem Fenster';
$('op').style.display='none';$('ok').textContent='Jetzt';$('ok').onclick=()=>go('now');
if(D.can){$('sn').textContent='Verschieben (10 Min)';$('sn').onclick=()=>go('snooze',10)}
else{$('sn').textContent='Verschieben nicht möglich';$('sn').disabled=true;$('sn').style.opacity=.55;$('sn').style.cursor='default';$('sn').title='Pro Stunde müssen mindestens 3 Minuten Augenpause zusammenkommen'}}
/* ===== Trink-Erinnerung: eigener Wasser-Look (Wellen, Blasen, Glas füllt sich) ===== */
if(D.kind=='drink'){document.querySelector('.lq').remove();document.querySelector('.w').style.display='none';
const n=+D.n||0,goal=+D.goal||8,MS=['Zeit für einen Schluck Wasser','Kurze Trinkpause?','Dein Glas wartet auf dich','Wasser marsch!','Einmal auftanken, bitte'];
document.head.insertAdjacentHTML('beforeend',`<style>
body.dr{background:linear-gradient(160deg,#0a3d73,#0f6fa8 55%,#19b3cf);color:#fff}
.dw{position:fixed;inset:0;overflow:hidden}
.wv{position:absolute;left:0;width:200%;bottom:0;height:46px}.wv path{fill:rgba(255,255,255,.12)}
.wv.a{animation:wv 7s linear infinite}.wv.b{animation:wv 11s linear infinite reverse;bottom:-6px;opacity:.8}.wv.b path{fill:rgba(120,220,255,.18)}
@keyframes wv{to{transform:translateX(-50%)}}
.bb{position:absolute;bottom:-12px;border-radius:50%;border:1.5px solid rgba(255,255,255,.55);background:radial-gradient(circle at 30% 30%,rgba(255,255,255,.6),rgba(255,255,255,.05) 60%);animation:bu linear infinite}
@keyframes bu{to{transform:translate(var(--dx),-190px);opacity:0}}
.dc{position:relative;height:100%;display:grid;grid-template-columns:78px minmax(0,1fr) 22px;gap:0 12px;padding:14px 12px 12px 14px;align-items:start}
.gl{grid-row:1/3;width:70px;height:96px;margin-top:2px;filter:drop-shadow(0 6px 14px rgba(0,20,60,.35))}
.gl .lvl{transform:translateY(${100-Math.min(100,Math.round(n/goal*100))}%);transition:transform 1.4s cubic-bezier(.3,1.4,.5,1)}
.gl .sw{animation:sw 2.4s ease-in-out infinite}@keyframes sw{50%{transform:translateX(-10px)}}
.dt{font-size:16px;font-weight:700;line-height:1.25;text-shadow:0 2px 10px rgba(0,30,80,.35)}
.ds{font-size:11.5px;opacity:.9;margin-top:3px}
.dp{display:flex;gap:4px;margin-top:7px}.dp i{width:9px;height:12px;border-radius:50% 50% 50% 50%/60% 60% 40% 40%;background:rgba(255,255,255,.22);transform:rotate(180deg)}.dp i.on{background:#bff0ff;box-shadow:0 0 8px rgba(191,240,255,.8)}
.dx{grid-column:3;grid-row:1;background:none;border:0;color:#fff;opacity:.75;font-size:16px;cursor:pointer;width:22px;height:22px;border-radius:7px}.dx:hover{opacity:1;background:rgba(255,255,255,.18)}
.db{grid-column:2/4;display:flex;gap:6px;margin-top:10px}
.db button{font:inherit;font-size:12px;font-weight:700;color:#0a3d73;cursor:pointer;padding:6px 14px;border-radius:999px;border:0;background:#e9fbff;box-shadow:0 4px 12px -4px rgba(0,30,80,.5);transition:transform .15s}
.db button.s{background:rgba(255,255,255,.16);color:#fff;border:1px solid rgba(255,255,255,.4);box-shadow:none;font-weight:600}.db button:hover{transform:translateY(-1px)}
</style>`);
document.body.classList.add('dr');
const bubbles=Array.from({length:9},(_,i)=>{const s=4+Math.random()*8;return `<i class="bb" style="left:${8+Math.random()*84}%;width:${s}px;height:${s}px;--dx:${(Math.random()*30-15).toFixed(0)}px;animation-duration:${(4+Math.random()*5).toFixed(1)}s;animation-delay:-${(Math.random()*8).toFixed(1)}s"></i>`}).join(''),
wave='<svg class="wv a" viewBox="0 0 800 46" preserveAspectRatio="none"><path d="M0 22 Q100 4 200 22 T400 22 T600 22 T800 22 V46 H0Z"/></svg><svg class="wv b" viewBox="0 0 800 46" preserveAspectRatio="none"><path d="M0 26 Q100 10 200 26 T400 26 T600 26 T800 26 V46 H0Z"/></svg>';
document.body.insertAdjacentHTML('beforeend',`<div class="dw">${bubbles}${wave}<div class="dc">
<svg class="gl" viewBox="0 0 70 96"><defs><clipPath id="gc"><path d="M8 6h54l-6 82a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6Z"/></clipPath>
<linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9eeaff"/><stop offset="1" stop-color="#2aa7e6"/></linearGradient></defs>
<g clip-path="url(#gc)"><g class="lvl"><g class="sw"><path d="M-10 4 Q5 -2 20 4 T50 4 T80 4 T110 4 V110 H-10Z" fill="url(#wg)"/></g>
<circle cx="25" cy="40" r="2" fill="#fff" opacity=".7"><animate attributeName="cy" from="80" to="10" dur="2.6s" repeatCount="indefinite"/></circle>
<circle cx="44" cy="60" r="1.5" fill="#fff" opacity=".6"><animate attributeName="cy" from="90" to="15" dur="3.4s" repeatCount="indefinite"/></circle></g></g>
<path d="M8 6h54l-6 82a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6Z" fill="rgba(255,255,255,.12)" stroke="rgba(255,255,255,.85)" stroke-width="2.4" stroke-linejoin="round"/>
<path d="M15 14l4 66" stroke="rgba(255,255,255,.55)" stroke-width="3" stroke-linecap="round"/></svg>
<div><div class="dt">💧 ${MS[Math.floor(Math.random()*MS.length)]}</div><div class="ds">Heute ${n==1?'1 Glas':n+' Gläser'} von ${goal}${D.every?' · alle '+D.every+' Min':''}</div>
<div class="dp">${Array.from({length:goal},(_,i)=>`<i class="${i<n?'on':''}"></i>`).join('')}</div></div>
<button class="dx" id="dx" title="Schließen">✕</button>
<div class="db"><button id="dk">✓ Getrunken</button><button class="s" id="dl">10 Min später</button></div></div></div>`);
document.getElementById('dk').onclick=()=>{const g=document.querySelector('.gl .lvl');g.style.transform=`translateY(${100-Math.min(100,Math.round((n+1)/goal*100))}%)`;
document.querySelectorAll('.dp i')[n]?.classList.add('on');setTimeout(()=>go('drink'),900)};
document.getElementById('dl').onclick=()=>go('snooze',10);document.getElementById('dx').onclick=()=>go('close');
setTimeout(()=>go('close'),3*6e4)}
</script></body></html>"""


def _hwnd(title):
    import ctypes
    from ctypes import wintypes
    u = ctypes.windll.user32
    u.FindWindowW.restype = wintypes.HWND
    u.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
    return u.FindWindowW(None, title)


_RVIS = {}  # hwnd -> zuletzt gesetzte sichtbare Höhe (Region nur bei Änderung neu setzen)


def _rem_frame(h, x, y, pw, ph, top, r, z=False):
    """Popup nach (x, y) setzen. Was oberhalb der Bildschirm-Oberkante 'top' liegt, wird weggeschnitten.
    Das Fenster bleibt dabei immer innerhalb der Breite des Hauptbildschirms -> es berührt nie einen
    Nachbarmonitor (kein Platzhalter dort, kein Wechsel der Skalierung)."""
    import ctypes
    from ctypes import wintypes as W
    u, g = ctypes.windll.user32, ctypes.windll.gdi32
    g.CreateRectRgn.restype = g.CreateRoundRectRgn.restype = W.HRGN
    g.CreateRectRgn.argtypes = [ctypes.c_int] * 4
    g.CreateRoundRectRgn.argtypes = [ctypes.c_int] * 6
    g.CombineRgn.argtypes = [W.HRGN, W.HRGN, W.HRGN, ctypes.c_int]
    g.DeleteObject.argtypes = [W.HGDIOBJ]
    u.SetWindowRgn.argtypes = [W.HWND, W.HRGN, W.BOOL]
    u.SetWindowPos.argtypes = [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT]
    vis = max(0, min(ph, int(y + ph - top)))
    if _RVIS.get(h) != vis and vis < ph:  # teilweise sichtbar: Region VOR dem Verschieben setzen
        rg = g.CreateRoundRectRgn(0, 0, pw + 1, ph + 1, r, r)
        cut = g.CreateRectRgn(0, ph - vis, pw, ph)
        g.CombineRgn(rg, rg, cut, 1)  # RGN_AND
        g.DeleteObject(cut)
        u.SetWindowRgn(h, rg, True)
    # NOACTIVATE | SHOWWINDOW (+ NOZORDER, außer beim ersten Setzen)
    u.SetWindowPos(h, W.HWND(-1) if z else None, int(x), int(y), pw, ph, 0x0010 | 0x0040 | (0 if z else 0x0004))
    if _RVIS.get(h) != vis and vis >= ph:  # ganz sichtbar -> Region weg, Windows 11 rundet die Ecken selbst
        u.SetWindowRgn(h, None, True)
        try:
            ctypes.windll.dwmapi.DwmSetWindowAttribute(h, 33, ctypes.byref(ctypes.c_int(2)), 4)
        except Exception:
            pass
    _RVIS[h] = vis


def _vsync(fallback=0.008):
    """Bis zum nächsten Bildaufbau des Bildschirms warten (DWM-Takt, bei 60 Hz alle ~16,7 ms).
    So landet jeder Animationsschritt genau einmal pro Bild – kein Ruckeln durch doppelte oder
    verschluckte Schritte wie mit festen sleep()-Pausen."""
    t = time.perf_counter()
    try:
        if ctypes.windll.dwmapi.DwmFlush() == 0 and time.perf_counter() - t > 0.002:
            return
    except Exception:
        pass
    time.sleep(fallback)  # DWM nicht verfügbar oder kehrt sofort zurück -> alter Takt


# ---------- Schnappschuss-Animation ("Geisterfenster")
# Ein WebView2-Fenster in jedem Bild zu verschieben UND in der Größe zu ändern, schafft WebView2 nicht flüssig
# (es muss seine ganze Zeichenfläche neu anlegen). Deshalb: einmal ein Bild des Fensters machen (PrintWindow),
# das echte Fenster unsichtbar an seinen Zielplatz stellen und nur das Bild in einem einfachen, durchsichtigen
# Hilfsfenster (UpdateLayeredWindow) bewegen und skalieren. Am Ende wird das echte Fenster sichtbar.

def _gdi():
    """user32/gdi32 mit 64-bit-sauberen Typen für die Schnappschuss-Funktionen."""
    from ctypes import wintypes as W
    u, g = ctypes.windll.user32, ctypes.windll.gdi32
    vp = ctypes.c_void_p
    u.GetDC.restype = vp
    u.GetDC.argtypes = [vp]
    u.ReleaseDC.argtypes = [vp, vp]
    u.PrintWindow.argtypes = [vp, vp, W.UINT]
    u.GetWindowRect.argtypes = [vp, ctypes.POINTER(W.RECT)]
    u.CreateWindowExW.restype = vp
    u.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                  ctypes.c_int, vp, vp, vp, vp]
    u.DestroyWindow.argtypes = [vp]
    u.ShowWindow.argtypes = [vp, ctypes.c_int]
    u.UpdateLayeredWindow.argtypes = [vp, vp, vp, vp, vp, vp, W.DWORD, vp, W.DWORD]
    u.SetLayeredWindowAttributes.argtypes = [vp, W.DWORD, ctypes.c_ubyte, W.DWORD]
    u.GetWindowLongW.argtypes = [vp, ctypes.c_int]
    u.SetWindowLongW.argtypes = [vp, ctypes.c_int, ctypes.c_long]
    g.CreateCompatibleDC.restype = vp
    g.CreateCompatibleDC.argtypes = [vp]
    g.CreateDIBSection.restype = vp
    g.CreateDIBSection.argtypes = [vp, vp, W.UINT, ctypes.POINTER(vp), vp, W.DWORD]
    g.SelectObject.restype = vp
    g.SelectObject.argtypes = [vp, vp]
    g.DeleteObject.argtypes = [vp]
    g.DeleteDC.argtypes = [vp]
    return u, g


def _dib(g, dc, w, h):
    """32-bit-Bild (BGRA, oben beginnend) + numpy-Sicht auf seine Pixel."""
    import numpy as np

    class BIH(ctypes.Structure):
        _fields_ = [("biSize", ctypes.c_uint32), ("biWidth", ctypes.c_int32), ("biHeight", ctypes.c_int32),
                    ("biPlanes", ctypes.c_uint16), ("biBitCount", ctypes.c_uint16), ("biCompression", ctypes.c_uint32),
                    ("biSizeImage", ctypes.c_uint32), ("biXPelsPerMeter", ctypes.c_int32),
                    ("biYPelsPerMeter", ctypes.c_int32), ("biClrUsed", ctypes.c_uint32), ("biClrImportant", ctypes.c_uint32)]
    bi = BIH(ctypes.sizeof(BIH), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
    bits = ctypes.c_void_p()
    hbm = g.CreateDIBSection(dc, ctypes.byref(bi), 0, ctypes.byref(bits), None, 0)
    if not hbm or not bits.value:
        return None, None
    arr = np.ctypeslib.as_array((ctypes.c_uint8 * (w * h * 4)).from_address(bits.value)).reshape(h, w, 4)
    return hbm, arr


def _snap(h, radius=0):
    """Bild eines Fensters (auch WebView2-Inhalt, PW_RENDERFULLCONTENT) als vormultipliziertes BGRA-numpy-Array,
    Ecken mit radius Pixeln geglättet abgerundet. None, wenn es nicht klappt oder das Bild leer ist."""
    if os.name != "nt":
        return None
    try:
        import numpy as np
        from ctypes import wintypes as W
        u, g = _gdi()
        r = W.RECT()
        u.GetWindowRect(h, ctypes.byref(r))
        w, hh = r.right - r.left, r.bottom - r.top
        if w <= 2 or hh <= 2:
            return None
        sdc = u.GetDC(None)
        mdc = g.CreateCompatibleDC(sdc)
        hbm, arr = _dib(g, sdc, w, hh)
        if hbm is None:
            g.DeleteDC(mdc)
            u.ReleaseDC(None, sdc)
            return None
        old = g.SelectObject(mdc, hbm)
        ok = u.PrintWindow(h, mdc, 2)  # PW_RENDERFULLCONTENT
        img = arr.copy()
        g.SelectObject(mdc, old)
        g.DeleteObject(hbm)
        g.DeleteDC(mdc)
        u.ReleaseDC(None, sdc)
        if not ok or int(img[..., :3].max()) == 0:
            return None
        a = np.ones((hh, w), np.float32)
        rd = int(min(radius, w // 2, hh // 2))
        if rd > 0:
            ys, xs = np.mgrid[0:rd, 0:rd].astype(np.float32) + .5
            c = np.clip(rd - np.sqrt((rd - xs) ** 2 + (rd - ys) ** 2) + .5, 0, 1)
            a[:rd, :rd] = c
            a[:rd, -rd:] = c[:, ::-1]
            a[-rd:, :rd] = c[::-1, :]
            a[-rd:, -rd:] = c[::-1, ::-1]
        img[..., :3] = (img[..., :3] * a[..., None]).astype(np.uint8)
        img[..., 3] = (a * 255).astype(np.uint8)
        return img
    except Exception as ex:
        _log("Schnappschuss: %s" % ex)
        return None


class _Ghost:
    """Durchsichtiges, nicht anklickbares Hilfsfenster, das ein Schnappschuss-Bild an beliebiger Stelle und Größe
    zeigt. Nur in dem Thread benutzen, der es erzeugt hat (Fenster gehören zu ihrem Thread)."""

    def __init__(self, img, maxw, maxh):
        self.u, self.g = _gdi()
        self.img = img
        self.mw, self.mh = max(1, int(maxw)), max(1, int(maxh))
        self.sdc = self.u.GetDC(None)
        self.mdc = self.g.CreateCompatibleDC(self.sdc)
        self.hbm, self.buf = _dib(self.g, self.sdc, self.mw, self.mh)
        self.old = self.g.SelectObject(self.mdc, self.hbm)
        # LAYERED | TRANSPARENT (Klicks gehen durch) | TOOLWINDOW (keine Taskleiste) | TOPMOST | NOACTIVATE
        self.h = self.u.CreateWindowExW(0x80000 | 0x20 | 0x80 | 0x8 | 0x8000000, "STATIC", None, 0x80000000,
                                        0, 0, 1, 1, None, None, None, None)
        self.shown = False

    def frame(self, x, y, w, h, alpha=255):
        w, h = max(1, min(int(round(w)), self.mw)), max(1, min(int(round(h)), self.mh))
        ih, iw = self.img.shape[:2]
        if (w, h) == (iw, ih):
            sm = self.img
        elif cv2 is not None:
            sm = cv2.resize(self.img, (w, h), interpolation=cv2.INTER_AREA if w < iw else cv2.INTER_LINEAR)
        else:  # ohne OpenCV: einfaches Skalieren über Indizes
            import numpy as np
            sm = self.img[(np.arange(h) * ih // h)[:, None], (np.arange(w) * iw // w)[None, :]]
        self.buf[:h, :w] = sm
        from ctypes import wintypes as W
        pt, sz, src = W.POINT(int(round(x)), int(round(y))), W.SIZE(w, h), W.POINT(0, 0)
        bf = (ctypes.c_ubyte * 4)(0, 0, max(0, min(255, int(alpha))), 1)  # AC_SRC_OVER, AC_SRC_ALPHA
        self.u.UpdateLayeredWindow(self.h, self.sdc, ctypes.byref(pt), ctypes.byref(sz), self.mdc,
                                   ctypes.byref(src), 0, ctypes.byref(bf), 2)  # ULW_ALPHA
        if not self.shown:
            self.u.ShowWindow(self.h, 4)  # SW_SHOWNOACTIVATE
            self.shown = True

    def close(self):
        try:
            self.u.DestroyWindow(self.h)
            self.g.SelectObject(self.mdc, self.old)
            self.g.DeleteObject(self.hbm)
            self.g.DeleteDC(self.mdc)
            self.u.ReleaseDC(None, self.sdc)
        except Exception:
            pass


def _alog(name, dts):
    """Bildabstände einer Animation nach %APPDATA%\\AdminDashboard\\anim-dev.log schreiben (zum Vergleichen).
    Nur aktiv, wenn die Umgebungsvariable ADMINDASH_ANIMLOG=1 gesetzt ist."""
    if os.environ.get("ADMINDASH_ANIMLOG") != "1":
        return
    try:
        with open(os.path.join(DATA, "anim-dev.log"), "a", encoding="utf-8") as f:
            f.write("%s %-24s %3d Bilder  Ø %5.1f ms  max %5.1f ms  >20 ms: %d\n" % (
                datetime.now().strftime("%H:%M:%S"), name, len(dts), sum(dts) / max(1, len(dts)),
                max(dts or [0]), sum(1 for d in dts if d > 20)))
    except Exception:
        pass


def _fit(rect, iw, ih):
    """Rechteck gleicher Mitte, in das ein iw x ih-Bild unverzerrt hineinpasst (für Start/Ziel 'klein')."""
    x, y, w, h = rect
    k = min(w / max(1, iw), h / max(1, ih))
    return [x + (w - iw * k) / 2, y + (h - ih * k) / 2, iw * k, ih * k]


def _alpha(h, a):
    """Echtes Fenster durchsichtig machen (0) bzw. wieder zeigen (255) – über WS_EX_LAYERED."""
    u, _g = _gdi()
    if a < 255 and not (u.GetWindowLongW(h, -20) & 0x80000):
        u.SetWindowLongW(h, -20, u.GetWindowLongW(h, -20) | 0x80000)
    u.SetLayeredWindowAttributes(h, 0, max(0, min(255, int(a))), 2)


def _ghost_run(img, a, b, ms, ease, fade=None, path=None, at_start=None, tick=None, at_end=None):
    """Bild von Rechteck a nach b bewegen/skalieren, ein Schritt pro Bildaufbau. fade(k) -> Deckkraft 0..255,
    path(k, e) -> eigenes Rechteck (für Bögen o. ä.), at_start() läuft, sobald das Bild sichtbar ist (echtes Fenster
    verstecken), tick(k) in jedem Bild, at_end() zeigt das echte Fenster, BEVOR das Bild verschwindet.
    Gibt die gemessenen Bildabstände (ms) zurück."""
    mw = max(a[2], b[2]) + 2
    mh = max(a[3], b[3]) + 2
    gh = _Ghost(img, mw, mh)
    dts, last = [], None
    try:
        if at_start:  # erstes Bild zeigen, dann erst das echte Fenster verstecken (kein Aufblitzen)
            gh.frame(a[0], a[1], a[2], a[3], fade(0) if fade else 255)
            _vsync()
            at_start()
        t0 = time.perf_counter()
        while True:
            k = min(1.0, (time.perf_counter() - t0) * 1000 / ms)
            e = ease(k)
            r = path(k, e) if path else [a[i] + (b[i] - a[i]) * e for i in range(4)]
            gh.frame(r[0], r[1], r[2], r[3], fade(k) if fade else 255)
            if tick:
                tick(k)
            now = time.perf_counter()
            if last is not None:
                dts.append(round((now - last) * 1000, 1))
            last = now
            if k >= 1:
                break
            _vsync()
        if at_end:
            at_end()
            _vsync()  # echtes Fenster ist jetzt auf dem Bildschirm
            _vsync()
    finally:
        gh.close()
    return dts


def _rem_anim(items, top, ms, mode="out"):
    """Mehrere Popups gleichzeitig bewegen. items: (h, x0, y0, x1, y1, pw, ph, r)."""
    if not items:
        return
    t0 = time.perf_counter()
    while True:
        k = min(1.0, (time.perf_counter() - t0) * 1000 / ms)
        e = k ** 3 if mode == "in" else 1 - (1 - k) ** 3 if mode == "out" else (4 * k ** 3 if k < .5 else 1 - (-2 * k + 2) ** 3 / 2)
        for h, x0, y0, x1, y1, pw, ph, r in items:
            _rem_frame(h, round(x0 + (x1 - x0) * e), round(y0 + (y1 - y0) * e), pw, ph, top, r)
        if k >= 1:
            return
        _vsync()


def _drives():
    """Alle Laufwerke dieses PCs: lokale Festplatten + verbundene Netzlaufwerke (ohne CD/DVD)."""
    out = []
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        k = ctypes.windll.kernel32
        k.GetDriveTypeW.argtypes = [wintypes.LPCWSTR]
        mask = k.GetLogicalDrives()
        for i in range(26):
            if not mask & (1 << i):
                continue
            root = chr(65 + i) + ":\\"
            typ = k.GetDriveTypeW(root)  # 2 Wechseldatenträger, 3 Festplatte, 4 Netzlaufwerk, 5 CD/DVD
            if typ not in (2, 3, 4):
                continue
            name, remote = root[:2], typ == 4
            if remote:  # Z: -> \\server\freigabe anzeigen
                try:
                    buf, n = ctypes.create_unicode_buffer(512), wintypes.DWORD(512)
                    if ctypes.windll.mpr.WNetGetConnectionW(root[:2], buf, ctypes.byref(n)) == 0:
                        name = root[:2] + " " + buf.value
                except Exception:
                    pass
            out.append({"name": name, "path": root, "remote": remote})
    elif psutil:
        for part in psutil.disk_partitions():
            out.append({"name": part.mountpoint, "path": part.mountpoint, "remote": False})
    else:
        out.append({"name": "/", "path": "/", "remote": False})
    return out


def _prim():
    mons = _monitors()
    return next((x for x in mons if x["primary"]), mons[0] if mons else {"x": 0, "y": 0, "w": 1920, "h": 1080})


def _dpi(h):
    try:
        import ctypes
        return (ctypes.windll.user32.GetDpiForWindow(h) or 96) / 96
    except Exception:
        return 1


def _u32():
    """user32 mit sauberen Typen für 64-bit-Fensterhandles."""
    from ctypes import wintypes as W
    u = ctypes.windll.user32
    u.SetWindowPos.argtypes = [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT]
    u.GetWindowRect.argtypes = [W.HWND, ctypes.POINTER(W.RECT)]
    u.SetWindowRgn.argtypes = [W.HWND, ctypes.c_void_p, W.BOOL]
    ctypes.windll.gdi32.CreateRoundRectRgn.restype = ctypes.c_void_p
    return u


# ---------- Notizblock (Strg+Shift+N) ----------
NP_TITLE = "Notizblock"
NP_FILE = os.path.join(DATA, "notepad.json")
NP_IMG = os.path.join(DATA, "np_img")
NP_HTML = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Notizblock</title><style>
/* gleicher Glas-Look wie die Erinnerungs-Popups und die Salesforce-Leiste */
:root{--ac:#8b7bff}
*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%;overflow:hidden;background:#101226}
body{font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#fff;user-select:none}
/* flüssiger Untergrund: farbige Blasen, durch Turbulenz verzerrt */
.lq{position:fixed;inset:-30px;filter:url(#lq) blur(26px) saturate(160%);pointer-events:none}
.lq i{position:absolute;border-radius:50%;opacity:.9;animation:fl 12s ease-in-out infinite alternate}
.lq i:nth-child(1){width:75vmax;height:75vmax;left:-28vmax;top:-34vmax;background:var(--ac)}
.lq i:nth-child(2){width:62vmax;height:62vmax;right:-30vmax;top:18%;background:#38e1d0;animation-duration:15s;animation-delay:-4s}
.lq i:nth-child(3){width:58vmax;height:58vmax;left:4%;bottom:-38vmax;background:#ff7ac8;animation-duration:18s;animation-delay:-8s;opacity:.7}
@keyframes fl{to{transform:translate(8%,6%) scale(1.15)}}
/* Glasscheibe mit wanderndem Lichtreflex */
.g{position:fixed;inset:0;pointer-events:none;overflow:hidden;background:linear-gradient(140deg,rgba(255,255,255,.26),rgba(255,255,255,.06) 45%,rgba(255,255,255,.12));
box-shadow:inset 0 1px 0 rgba(255,255,255,.65),inset 0 -1px 0 rgba(255,255,255,.15),inset 0 0 0 1px rgba(255,255,255,.22),inset 0 0 40px rgba(255,255,255,.08)}
/* Wisch-Streifen wie früher, aber stark verschwommen und sehr langsam */
.g::before{content:"";position:absolute;top:-50%;left:-80%;width:55%;height:200%;transform:rotate(20deg);filter:blur(28px);
background:linear-gradient(90deg,transparent,rgba(255,255,255,.22),transparent);animation:sh 40s ease-in-out 2s infinite}
@keyframes sh{0%{left:-80%}55%,100%{left:150%}}
.g::after{content:"";position:absolute;inset:0;background:radial-gradient(130% 55% at 50% 0%,rgba(255,255,255,.16),rgba(255,255,255,.05) 55%,transparent 80%);animation:br 9s ease-in-out infinite}
@keyframes br{50%{opacity:.5}}
@media(prefers-reduced-motion:reduce){.g::before,.g::after{animation:none}}
/* geöffneter Notizblock */
.pad{position:absolute;inset:0;display:flex;flex-direction:column;transition:opacity .2s ease,transform .32s cubic-bezier(.2,.8,.2,1)}
header{display:flex;align-items:center;gap:6px;padding:10px 10px 4px 12px;flex:none}
.dr{flex:1;min-width:0;display:flex;align-items:center;gap:9px;cursor:move}
.tile{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;flex:none;
background:linear-gradient(150deg,rgba(255,255,255,.45),rgba(255,255,255,.1));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 4px 12px -5px rgba(0,0,0,.5)}
.tile svg{width:15px;height:15px}
.hd{font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;text-shadow:0 1px 6px rgba(0,0,0,.35);white-space:nowrap}
.b{width:28px;height:28px;padding:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;flex:none;color:#fff;
border:1px solid rgba(255,255,255,.3);background:linear-gradient(rgba(255,255,255,.24),rgba(255,255,255,.06));box-shadow:inset 0 1px 0 rgba(255,255,255,.5);transition:transform .15s,background .15s}
.b:hover{transform:translateY(-1px);background:linear-gradient(rgba(255,255,255,.4),rgba(255,255,255,.14))}.b svg{width:12px;height:12px}
#cl:hover{background:linear-gradient(rgba(255,93,122,.75),rgba(255,93,122,.45));border-color:rgba(255,255,255,.45)}
#t{flex:1;min-height:0;margin:6px 12px 12px;outline:none;user-select:text;overflow-y:auto;white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.4) transparent;
font:14px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#fff;padding:11px 13px;border-radius:16px;
border:1px solid rgba(255,255,255,.28);background:rgba(16,18,40,.34);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),inset 0 8px 24px -12px rgba(0,0,0,.45);transition:border-color .2s,background .2s}
#t:focus{border-color:rgba(255,255,255,.6);background:rgba(16,18,40,.42)}
#t.emp::before{content:attr(data-ph);color:rgba(255,255,255,.6);position:absolute;pointer-events:none}
/* Foto im Text: kleines Kamera-Icon an der Stelle, wo eingefügt wurde */
.ph{display:inline-grid;place-items:center;width:24px;height:19px;margin:0 2px;vertical-align:-4px;border-radius:7px;cursor:pointer;user-select:none;
border:1px solid rgba(255,255,255,.45);background:linear-gradient(rgba(255,255,255,.32),rgba(255,255,255,.1));box-shadow:inset 0 1px 0 rgba(255,255,255,.5);transition:transform .15s,background .15s}
.ph:hover{transform:translateY(-1px);background:linear-gradient(rgba(255,255,255,.5),rgba(255,255,255,.2))}.ph svg{width:14px;height:14px;pointer-events:none}
/* Foto-Vorschau über dem Notizblock */
.pv{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;gap:8px;padding:12px;background:rgba(12,14,32,.78);backdrop-filter:blur(6px);opacity:0;pointer-events:none;transition:opacity .18s}
.pv.on{opacity:1;pointer-events:auto}
.pv .im{flex:1;min-height:0;display:grid;place-items:center;cursor:zoom-out;overflow:hidden;border-radius:10px}.pv img{cursor:zoom-in;transform-origin:0 0}
.pv img.zm{cursor:grab}.pv img.zm.drag{cursor:grabbing}.pv img{max-width:100%;max-height:100%;border-radius:10px;box-shadow:0 8px 30px -8px rgba(0,0,0,.7)}
.pvb{display:flex;gap:6px;justify-content:center;flex:none}
.pvb button{font:12px "Segoe UI Variable Text","Segoe UI",sans-serif;color:#fff;padding:5px 12px;border-radius:14px;cursor:pointer;border:1px solid rgba(255,255,255,.3);background:linear-gradient(rgba(255,255,255,.24),rgba(255,255,255,.06))}
.pvb button:hover{background:linear-gradient(rgba(255,255,255,.4),rgba(255,255,255,.14))}#pvd:hover{background:linear-gradient(rgba(255,93,122,.75),rgba(255,93,122,.45))}
.rz{position:absolute;right:5px;bottom:5px;width:15px;height:15px;cursor:nwse-resize;opacity:.55;background:linear-gradient(135deg,transparent 50%,#fff 50% 58%,transparent 58% 72%,#fff 72% 80%,transparent 80%)}.rz:hover{opacity:1}
/* verkleinert: rundes Glas-Icon */
.ic{position:absolute;inset:0;display:grid;place-items:center;cursor:pointer;opacity:0;transform:scale(.35) rotate(-20deg);pointer-events:none;transition:opacity .22s ease,transform .4s cubic-bezier(.34,1.56,.64,1)}
.ic .tile{width:70vmin;height:70vmin}.ic .tile svg{width:32vmin;height:32vmin;filter:drop-shadow(0 1px 3px rgba(0,0,0,.35))}
.ic:hover .tile{background:linear-gradient(150deg,rgba(255,255,255,.6),rgba(255,255,255,.18))}
body.mini .ic .tile{animation:bob 2.8s ease-in-out infinite}@keyframes bob{50%{transform:translateY(-2px) rotate(-5deg)}}
.n{position:absolute;top:12vmin;right:12vmin;width:18vmin;height:18vmin;border-radius:50%;background:#38e1d0;box-shadow:0 0 0 2px rgba(255,255,255,.8),0 0 8px #38e1d0;transform:scale(0);transition:transform .3s cubic-bezier(.34,1.56,.64,1)}
body.has .n{transform:none}
body.mini .g{background:radial-gradient(circle at 28% 22%,#b3a5ff,#7b6cf6 45%,#5546d8 72%,#2aa597)}body.mini .lq{opacity:0}.lq{transition:opacity .3s}
body.mini .pad{opacity:0;transform:scale(.55);pointer-events:none}body.mini .ic{opacity:1;transform:none;pointer-events:auto}
body.bye .pad{opacity:0;transform:scale(.7)}
</style></head><body>
<svg width="0" height="0" style="position:absolute"><filter id="lq"><feTurbulence type="fractalNoise" baseFrequency="0.011 0.018" numOctaves="2" seed="4">
<animate attributeName="baseFrequency" dur="16s" values="0.011 0.018;0.018 0.011;0.011 0.018" repeatCount="indefinite"/></feTurbulence><feDisplacementMap in="SourceGraphic" scale="55"/></filter>
<symbol id="pen" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 6.5l4 4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></symbol>
<symbol id="cam" viewBox="0 0 24 24"><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.3" fill="none" stroke="#fff" stroke-width="2"/></symbol></svg>
<div class="lq"><i></i><i></i><i></i></div><div class="g"></div>
<div class="pad"><header><div class="dr" id="dr" title="Ziehen = verschieben"><span class="tile"><svg><use href="#pen"/></svg></span><span class="hd">Notizblock</span></div>
<button class="b" id="mn" title="Verkleinern (Strg+Shift+N / Esc)" aria-label="Verkleinern"><svg viewBox="0 0 12 12"><path d="M2 6h8" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg></button>
<button class="b" id="cl" title="Schließen (Strg+Shift+N öffnet wieder)" aria-label="Schließen"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg></button></header>
<div id="t" contenteditable="true" spellcheck="true" data-ph="Schnell etwas notieren … (Fotos mit Strg+V)"></div><i class="rz" id="rz" title="Größe ändern"></i>
<div class="pv" id="pv"><div class="im" id="pvm" title="Klick daneben oder Esc = schließen"><img id="pvi" alt="" title="Doppelklick = groß anzeigen"></div><div class="pvb">
<button id="pvc">Kopieren</button><button id="pvo">In Fotos öffnen</button><button id="pvd">Löschen</button><button id="pvx">Schließen</button></div></div></div>
<div class="ic" id="ic" title="Notizblock öffnen (Strg+Shift+N) – ziehen zum Verschieben"><span class="tile"><svg><use href="#pen"/></svg></span><i class="n"></i></div>
<script>
const api=()=>window.pywebview&&window.pywebview.api,$=i=>document.getElementById(i),t=$('t');let tm=0,cur=null;
window.__npMode=m=>{document.body.classList.toggle('mini',m=='mini');document.body.classList.toggle('bye',m=='bye')};
window.__npFocus=()=>{try{window.focus()}catch(e){}t.focus()};
/* Gespeichert wird reiner Text; ein Foto steht darin als [[img:ID]] (Datei liegt in %APPDATA%\AdminDashboard\np_img) */
const TOK=/\[\[img:([\w.-]+)\]\]/g;
const esc=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const phH=id=>'<span class="ph" contenteditable="false" data-id="'+esc(id)+'" title="Klick = Vorschau, Doppelklick = groß"><svg viewBox="0 0 24 24"><use href="#cam"/></svg></span>';
const toH=s=>s.split(TOK).map((p,i)=>i%2?phH(p):esc(p).replace(/\n/g,'<br>')).join('');
/* Inhalt -> Text; ein <br> ganz am Ende ist nur Platzhalter des Browsers und zählt nicht */
function ser(n){let s='';const k=[...n.childNodes];k.forEach((c,i)=>{const last=i==k.length-1;
if(c.nodeType==3)s+=c.data;else if(c.nodeType!=1)return;else if(c.classList.contains('ph'))s+='[[img:'+c.dataset.id+']]';
else if(c.nodeName=='BR'){if(!last)s+='\n'}else if(/^(DIV|P)$/.test(c.nodeName)){if(s&&!s.endsWith('\n'))s+='\n';s+=ser(c);if(!last)s+='\n'}else s+=ser(c)});return s}
const has=()=>{const v=ser(t);t.classList.toggle('emp',!v);document.body.classList.toggle('has',!!v.trim())};
const flush=()=>{clearTimeout(tm);try{api().np_save(ser(t))}catch(e){}};
/* Cursor sichtbar halten: nach Enter steht er hinter einem <br> ohne eigene Position -> kurz einen Marker messen */
function caretVis(){const s=getSelection();if(!s.rangeCount||!t.contains(s.anchorNode))return;const keep=s.getRangeAt(0).cloneRange(),r=keep.cloneRange();r.collapse(false);
let b=r.getClientRects()[0];if(!b||!b.height){const m=document.createElement('span');m.textContent='\u200b';r.insertNode(m);b=m.getBoundingClientRect();m.remove();s.removeAllRanges();s.addRange(keep)}
const a=t.getBoundingClientRect(),p=14;if(b.bottom>a.bottom-p)t.scrollTop+=b.bottom-a.bottom+p;else if(b.top<a.top+p)t.scrollTop-=a.top+p-b.top}
t.oninput=()=>{has();clearTimeout(tm);tm=setTimeout(flush,400);requestAnimationFrame(caretVis)};
const ins=h=>{t.focus();document.execCommand('insertHTML',false,h)};
t.addEventListener('keydown',e=>{if(e.key=='Enter'&&!e.isComposing){e.preventDefault();document.execCommand('insertLineBreak');caretVis()}});
/* Strg+V: Bild -> Datei speichern + Icon an der Cursorstelle; Text immer ohne Formatierung */
t.addEventListener('paste',async e=>{e.preventDefault();const cd=e.clipboardData,np=cd.getData('text/x-np'),s=(np||cd.getData('text/plain')).replace(/\r\n?/g,'\n');
if(s){ins(toH(s));return}
const f=[...cd.items].find(i=>i.kind=='file'&&i.type.startsWith('image/'));if(!f)return;
const sel=getSelection(),r=sel.rangeCount?sel.getRangeAt(0).cloneRange():null;
const url=await new Promise(ok=>{const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.onerror=()=>ok('');fr.readAsDataURL(f.getAsFile())});
let id='';try{id=await api().np_img_add(url)}catch(x){}if(!id)return;
t.focus();if(r){sel.removeAllRanges();sel.addRange(r)}ins(phH(id));
const p=[...t.querySelectorAll('.ph')].find(x=>x.dataset.id==id);if(p){const a=document.createRange();a.setStartAfter(p);a.collapse(true);sel.removeAllRanges();sel.addRange(a)}});
/* Kopieren/Ausschneiden innerhalb des Notizblocks nimmt die Fotos mit */
function cp(e,cut){const s=getSelection();if(!s.rangeCount||s.isCollapsed)return;const d=document.createElement('div');d.appendChild(s.getRangeAt(0).cloneContents());
if(!d.querySelector('.ph'))return;e.preventDefault();const v=ser(d);e.clipboardData.setData('text/x-np',v);e.clipboardData.setData('text/plain',v.replace(TOK,'[Foto]'));if(cut)document.execCommand('delete')}
t.addEventListener('copy',e=>cp(e,0));t.addEventListener('cut',e=>cp(e,1));
addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});addEventListener('drop',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});
/* Klick aufs Icon -> Vorschau (kurz verzögert), Doppelklick -> große Ansicht in eigenem Fenster */
const phOf=e=>e.target.closest&&e.target.closest('.ph');let ct=0;
const big=id=>{try{api().np_img_big(id)}catch(x){}};
t.addEventListener('mousedown',e=>{if(phOf(e)&&e.detail>1)e.preventDefault()});
t.addEventListener('click',e=>{const p=phOf(e);if(!p)return;clearTimeout(ct);if(e.detail>1)return;ct=setTimeout(()=>show(p),250)});
t.addEventListener('dblclick',e=>{const p=phOf(e);if(!p)return;e.preventDefault();clearTimeout(ct);big(p.dataset.id)});
async function show(p){cur=p;zReset();let u='';try{u=await api().np_img_get(p.dataset.id)}catch(x){}const i=$('pvi');i.src=u||'';i.alt=u?'':'Foto nicht gefunden';$('pv').classList.add('on')}
function hide(){$('pv').classList.remove('on');cur=null;zReset();t.focus()}
$('pvm').onclick=e=>{if(e.target!==$('pvi'))hide()};$('pvx').onclick=hide;
$('pvi').ondblclick=()=>{if(cur)big(cur.dataset.id)};
/* Strg+Mausrad im Vorschaubild: zoomen zur Mausposition; gezoomt lässt sich das Bild mit der Maus verschieben */
const Z={s:1,x:0,y:0};
function zSet(s,x,y){const i=$('pvi'),w=i.offsetWidth,h=i.offsetHeight;Z.s=Math.min(10,Math.max(1,s));
Z.x=Math.min(0,Math.max(w*(1-Z.s),x));Z.y=Math.min(0,Math.max(h*(1-Z.s),y));if(Z.s==1)Z.x=Z.y=0;
i.style.transform=Z.s==1?'':'translate('+Z.x+'px,'+Z.y+'px) scale('+Z.s+')';i.classList.toggle('zm',Z.s>1)}
const zReset=()=>zSet(1,0,0);
$('pvi').addEventListener('wheel',e=>{if(!e.ctrlKey)return;e.preventDefault();const r=$('pvi').getBoundingClientRect(),
px=e.clientX-(r.left-Z.x),py=e.clientY-(r.top-Z.y),u=(px-Z.x)/Z.s,v=(py-Z.y)/Z.s,s=Z.s*Math.exp(-e.deltaY*.0015);
const n=Math.min(10,Math.max(1,s));zSet(n,px-u*n,py-v*n)},{passive:false});
$('pvi').addEventListener('pointerdown',e=>{if(e.button||Z.s==1)return;e.preventDefault();const i=$('pvi');i.setPointerCapture(e.pointerId);i.classList.add('drag');
const sx=e.clientX-Z.x,sy=e.clientY-Z.y;i.onpointermove=m=>zSet(Z.s,m.clientX-sx,m.clientY-sy);
i.onpointerup=i.onpointercancel=()=>{i.onpointermove=i.onpointerup=i.onpointercancel=null;i.classList.remove('drag')}});
$('pvo').onclick=()=>{if(cur)try{api().np_img_open(cur.dataset.id)}catch(x){}};
$('pvc').onclick=async()=>{if(!cur)return;const b=$('pvc');let ok=false;try{ok=await api().np_img_copy(cur.dataset.id)}catch(x){}b.textContent=ok?'Kopiert ✓':'Fehler';setTimeout(()=>b.textContent='Kopieren',1400)};
$('pvd').onclick=()=>{if(!cur)return;const p=cur;hide();const r=document.createRange();r.selectNode(p);const s=getSelection();s.removeAllRanges();s.addRange(r);document.execCommand('delete')};
$('mn').onclick=()=>{flush();api().np_min()};$('cl').onclick=()=>{flush();api().np_close()};
addEventListener('keydown',e=>{if(e.key!='Escape'||document.body.classList.contains('mini'))return;e.preventDefault();if(cur){hide();return}flush();api().np_min()});
function toEnd(){const r=document.createRange();r.selectNodeContents(t);r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);t.scrollTop=t.scrollHeight}
/* Fenster ziehen (Kopfzeile bzw. Icon); beim Icon zählt ein Klick ohne Bewegung als „öffnen“ */
function drag(el,onClick){el.onpointerdown=e=>{if(e.button)return;e.preventDefault();el.setPointerCapture(e.pointerId);const sx=e.screenX,sy=e.screenY,k=devicePixelRatio||1;let pend=0,last=null,moved=0;try{api().np_drag(0,0,1)}catch(x){}
el.onpointermove=m=>{const dx=Math.round((m.screenX-sx)*k),dy=Math.round((m.screenY-sy)*k);if(Math.abs(dx)+Math.abs(dy)>5)moved=1;last=[dx,dy];if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().np_drag(last[0],last[1],0)}catch(x){}pend=0})}};
el.onpointerup=el.onpointercancel=async ev=>{el.onpointermove=el.onpointerup=el.onpointercancel=null;try{await api().np_drag(last?last[0]:0,last?last[1]:0,2)}catch(x){}if(!moved&&ev.type=='pointerup'&&onClick)onClick()}}}
drag($('dr'));drag($('ic'),()=>api().np_open());
$('rz').onpointerdown=e=>{if(e.button)return;e.preventDefault();const rz=$('rz');rz.setPointerCapture(e.pointerId);const k=devicePixelRatio||1,x0=e.screenX,y0=e.screenY,w0=innerWidth*k,h0=innerHeight*k;let pend=0,last=null;
rz.onpointermove=m=>{last=[Math.max(Math.round(240*k),Math.round(w0+(m.screenX-x0)*k)),Math.max(Math.round(170*k),Math.round(h0+(m.screenY-y0)*k))];if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().np_resize(last[0],last[1])}catch(x){}pend=0})}};
rz.onpointerup=rz.onpointercancel=()=>{rz.onpointermove=rz.onpointerup=rz.onpointercancel=null;try{api().np_resize(-1,-1)}catch(x){}}};
addEventListener('focus',()=>{try{api().np_fg(1)}catch(e){}});addEventListener('blur',()=>{try{api().np_fg(0)}catch(e){}});
function init(){api().np_load().then(v=>{v=v||{};const s=v.text||'';t.innerHTML=toH(s)+(s.endsWith('\n')?'<br>':'');has();__npMode(v.mode=='mini'?'mini':'open');if(v.mode!='mini')setTimeout(()=>{t.focus();toEnd()},50)})}
if(api())init();else addEventListener('pywebviewready',init);
</script></body></html>"""

# Große Ansicht eines Notizblock-Fotos (Doppelklick): eigenes Fenster über den ganzen Bildschirm des Notizblocks
NPBIG_TITLE = "Notizblock-Foto"
NPBIG_HTML = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Notizblock-Foto</title><style>
*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%;overflow:hidden;background:#0b0d1c}
body{display:grid;place-items:center;padding:28px;cursor:zoom-out;font:12px "Segoe UI Variable Text","Segoe UI",sans-serif;color:rgba(255,255,255,.6);
background:radial-gradient(120% 90% at 50% 0%,#1d2046,#0b0d1c 70%)}
img{max-width:100%;max-height:100%;border-radius:12px;box-shadow:0 18px 60px -12px rgba(0,0,0,.8);opacity:0;transform:scale(.97);transition:opacity .18s ease,transform .22s cubic-bezier(.2,.8,.2,1)}
img.on{opacity:1;transform:none}
.h{position:fixed;left:0;right:0;bottom:8px;text-align:center;pointer-events:none}
</style></head><body><img id="i" alt=""><div class="h">Esc oder Klick schließt</div>
<script>
const api=()=>window.pywebview&&window.pywebview.api,i=document.getElementById('i');
const bye=()=>{try{api().np_big_close()}catch(e){}};
addEventListener('keydown',e=>{if(e.key=='Escape'||e.key==' '||e.key=='Enter'){e.preventDefault();bye()}});
addEventListener('click',bye);
function init(){api().np_img_get(__ID__).then(u=>{if(!u){i.alt='Foto nicht gefunden';return}i.onload=()=>i.classList.add('on');i.src=u;try{window.focus()}catch(e){}})}
if(api())init();else addEventListener('pywebviewready',init);
</script></body></html>"""


# ---------- Netz-Browser (🌐 in der SF-Leiste): eigener Browser, der über einen gewählten Netzadapter läuft ----------
# Aufbau: Glas-Fenster wie der Notizblock (pywebview) + darin ein zweites, eigenes WebView2 mit eigenem Profil
# (wb_web\) und --proxy-server auf einen kleinen Proxy hier im Programm. Der Proxy bindet jede Verbindung und jede
# DNS-Abfrage an die IPv4-Adresse des gewählten Adapters -> Windows schickt sie nur über diesen Adapter
# (Strong-Host-Modell). Ist das Netz nicht da (Adapter aus, anderes WLAN, kein Gateway), wird gesperrt statt
# übers normale Netz zu gehen.
WB_TITLE = "Netz-Browser"
WB_FILE = os.path.join(DATA, "browser.json")
WB_HOME = "https://www.google.com/"


def _net_adapters():
    """Alle Netzadapter (IPv4) über GetAdaptersAddresses: {Anzeigename: {up, wlan, ip, gw, dns, desc}}."""
    from ctypes import wintypes as W

    class SA(ctypes.Structure):
        _fields_ = [("fam", ctypes.c_ushort), ("data", ctypes.c_ubyte * 14)]

    class SADDR(ctypes.Structure):
        _fields_ = [("sa", ctypes.POINTER(SA)), ("len", ctypes.c_int)]

    class NODE(ctypes.Structure):  # Unicast/DNS/Gateway: gleicher Anfang (Length, Flags/Reserved, Next, Address)
        pass
    NODE._fields_ = [("Length", W.ULONG), ("Flags", W.DWORD), ("Next", ctypes.POINTER(NODE)), ("Address", SADDR)]

    class AA(ctypes.Structure):
        pass
    AA._fields_ = [("Length", W.ULONG), ("IfIndex", W.DWORD), ("Next", ctypes.POINTER(AA)), ("AdapterName", ctypes.c_char_p),
                   ("Uni", ctypes.POINTER(NODE)), ("Any", ctypes.c_void_p), ("Multi", ctypes.c_void_p), ("Dns", ctypes.POINTER(NODE)),
                   ("DnsSuffix", ctypes.c_wchar_p), ("Description", ctypes.c_wchar_p), ("FriendlyName", ctypes.c_wchar_p),
                   ("Phys", ctypes.c_ubyte * 8), ("PhysLen", W.ULONG), ("Flags", W.ULONG), ("Mtu", W.ULONG), ("IfType", W.DWORD),
                   ("OperStatus", ctypes.c_int), ("Ipv6IfIndex", W.DWORD), ("Zone", W.ULONG * 16), ("Prefix", ctypes.c_void_p),
                   ("TxSpeed", ctypes.c_ulonglong), ("RxSpeed", ctypes.c_ulonglong), ("Wins", ctypes.c_void_p), ("Gw", ctypes.POINTER(NODE))]

    def ips(p):
        out = []
        while p:
            a = p.contents.Address.sa
            if a and a.contents.fam == 2:
                out.append(".".join(str(b) for b in a.contents.data[2:6]))
            p = p.contents.Next
        return out
    fn = ctypes.windll.iphlpapi.GetAdaptersAddresses
    size = W.ULONG(32768)
    for _ in range(3):
        buf = ctypes.create_string_buffer(size.value)
        r = fn(2, 0x80 | 0x2 | 0x4, None, buf, ctypes.byref(size))  # AF_INET, mit Gateways, ohne Any-/Multicast
        if r != 111:  # ERROR_BUFFER_OVERFLOW -> mit neuer Größe nochmal
            break
    if r != 0:
        return {}
    res, p = {}, ctypes.cast(buf, ctypes.POINTER(AA))
    while p:
        a = p.contents
        if a.IfType != 24:  # ohne Loopback
            res[a.FriendlyName] = {"up": a.OperStatus == 1, "wlan": a.IfType == 71, "desc": a.Description or "",
                                   "ip": [i for i in ips(a.Uni) if not i.startswith("169.254.")], "gw": ips(a.Gw), "dns": ips(a.Dns)}
        p = a.Next
    return res


def _netsh(*args):
    try:
        r = subprocess.run(["netsh", "wlan"] + list(args), capture_output=True, timeout=8,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return r.stdout.decode("oem", errors="replace")
    except Exception:
        return ""


def _wlan_ssids():
    """Verbundenes WLAN je Adapter: {Adaptername: SSID}."""
    out, name = {}, None
    for ln in _netsh("show", "interfaces").splitlines():
        k, _s, v = ln.partition(":")
        k, v = k.strip().lower(), v.strip()
        if k == "name":
            name = v
        elif k == "ssid" and name:
            out[name] = v
    return out


def _wlan_profiles():
    """Gespeicherte WLAN-Profile (Netzwerknamen), damit man auch ein gerade nicht verbundenes WLAN wählen kann."""
    out = []
    for ln in _netsh("show", "profiles").splitlines():
        k, _s, v = ln.partition(":")
        if v.strip() and re.search(r"profil", k, re.I) and k.startswith(" "):
            out.append(v.strip())
    return out


def _dns_a(host, servers, src, timeout=2.5):
    """A-Einträge (IPv4) für host über die DNS-Server des gewählten Adapters, Abfrage von dessen Adresse aus."""
    try:
        labels = host.encode("idna").split(b".")
    except Exception:
        labels = host.encode("ascii", "ignore").split(b".")
    q0 = b"\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00" + b"".join(bytes([len(x)]) + x for x in labels if x) + b"\x00\x00\x01\x00\x01"
    for srv in servers:
        qid = os.urandom(2)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.bind((src, 0))
            s.settimeout(timeout)
            s.sendto(qid + q0, (srv, 53))
            d = s.recv(4096)
            if d[:2] != qid or d[3] & 15 not in (0, 3):
                continue
            if d[3] & 15 == 3:
                return [], 60  # NXDOMAIN
            an, pos = int.from_bytes(d[6:8], "big"), 12

            def skip(pos):
                while True:
                    n = d[pos]
                    if n == 0:
                        return pos + 1
                    if n & 0xC0:
                        return pos + 2
                    pos += n + 1
            pos = skip(pos) + 4
            out, ttl = [], 300
            for _ in range(an):
                pos = skip(pos)
                t, ttl1, ln = int.from_bytes(d[pos:pos + 2], "big"), int.from_bytes(d[pos + 4:pos + 8], "big"), int.from_bytes(d[pos + 8:pos + 10], "big")
                pos += 10
                if t == 1 and ln == 4:
                    out.append(".".join(str(b) for b in d[pos:pos + 4]))
                    ttl = min(ttl, ttl1)
                pos += ln
            return out, max(30, min(ttl, 600))
        except Exception:
            continue
        finally:
            s.close()
    raise OSError("DNS-Server des Netzes antworten nicht")


class _WbProxy:
    """Kleiner HTTP-Proxy auf 127.0.0.1 (nur für den Netz-Browser). net() liefert (Quell-IP, DNS-Server) oder einen Fehlertext."""

    def __init__(self, net):
        self.net, self._dns, self._stop = net, {}, False
        self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.srv.bind(("127.0.0.1", 0))
        self.srv.listen(64)
        self.port = self.srv.getsockname()[1]
        threading.Thread(target=self._accept, daemon=True).start()

    def close(self):
        self._stop = True
        try:
            self.srv.close()
        except Exception:
            pass

    def _accept(self):
        while not self._stop:
            try:
                c, _a = self.srv.accept()
            except OSError:
                return
            threading.Thread(target=self._one, args=(c,), daemon=True).start()

    def _resolve(self, host, dns, src):
        if re.fullmatch(r"\d{1,3}(\.\d{1,3}){3}", host):
            return host
        k = (host.lower(), src)
        hit = self._dns.get(k)
        if hit and hit[1] > time.time():
            ips = hit[0]
        else:
            ips, ttl = _dns_a(host, dns, src)
            self._dns[k] = (ips, time.time() + ttl)
        if not ips:
            raise OSError("Adresse nicht gefunden: " + host)
        return ips[0]

    @staticmethod
    def _err(c, msg):
        body = ("<!doctype html><meta charset=utf-8><body style='font:14px Segoe UI;padding:30px;color:#333'>"
                "<h3>Netz-Browser</h3><p>%s</p>" % msg.replace("<", "&lt;")).encode("utf-8")
        try:
            c.sendall(b"HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: "
                      + str(len(body)).encode() + b"\r\n\r\n" + body)
        except OSError:
            pass

    def _one(self, c):
        u = None
        try:
            c.settimeout(30)
            buf = b""
            while b"\r\n\r\n" not in buf:
                d = c.recv(65536)
                if not d or len(buf) > 262144:
                    return
                buf += d
            head, rest = buf.split(b"\r\n\r\n", 1)
            lines = head.split(b"\r\n")
            meth, target, ver = (lines[0].split(b" ") + [b"", b""])[:3]
            n = self.net()
            if isinstance(n, str):
                return self._err(c, n)
            src, dns = n
            if meth == b"CONNECT":
                host, _s, port = target.decode("latin-1").rpartition(":")
                host = host.strip("[]")
            else:
                m = re.match(r"(?i)http://([^/:]+)(?::(\d+))?(/.*)?$", target.decode("latin-1"))
                if not m:
                    return self._err(c, "Ungültige Anfrage")
                host, port = m.group(1), m.group(2) or "80"
                keep = [x for x in lines[1:] if not re.match(rb"(?i)(proxy-|connection:|keep-alive:)", x)]
                head = b"\r\n".join([meth + b" " + (m.group(3) or "/").encode("latin-1") + b" " + ver] + keep + [b"Connection: close"])
            ip = self._resolve(host, dns, src)
            u = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            u.bind((src, 0))  # Quelladresse = gewählter Adapter -> Windows routet nur über ihn
            u.settimeout(15)
            u.connect((ip, int(port)))
            if meth == b"CONNECT":
                c.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                if rest:
                    u.sendall(rest)
            else:
                u.sendall(head + b"\r\n\r\n" + rest)
            self._pipe(c, u)
        except Exception as e:
            self._err(c, "Keine Verbindung über das gewählte Netz: %s" % e)
        finally:
            for s in (c, u):
                try:
                    s and s.close()
                except Exception:
                    pass

    @staticmethod
    def _pipe(a, b):
        import select
        a.settimeout(None)
        b.settimeout(None)
        while True:
            r, _w, _x = select.select([a, b], [], [], 300)
            if not r:
                return
            for s in r:
                d = s.recv(65536)
                if not d:
                    return
                (b if s is a else a).sendall(d)


WB_HTML = r"""<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Netz-Browser</title><style>
/* gleicher Glas-Look wie der Notizblock */
:root{--ac:#8b7bff}
*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%;overflow:hidden;background:#101226}
body{font:13px/1.45 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;color:#fff;user-select:none}
.lq{position:fixed;inset:-30px;filter:url(#lq) blur(26px) saturate(160%);pointer-events:none}
.lq i{position:absolute;border-radius:50%;opacity:.9;animation:fl 12s ease-in-out infinite alternate}
.lq i:nth-child(1){width:75vmax;height:75vmax;left:-28vmax;top:-34vmax;background:var(--ac)}
.lq i:nth-child(2){width:62vmax;height:62vmax;right:-30vmax;top:18%;background:#38e1d0;animation-duration:15s;animation-delay:-4s}
.lq i:nth-child(3){width:58vmax;height:58vmax;left:4%;bottom:-38vmax;background:#ff7ac8;animation-duration:18s;animation-delay:-8s;opacity:.7}
@keyframes fl{to{transform:translate(8%,6%) scale(1.15)}}
.g{position:fixed;inset:0;pointer-events:none;overflow:hidden;background:linear-gradient(140deg,rgba(255,255,255,.26),rgba(255,255,255,.06) 45%,rgba(255,255,255,.12));
box-shadow:inset 0 1px 0 rgba(255,255,255,.65),inset 0 -1px 0 rgba(255,255,255,.15),inset 0 0 0 1px rgba(255,255,255,.22),inset 0 0 40px rgba(255,255,255,.08)}
.g::after{content:"";position:absolute;inset:0;background:radial-gradient(130% 55% at 50% 0%,rgba(255,255,255,.16),rgba(255,255,255,.05) 55%,transparent 80%)}
.pad{position:absolute;inset:0;display:flex;flex-direction:column}
header{display:flex;align-items:center;gap:6px;padding:10px 10px 4px 12px;flex:none}
.dr{flex:1;min-width:0;display:flex;align-items:center;gap:9px;cursor:move}
.tile{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;flex:none;
background:linear-gradient(150deg,rgba(255,255,255,.45),rgba(255,255,255,.1));box-shadow:inset 0 1px 0 rgba(255,255,255,.7),0 4px 12px -5px rgba(0,0,0,.5)}
.tile svg{width:16px;height:16px}
.hd{font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;text-shadow:0 1px 6px rgba(0,0,0,.35);white-space:nowrap}
.net{display:flex;align-items:center;gap:6px;min-width:0;font-size:11px;padding:2px 9px 2px 7px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(16,18,40,.3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.net i{width:8px;height:8px;border-radius:50%;flex:none;background:#ff5d7a;box-shadow:0 0 6px #ff5d7a}.net.ok i{background:#38e1d0;box-shadow:0 0 6px #38e1d0}
.net span{overflow:hidden;text-overflow:ellipsis}
.b{width:28px;height:28px;padding:0;border-radius:50%;display:grid;place-items:center;cursor:pointer;flex:none;color:#fff;
border:1px solid rgba(255,255,255,.3);background:linear-gradient(rgba(255,255,255,.24),rgba(255,255,255,.06));box-shadow:inset 0 1px 0 rgba(255,255,255,.5);transition:transform .15s,background .15s}
.b:hover:not(:disabled){transform:translateY(-1px);background:linear-gradient(rgba(255,255,255,.4),rgba(255,255,255,.14))}.b svg{width:13px;height:13px}
.b:disabled{opacity:.35;cursor:default}
#pin.on{background:linear-gradient(rgba(139,123,255,.85),rgba(139,123,255,.45));border-color:rgba(255,255,255,.55)}
#cl:hover{background:linear-gradient(rgba(255,93,122,.75),rgba(255,93,122,.45));border-color:rgba(255,255,255,.45)}
nav{display:flex;align-items:center;gap:5px;padding:4px 12px 6px;flex:none}
#u{flex:1;min-width:0;height:30px;padding:0 13px;border-radius:999px;outline:none;color:#fff;font:13px "Segoe UI Variable Text","Segoe UI",sans-serif;user-select:text;
border:1px solid rgba(255,255,255,.28);background:rgba(16,18,40,.34);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),inset 0 8px 24px -12px rgba(0,0,0,.45);transition:border-color .2s,background .2s}
#u:focus{border-color:rgba(255,255,255,.6);background:rgba(16,18,40,.5)}#u::placeholder{color:rgba(255,255,255,.55)}
/* Platz für die Webseite: dort liegt das eigene WebView2 (natives Fenster) genau darüber */
#vw{position:relative;flex:1;min-height:0;margin:0 10px 14px;border-radius:6px;background:rgba(16,18,40,.45);border:1px solid rgba(255,255,255,.2)}
#ld{position:absolute;left:12px;right:12px;top:-4px;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,#38e1d0,transparent);background-size:50% 100%;background-repeat:no-repeat;opacity:0;transition:opacity .2s}
body.busy #ld{opacity:1;animation:ld 1.1s linear infinite}@keyframes ld{from{background-position:-60% 0}to{background-position:160% 0}}
#lk{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:24px}
body.blk #lk{display:flex}#lk b{font-size:15px}#lk p{opacity:.8;max-width:340px}
#lk .tile{width:54px;height:54px}#lk .tile svg{width:26px;height:26px}
.rz{position:absolute;right:2px;bottom:2px;width:12px;height:12px;cursor:nwse-resize;opacity:.55;background:linear-gradient(135deg,transparent 50%,#fff 50% 58%,transparent 58% 72%,#fff 72% 80%,transparent 80%)}.rz:hover{opacity:1}
</style></head><body class="blk">
<svg width="0" height="0" style="position:absolute"><filter id="lq"><feTurbulence type="fractalNoise" baseFrequency="0.011 0.018" numOctaves="2" seed="4">
<animate attributeName="baseFrequency" dur="16s" values="0.011 0.018;0.018 0.011;0.011 0.018" repeatCount="indefinite"/></feTurbulence><feDisplacementMap in="SourceGraphic" scale="55"/></filter>
<symbol id="glb" viewBox="0 0 24 24"><g fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></g></symbol>
<symbol id="pn" viewBox="0 0 24 24"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></symbol></svg>
<div class="lq"><i></i><i></i><i></i></div><div class="g"></div>
<div class="pad"><header><div class="dr" id="dr" title="Ziehen = verschieben"><span class="tile"><svg><use href="#glb"/></svg></span><span class="hd">Browser</span>
<span class="net" id="net" title="Netz (Einstellungen im Dashboard)"><i></i><span id="nt">…</span></span></div>
<button class="b" id="pin" title="Immer im Vordergrund" aria-label="Immer im Vordergrund"><svg><use href="#pn"/></svg></button>
<button class="b" id="cl" title="Schließen" aria-label="Schließen"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg></button></header>
<nav><button class="b" id="bk" title="Zurück" disabled><svg viewBox="0 0 12 12"><path d="M7.5 2.5L4 6l3.5 3.5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<button class="b" id="fw" title="Vorwärts" disabled><svg viewBox="0 0 12 12"><path d="M4.5 2.5L8 6 4.5 9.5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<button class="b" id="rl" title="Neu laden (F5)"><svg viewBox="0 0 12 12" id="rli"><path d="M9.6 4.2A4 4 0 1 0 10 7" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M10 1.8v2.8H7.2" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<button class="b" id="hm" title="Startseite"><svg viewBox="0 0 12 12"><path d="M2 6.2L6 2.5l4 3.7V10H7.3V7.5H4.7V10H2z" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg></button>
<input id="u" spellcheck="false" autocomplete="off" placeholder="Adresse oder Suchbegriff"></nav>
<div id="vw"><i id="ld"></i><div id="lk"><span class="tile"><svg><use href="#glb"/></svg></span><b id="lkt">Netz wird geprüft …</b><p id="lkp"></p></div></div>
<i class="rz" id="rz" title="Größe ändern"></i></div>
<script>
const api=()=>window.pywebview&&window.pywebview.api,$=i=>document.getElementById(i);let S={};
/* Platz für die Webseite an Python melden (Bildschirm-Pixel), damit das WebView2 genau darüber liegt */
let lastR='';function rect(){const r=$('vw').getBoundingClientRect(),k=devicePixelRatio||1,a=[Math.round((r.left+1)*k),Math.round((r.top+1)*k),Math.round((r.width-2)*k),Math.round((r.height-2)*k)],s=a.join();
if(s==lastR||!api()||!api().wb_rect)return;lastR=s;try{api().wb_rect(...a)}catch(e){lastR=''}}
new ResizeObserver(rect).observe($('vw'));addEventListener('resize',rect);
window.__wbSet=d=>{S=Object.assign(S,d||{});const B=document.body;
if('url' in d&&document.activeElement!==$('u'))$('u').value=S.url||'';
$('bk').disabled=!S.back;$('fw').disabled=!S.fwd;B.classList.toggle('busy',!!S.busy);
$('rl').title=S.busy?'Laden abbrechen':'Neu laden (F5)';$('rli').innerHTML=S.busy?'<path d="M3 3l6 6M9 3l-6 6" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>':'<path d="M9.6 4.2A4 4 0 1 0 10 7" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/><path d="M10 1.8v2.8H7.2" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
$('pin').classList.toggle('on',!!S.top);$('pin').title=S.top?'Immer im Vordergrund: an (klicken = aus)':'Immer im Vordergrund: aus (klicken = an)';
const n=S.net||{};$('net').classList.toggle('ok',!!n.ok);$('nt').textContent=n.label||'kein Netz gewählt';$('net').title=(n.ok?'Läuft über ':'Gesperrt: ')+(n.label||'-')+(n.ip?' · '+n.ip:'')+' (Netz in den Dashboard-Einstellungen wählen)';
B.classList.toggle('blk',!n.ok);$('lkt').textContent=n.label?(n.label+' – nicht verbunden'):'Kein Netz gewählt';$('lkp').textContent=n.msg||'';rect()};
const go=v=>{v=(v||'').trim();if(v)try{api().wb_nav('go',v)}catch(e){}};
$('u').onkeydown=e=>{if(e.key=='Enter'){e.preventDefault();go($('u').value);$('u').blur()}else if(e.key=='Escape'){$('u').value=S.url||'';$('u').blur()}};
$('u').onfocus=()=>setTimeout(()=>$('u').select(),0);
$('bk').onclick=()=>api().wb_nav('back');$('fw').onclick=()=>api().wb_nav('fwd');$('hm').onclick=()=>api().wb_nav('home');
$('rl').onclick=()=>api().wb_nav(S.busy?'stop':'reload');
$('pin').onclick=()=>api().wb_top(S.top?0:1);$('cl').onclick=()=>api().wb_close();
addEventListener('keydown',e=>{if(e.key=='F5'){e.preventDefault();api().wb_nav('reload')}else if(e.ctrlKey&&(e.key=='l'||e.key=='L')){e.preventDefault();$('u').focus()}});
window.__wbFocusUrl=()=>{try{window.focus()}catch(e){}$('u').focus()};
function drag(el){el.onpointerdown=e=>{if(e.button)return;e.preventDefault();el.setPointerCapture(e.pointerId);const sx=e.screenX,sy=e.screenY,k=devicePixelRatio||1;let pend=0,last=null;try{api().wb_drag(0,0,1)}catch(x){}
el.onpointermove=m=>{last=[Math.round((m.screenX-sx)*k),Math.round((m.screenY-sy)*k)];if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().wb_drag(last[0],last[1],0)}catch(x){}pend=0})}};
el.onpointerup=el.onpointercancel=()=>{el.onpointermove=el.onpointerup=el.onpointercancel=null;try{api().wb_drag(last?last[0]:0,last?last[1]:0,2)}catch(x){}}}}
drag($('dr'));
$('rz').onpointerdown=e=>{if(e.button)return;e.preventDefault();const rz=$('rz');rz.setPointerCapture(e.pointerId);const k=devicePixelRatio||1,x0=e.screenX,y0=e.screenY,w0=innerWidth*k,h0=innerHeight*k;let pend=0,last=null;
rz.onpointermove=m=>{last=[Math.max(Math.round(360*k),Math.round(w0+(m.screenX-x0)*k)),Math.max(Math.round(260*k),Math.round(h0+(m.screenY-y0)*k))];if(!pend){pend=1;requestAnimationFrame(async()=>{try{await api().wb_resize(last[0],last[1])}catch(x){}pend=0})}};
rz.onpointerup=rz.onpointercancel=()=>{rz.onpointermove=rz.onpointerup=rz.onpointercancel=null;try{api().wb_resize(-1,-1)}catch(x){}}};
function init(){api().wb_ready().then(d=>{__wbSet(d||{});rect()})}
if(api())init();else addEventListener('pywebviewready',init);
</script></body></html>"""


# ---------- Anwesenheit: Tastatur/Maus-Leerlauf + Gesichtserkennung per Kamera ----------
AW_IDLE = 10  # erst nach so vielen Sekunden ohne Tastatur/Maus schaut die Kamera nach (sonst bleibt sie aus)


def _idle_s():
    """Sekunden seit der letzten Tastatur-/Mauseingabe (systemweit)."""
    if os.name != "nt":
        return 0
    try:
        from ctypes import wintypes

        class LII(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]
        li = LII(ctypes.sizeof(LII), 0)
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(li)):
            return 0
        return ((ctypes.windll.kernel32.GetTickCount() - li.dwTime) & 0xFFFFFFFF) / 1000
    except Exception:
        return 0


def _facedirs():
    """Ordner, in denen die Gesichtserkennungs-Daten liegen können (in der exe: 'gesicht')."""
    dirs = [os.path.join(BASE, "gesicht"), os.path.join(BASE, "haarcascades"), os.path.join(BASE, "cv2", "data"),
            getattr(getattr(cv2, "data", None), "haarcascades", "")]
    for root, _d, files in os.walk(BASE):
        if any(f.endswith(".onnx") or f.startswith("haarcascade_") for f in files):
            dirs.append(root)
            break
    return [d for d in dirs if d and os.path.isdir(d)]


YUNET = "face_detection_yunet_2023mar.onnx"


def _detector():
    """Liefert eine Funktion frame -> True/False (Gesicht da?).
    OpenCV 5 (und 4.8+): YuNet-Gesichtsdetektor (genauer, auch schräg/seitlich, schlechtes Licht).
    Älteres OpenCV ohne YuNet: klassische Haar-Cascades."""
    dirs = _facedirs()
    model = next((os.path.join(d, YUNET) for d in dirs if os.path.exists(os.path.join(d, YUNET))), "")
    if model and hasattr(cv2, "FaceDetectorYN"):
        st = {"det": None, "size": None}

        def yunet(frame):
            h, w = frame.shape[:2]
            if w > 480:
                frame = cv2.resize(frame, (480, int(h * 480 / w)))
                h, w = frame.shape[:2]
            if st["det"] is None:
                st["det"] = cv2.FaceDetectorYN.create(model, "", (w, h), 0.6, 0.3, 20)
            if st["size"] != (w, h):
                st["det"].setInputSize((w, h))
                st["size"] = (w, h)
            _n, faces = st["det"].detect(frame)
            return faces is not None and len(faces) > 0
        return yunet
    if not hasattr(cv2, "CascadeClassifier"):
        return None
    cas = []
    for name in ("haarcascade_frontalface_default.xml", "haarcascade_frontalface_alt2.xml",
                 "haarcascade_profileface.xml"):
        for d in dirs:
            f = os.path.join(d, name)
            if os.path.exists(f):
                c = cv2.CascadeClassifier(f)
                if not c.empty():
                    cas.append((name, c))
                    break
    return (lambda frame: _face(frame, cas)) if cas else None


def _cam_open(idx):
    try:
        cap = cv2.VideoCapture(int(idx), cv2.CAP_DSHOW) if os.name == "nt" else cv2.VideoCapture(int(idx))
    except Exception:
        return None
    if not cap.isOpened():
        cap.release()
        return None
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
    for _ in range(6):  # erste Bilder sind oft dunkel (Belichtung regelt sich noch ein)
        cap.read()
    return cap


def _face(frame, cas):
    """Sitzt jemand vor der Kamera? Gesicht von vorn oder seitlich (beide Richtungen)."""
    g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    h, w = g.shape[:2]
    if w > 400:
        g = cv2.resize(g, (400, int(h * 400 / w)))
    g = cv2.equalizeHist(g)
    for name, c in cas:
        for img in ((g, cv2.flip(g, 1)) if "profile" in name else (g,)):
            if len(c.detectMultiScale(img, scaleFactor=1.15, minNeighbors=4, minSize=(36, 36))):
                return True
    return False


def _sf_corners(title):
    """Windows 11 die Ecken der Leiste selbst runden lassen (wie bei den Popups) - sauber, ohne dunkle Ränder."""
    if os.name != "nt":
        return
    try:
        for _ in range(50):
            h = _hwnd(title)
            if h:
                ctypes.windll.dwmapi.DwmSetWindowAttribute(h, 33, ctypes.byref(ctypes.c_int(2)), 4)  # DWMWCP_ROUND
                return
            time.sleep(0.1)
    except Exception:
        pass


class Api:
    def __init__(self):
        self._cov, self._mid, self._pins, self._gen = [], None, [], 0
        self._main, self._notes, self._ndata, self._gt, self._quit = None, {}, {}, {}, False
        self._hk_th, self._hk_tid, self._rems, self._rorder, self._rseq = None, 0, {}, [], 0
        self._rpos, self._rlock = {}, threading.Lock()
        self._sf, self._sfdata, self._sft, self._sfsize = None, None, None, None
        self._covered, self._aw, self._aw_th, self._cam = False, {"mode": "aus", "secs": 20, "cam": 0}, None, threading.Lock()

    def version(self):
        return APP_VERSION

    # ---------- Updates aus GitHub (siehe updater.py) ----------
    def _upd(self):
        if not hasattr(self, "_updater"):
            from updater import Updater
            self._updater = Updater(DATA, APP_VERSION, _ssl_ctx())
        return self._updater

    def upd_get(self):
        return self._upd().get()

    def upd_set(self, repo="", token=None, auto=True):
        try:
            return self._upd().set(repo, token, auto)
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def upd_check(self):
        return self._upd().check()

    def upd_install(self):
        return self._upd().install()

    def upd_progress(self):
        return self._upd().progress()

    def load_state(self):
        _splash_close()  # Dashboard-Seite läuft -> Startbildschirm weg
        try:
            with open(STATE, encoding="utf-8") as f:
                j = f.read()
        except OSError:
            return "null"
        try:  # Sicherung des Stands beim Start (state.start.json) - zum Wiederherstellen, falls etwas schiefgeht
            with open(STATE[:-5] + ".start.json", "w", encoding="utf-8") as f:
                f.write(j)
        except OSError:
            pass
        return j

    def save_state(self, j):
        # erst in eine Hilfsdatei schreiben, dann austauschen - wird das Dashboard mitten im Schreiben
        # beendet, bleibt der alte Stand vollständig erhalten statt einer halben Datei
        with _STATE_LOCK:  # Aufrufe aus der Seite kommen in eigenen Threads - nie zwei gleichzeitig schreiben
            tmp = STATE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.write(j)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, STATE)

    def open_window(self, url, title=None):
        """URL im eigenen Fenster öffnen - ist sie schon offen, wird das vorhandene Fenster nach vorn geholt."""
        if not hasattr(self, "_wins"):
            self._wins = {}
        w = self._wins.get(url)
        if w:
            try:
                w.show()
            except Exception:
                pass
            h = None
            try:
                h = int(w.native.Handle.ToInt64())
            except Exception:
                pass
            if h and os.name == "nt":
                try:
                    u = ctypes.windll.user32
                    if u.IsIconic(h):
                        u.ShowWindow(h, 9)  # SW_RESTORE: vorheriger Zustand (maximiert bleibt maximiert)
                    u.SetForegroundWindow(h)
                except Exception:
                    pass
            else:
                try:
                    w.restore()
                except Exception:
                    pass
            return
        w = webview.create_window(title or "Bitdefender GravityZone", url, width=1300, height=850)
        self._wins[url] = w

        def closed(*a):
            if self._wins.get(url) is w:
                del self._wins[url]
        try:
            w.events.closed += closed
        except Exception:
            pass

    def focus_window(self, text):
        """Offenes Fenster suchen, dessen Titel 'text' enthält (z. B. Browser mit der Salesforce-Seite) und nach vorn holen.
        True = gefunden. Beim Browser zählt nur der gerade sichtbare Tab eines Fensters."""
        text = str(text or "").strip().lower()
        if os.name != "nt" or not text:
            return False
        try:
            from ctypes import wintypes as W
            u = ctypes.windll.user32
            found = []
            own = {SF_TITLE.lower(), "admin dashboard", WB_TITLE.lower()}

            @ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
            def cb(h, _):
                if not u.IsWindowVisible(h):
                    return True
                n = u.GetWindowTextLengthW(h)
                if n:
                    b = ctypes.create_unicode_buffer(n + 1)
                    u.GetWindowTextW(h, b, n + 1)
                    t = b.value.lower()
                    if text in t and t not in own and not t.startswith("notiz - "):
                        found.append(h)
                        return False
                return True
            u.EnumWindows(cb, 0)
            if not found:
                return False
            h = found[0]
            if u.IsIconic(h):
                u.ShowWindow(h, 9)  # SW_RESTORE
            u.SetForegroundWindow(h)
            return True
        except Exception:
            return False

    def open_log(self):
        """Öffnet outlook.log im Editor (Fehlersuche)."""
        try:
            if not os.path.exists(LOG):
                open(LOG, "a", encoding="utf-8").close()
            os.startfile(LOG)
        except Exception as e:
            return str(e)

    def open_browser(self, url):
        webbrowser.open(url)

    def toggle_fullscreen(self):
        webview.windows[0].toggle_fullscreen()

    def launch(self, target):
        try:
            os.startfile(target)
        except Exception as e:
            return str(e)

    def check_servers(self, servers):
        with ThreadPoolExecutor(16) as ex:
            return list(ex.map(_check, servers))

    # ---------- IT-Widgets ----------
    def certs(self, items):
        """items: [{n: Name, t: 'cert'|'dom', v: 'host:port' bzw. 'domain.de'}] -> Ablauf (Unix-Zeit) je Eintrag."""
        def one(it):
            v = str((it or {}).get("v") or "").strip()
            out = {"n": str(it.get("n") or v), "t": it.get("t"), "v": v}
            try:
                if it.get("t") == "dom":
                    out["exp"] = _rdap_exp(v.lower().split("/")[0])
                    if out["exp"] is None:
                        out["err"] = "Registry veröffentlicht kein Ablaufdatum"
                else:
                    hp = v.split("://", 1)[-1].split("/", 1)[0]
                    host, port = (hp.rsplit(":", 1) + ["443"])[:2] if hp.count(":") == 1 else (hp, "443")
                    out.update(_cert_info(host, int(port or 443)))
            except Exception as e:
                out["err"] = (str(e) or e.__class__.__name__)[:140]
            return out
        with ThreadPoolExecutor(8) as ex:
            return {"ok": True, "items": list(ex.map(one, items or []))}

    def backup_status(self, hosts="", hours=36):
        """Ergebnisse der Veeam-Jobs aus dem Ereignisprotokoll 'Veeam Backup' der angegebenen Server."""
        if os.name != "nt":
            return {"ok": False, "error": "nur unter Windows"}
        try:
            data = _ps_json(BACKUP_PS, {"BK_HOSTS": str(hosts or ""), "BK_HOURS": str(int(hours or 36))}, 90) or []
            return {"ok": True, "items": data if isinstance(data, list) else [data]}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def ad_status(self, days=3):
        """Gesperrte AD-Konten und Passwörter, die in den nächsten `days` Tagen ablaufen (LDAP, ohne RSAT)."""
        if os.name != "nt":
            return {"ok": False, "error": "nur unter Windows"}
        try:
            d = _ps_json(AD_PS, {"AD_DAYS": str(float(days or 3))}, 60) or {}
            fix = lambda v: [] if v is None else v if isinstance(v, list) else [v]  # noqa: E731
            return {"ok": True, "locked": fix(d.get("locked")), "exp": fix(d.get("exp")), "dom": d.get("dom", "")}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def net_check(self, host, port=0):
        """Name auflösen und per Ping (port=0) oder TCP-Port prüfen. Antwortzeit in ms."""
        host, out = str(host or "").strip(), {"ok": True}
        try:
            out["ip"] = socket.gethostbyname(host)
        except Exception:
            return {"ok": True, "up": False, "err": "Name nicht auflösbar"}
        t = time.time()
        try:
            port = int(port or 0)
            if port:
                socket.create_connection((host, port), timeout=3).close()
                out.update(up=True, ms=round((time.time() - t) * 1000))
            else:
                r = subprocess.run(["ping", "-n", "1", "-w", "1500", host], capture_output=True, timeout=6,
                                   creationflags=0x08000000)
                txt = r.stdout.decode("cp850", "replace")
                import re
                m = re.search(r"(?:Zeit|time)[=<]\s*(\d+)\s*ms", txt, re.I)
                # IPv6-Antworten (z. B. ::1) enthalten kein "TTL" - dann zählt die gemessene Zeit
                out.update(up=r.returncode == 0 and ("TTL" in txt.upper() or bool(m)), ms=int(m.group(1)) if m else None)
        except Exception as e:
            out.update(up=False, err=(str(e) or "keine Antwort")[:100])
        return out

    def news(self, keys):
        """Security-News der gewählten Quellen (heise, bsi, bleep, kev), je Quelle getrennt abgerufen."""
        keys = [k for k in (keys or []) if k in NEWS_SRC]
        res, errs = [], []

        def one(k):
            try:
                return _news_src(k)
            except Exception as e:
                errs.append("%s: %s" % (NEWS_SRC[k][0], (str(e) or e.__class__.__name__)[:80]))
                return []
        with ThreadPoolExecutor(4) as ex:
            for part in ex.map(one, keys):
                res += part
        return {"ok": True, "items": res, "errors": errs}

    def autostart(self, on=None):
        """Autostart mit Windows (nur für den aktuellen Benutzer, HKCU\\...\\Run).
        on=None -> nur abfragen (und einen veralteten Pfad, z. B. nach Verschieben der exe, still korrigieren)."""
        if os.name != "nt":
            return {"ok": False, "error": "nur unter Windows"}
        try:
            import winreg
            cmd = _autostart_cmd()
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_READ | winreg.KEY_SET_VALUE) as k:
                try:
                    cur = winreg.QueryValueEx(k, RUN_NAME)[0]
                except FileNotFoundError:
                    cur = None
                if on is True or (on is None and cur and cur != cmd):
                    winreg.SetValueEx(k, RUN_NAME, 0, winreg.REG_SZ, cmd)
                    cur = cmd
                elif on is False and cur is not None:
                    winreg.DeleteValue(k, RUN_NAME)
                    cur = None
            return {"ok": True, "on": cur is not None}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    # ---------- Outlook ----------
    def ol_stores(self):
        """Alle Postfächer/Datendateien für die Auswahl im Dashboard."""
        return _ol_run(_ol_list)

    def ol_mail(self, store="", n=8, sync=False):
        """Die letzten n Mails aus dem Posteingang des gewählten Postfachs. sync=True -> vorher Senden/Empfangen."""
        return _ol_run(_mail_read, store or "", max(1, min(30, int(n or 8))), bool(sync))

    def ol_cal(self, store="", monday=""):
        """Termine einer Woche (monday = 'YYYY-MM-DD') aus dem gewählten Kalender ('*' = alle Kalender)."""
        return _ol_run(_cal_read, store or "", monday or "")

    def ol_open(self, eid, sid="", start=""):
        """Mail/Termin in Outlook öffnen."""
        r = _ol_run(_ol_open, eid, sid or "", start or "")
        return None if r.get("ok") else r.get("error")

    def ol_body(self, eid, sid="", mark=True):
        """Mail-Inhalt für die Anzeige im Aufgaben-Fenster (markiert sie dabei als gelesen)."""
        return _ol_run(_ol_body, eid, sid or "", bool(mark))

    def ol_att(self, eid, sid="", idx=1):
        """Anhang einer Mail öffnen (wird dafür in einen Temp-Ordner gespeichert)."""
        r = _ol_run(_ol_att, eid, sid or "", int(idx))
        return None if r.get("ok") else r.get("error")

    def ol_meet(self, eid, sid="", resp="accept"):
        """Besprechungsanfrage beantworten: accept / tentative / decline, bzw. abgesagten Termin entfernen: remove."""
        if resp not in ("accept", "tentative", "decline", "remove"):
            return "Unbekannte Antwort"
        r = _ol_run(_ol_meet, eid, sid or "", resp)
        return None if r.get("ok") else r.get("error")

    def ol_mark_read(self, eid, sid=""):
        """Mail als gelesen markieren (Häkchen-Knopf rechts an jeder Mail im Posteingang)."""
        r = _ol_run(_ol_read, eid, sid or "")
        return None if r.get("ok") else r.get("error")

    def attention(self):
        """Neue Mail: Dashboard-Fenster in der Taskleiste blinken lassen (falls es nicht im Vordergrund ist)."""
        if os.name != "nt":
            return
        try:
            import ctypes
            from ctypes import wintypes

            class FI(ctypes.Structure):
                _fields_ = [("cbSize", wintypes.UINT), ("hwnd", wintypes.HWND), ("dwFlags", wintypes.DWORD),
                            ("uCount", wintypes.UINT), ("dwTimeout", wintypes.DWORD)]
            u = ctypes.windll.user32
            u.FindWindowW.restype = wintypes.HWND
            u.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
            h = u.FindWindowW(None, MAIN_TITLE)
            if h:
                u.FlashWindowEx(ctypes.byref(FI(ctypes.sizeof(FI), h, 3 | 12, 5, 0)))
        except Exception:
            pass

    def focus_main(self):
        """Dashboard-Fenster in den Vordergrund holen (z. B. um eine Aufgabe aus der Erinnerung zu bearbeiten)."""
        if os.name != "nt":
            return
        try:
            import ctypes
            u = ctypes.windll.user32
            h = _hwnd(MAIN_TITLE)
            if h:
                if u.IsIconic(h):
                    u.ShowWindow(h, 9)  # SW_RESTORE
                u.SetForegroundWindow(h)
        except Exception:
            pass

    def printers(self, host="", hide=""):
        """Druckerstatus per WMI (Win32_Printer), lokal oder von einem Druckserver."""
        if os.name != "nt":
            return {"ok": False, "error": "nur unter Windows"}
        ps = ("$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
              "$a=@{};if($env:PRN_HOST){$a.ComputerName=$env:PRN_HOST};"
              "$p=@(Get-CimInstance Win32_Printer @a|Select-Object Name,PrinterStatus,ExtendedPrinterStatus,"
              "DetectedErrorState,WorkOffline);ConvertTo-Json -InputObject $p -Compress")
        try:
            r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                               capture_output=True, timeout=45, creationflags=0x08000000,
                               env={**os.environ, "PRN_HOST": (host or "").strip()})
            if r.returncode != 0:
                return {"ok": False, "error": r.stderr.decode("utf-8", "replace")[:300]}
            raw = r.stdout.decode("utf-8-sig", "replace").strip()
            data = json.loads(raw) if raw else []
            if isinstance(data, dict):
                data = [data]
            skip = ["pdf", "onenote", "xps", "fax", "microsoft print", "send to", "snagit"]
            skip += [x.strip().lower() for x in (hide or "").split(",") if x.strip()]
            low_notes = {3: "Papier fast leer", 4: "Kein Papier", 5: "Toner niedrig", 7: "Klappe offen",
                         8: "Papierstau", 10: "Wartung nötig", 11: "Ausgabefach voll"}
            items = []
            for p in data:
                name = str(p.get("Name") or "")
                if not name or any(s in name.lower() for s in skip):
                    continue
                err = p.get("DetectedErrorState")
                offline = (bool(p.get("WorkOffline")) or p.get("PrinterStatus") == 7
                           or p.get("ExtendedPrinterStatus") in (7, 11) or err == 9)
                items.append({"name": name, "offline": offline, "toner": err == 6,
                              "note": low_notes.get(err, "")})
            return {"ok": True, "items": items}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def diskstats(self, targets=None):
        """Belegung von Festplatten/Netzfreigaben. targets: [{n: Name, p: Pfad}] -
        leer = alle Laufwerke dieses PCs inkl. verbundener Netzlaufwerke."""
        import shutil
        from concurrent.futures import wait
        try:
            items = []
            for t in targets or []:
                p = str((t or {}).get("p") or "").strip()
                if p:
                    items.append({"name": str(t.get("n") or "").strip() or p, "path": p,
                                  "remote": p.startswith(("\\\\", "//"))})
            if not items:
                items = _drives()
            for it in items:  # "D:" -> "D:\\", UNC-Freigaben brauchen den Backslash am Ende
                p = it["path"]
                if len(p) == 2 and p[1] == ":":
                    p += "\\"
                if p.startswith("\\\\") and not p.endswith("\\"):
                    p += "\\"
                it["_p"] = p
            if not items:
                return {"ok": True, "items": []}
            ex = ThreadPoolExecutor(max_workers=min(8, len(items)))
            futs = [ex.submit(shutil.disk_usage, it["_p"]) for it in items]
            wait(futs, timeout=6)  # hängende Freigabe blockiert nicht das ganze Widget
            ex.shutdown(wait=False)
            for it, f in zip(items, futs):
                it.pop("_p", None)
                if not f.done():
                    it.update(ok=False, error="keine Antwort")
                elif f.exception():
                    e = f.exception()
                    it.update(ok=False, error=str(getattr(e, "strerror", "") or e)[:80])
                else:
                    u = f.result()
                    it.update(ok=True, total=u.total, used=u.used, free=u.free,
                              pct=round(u.used / u.total * 100, 1) if u.total else 0)
            return {"ok": True, "items": items}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    # ---------- Sperren per Tastenkürzel (funktioniert, egal welches Programm vorne ist) ----------
    def set_hotkey(self, spec="", name="lock"):
        """Systemweites Tastenkürzel. name: 'lock' = Sperren, 'sf' = Salesforce-Leiste auf/zu, 'np' = Notizblock."""
        if os.name != "nt":
            return {"ok": False, "error": "nur unter Windows"}
        import ctypes
        from ctypes import wintypes
        u, k = ctypes.windll.user32, ctypes.windll.kernel32
        if not hasattr(self, "_hks"):
            self._hks = {}
        old = self._hks.pop(name, None)
        if old:  # altes Kürzel freigeben
            u.PostThreadMessageW(old[1], 0x0012, 0, 0)
            old[0].join(1.5)
        fn = {"lock": "__hkLock", "sf": "__hkSf", "pz": "__hkPz"}.get(name, "__hkLock")
        if not str(spec or "").strip():
            return {"ok": True}
        mod, vk = _parse_hk(spec)
        if not mod or not vk:
            return {"ok": False, "error": "Ungültig - Beispiel: Strg+Shift+L"}
        res, ev = {}, threading.Event()

        def loop():
            res["tid"] = k.GetCurrentThreadId()
            res["ok"] = bool(u.RegisterHotKey(None, 1, mod | 0x4000, vk))  # 0x4000 = MOD_NOREPEAT
            ev.set()
            if not res["ok"]:
                return
            msg = wintypes.MSG()
            while u.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                if msg.message == 0x0312:  # WM_HOTKEY
                    if name == "np":  # Notizblock: direkt hier, unabhängig vom Dashboard-Fenster
                        threading.Thread(target=self.np_toggle, daemon=True).start()
                    else:
                        self._js(self._mw(), "window.%s&&%s()" % (fn, fn))
            u.UnregisterHotKey(None, 1)
        th = threading.Thread(target=loop, daemon=True)
        th.start()
        ev.wait(2)
        if res.get("ok"):
            self._hks[name] = (th, res["tid"])
            return {"ok": True}
        return {"ok": False, "error": "%s ist schon von einem anderen Programm belegt" % spec}

    # ---------- Anwesenheit: automatisch sperren, wenn niemand mehr vor dem PC sitzt ----------
    def presence(self, mode="aus", secs=20, cam=0, test=False):
        """mode: 'aus' | 'Kamera' | 'nur Inaktivität'. secs: so lange niemand da (bzw. keine Eingabe) -> Sperre.
        test=True -> Kamera einmal prüfen und melden, ob gerade ein Gesicht erkannt wird."""
        mode = mode if mode in ("Kamera", "nur Inaktivität") else "aus"
        try:
            cam = int(str(cam).strip() or 0)
        except ValueError:
            cam = 0
        self._aw = {"mode": mode, "secs": max(5, int(secs or 20)), "cam": cam}
        if mode != "aus" and not (self._aw_th and self._aw_th.is_alive()):
            self._aw_th = threading.Thread(target=self._aw_loop, daemon=True)
            self._aw_th.start()
        if mode != "Kamera":
            return {"ok": True}
        if cv2 is None:
            return {"ok": False, "error": "OpenCV nicht ladbar (%s) - %s" % (
                _CV_ERR, "exe neu bauen" if getattr(sys, "frozen", False) else "py -m pip install opencv-python-headless")}
        try:
            det = _detector()
        except Exception as e:
            return {"ok": False, "error": "Gesichtserkennung nicht ladbar: %s" % e}
        if not det:
            return {"ok": False, "error": "Gesichtserkennungs-Daten fehlen (Ordner 'gesicht' mit %s) - exe mit build.bat neu bauen "
                                         "(OpenCV %s)" % (YUNET, getattr(cv2, "__version__", "?"))}
        if not test:
            return {"ok": True}
        if not self._cam.acquire(timeout=6):
            return {"ok": True, "face": None}
        try:
            cap = _cam_open(cam)
            if cap is None:
                return {"ok": False, "error": "Kamera %d nicht gefunden oder von einem anderen Programm belegt" % cam}
            seen = False
            for _ in range(8):
                ok, fr = cap.read()
                if ok and det(fr):
                    seen = True
                    break
            cap.release()
            return {"ok": True, "face": seen}
        except Exception as e:
            return {"ok": False, "error": str(e)}
        finally:
            self._cam.release()

    def _aw_loop(self):
        cap, det, last, hold, err = None, None, time.time(), False, ""

        def free():
            nonlocal cap
            if cap is not None:
                try:
                    cap.release()
                except Exception:
                    pass
                cap = None
                self._cam.release()

        while True:
            try:
                c, now = self._aw, time.time()
                idle = _idle_s()
                if c["mode"] == "aus" or self._covered or hold:
                    free()
                    if hold and idle < 2:  # du bist wieder da (Eingabe) -> wieder scharf
                        hold = False
                    last = now
                    time.sleep(1)
                    continue
                if c["mode"] == "nur Inaktivität":
                    free()
                    if idle >= c["secs"]:
                        hold = self._aw_fire("%d s keine Eingabe" % idle)
                    time.sleep(1)
                    continue
                # Kamera-Modus: solange getippt/geklickt wird, bist du da - Kamera bleibt aus
                if idle < AW_IDLE or cv2 is None:
                    free()
                    last = now
                    time.sleep(1)
                    continue
                if det is None:
                    det = _detector() or False
                if not det:
                    time.sleep(5)
                    continue
                if cap is None:
                    if not self._cam.acquire(timeout=1):
                        time.sleep(1)
                        continue
                    cap = _cam_open(c["cam"])
                    if cap is None:  # Kamera belegt (z. B. Teams-Call) -> lieber nicht sperren
                        self._cam.release()
                        if err != "cam":
                            _log("Anwesenheit: Kamera %s nicht verfügbar" % c["cam"])
                        err, last = "cam", now
                        time.sleep(5)
                        continue
                    err = ""
                ok, fr = cap.read()
                if not ok:
                    free()
                    last = now
                    time.sleep(2)
                    continue
                if det(fr):
                    last = now
                elif now - last >= c["secs"]:
                    free()
                    hold = self._aw_fire("%d s kein Gesicht" % (now - last))
                    continue
                time.sleep(0.5)
            except Exception as e:
                _log("Anwesenheit Fehler: %s" % e)
                free()
                time.sleep(5)

    def _aw_fire(self, why):
        _log("Anwesenheit: niemand da (%s) -> Sperre" % why)
        self._js(self._mw(), "window.__awLock&&__awLock()")
        return True

    # ---------- Terminerinnerung ----------
    def ol_upcoming(self, store=""):
        return _ol_run(_cal_upcoming, store or "")

    def reminder_show(self, key, ev):
        if key in self._rems:
            return
        self._rseq += 1
        title = "AdminDashboard-Termin-%d" % self._rseq
        html = REM_HTML.replace("__KEY__", json.dumps(key)).replace("__D__", json.dumps(ev))
        m = _prim()
        # oberhalb des Hauptbildschirms anlegen (unsichtbar) - es fällt dann von oben herein
        kw = dict(width=RW, height=RH, x=m["x"] + m["w"] - RW - 14, y=m["y"] - RH - 60, frameless=True, on_top=True,
                  easy_drag=False, resizable=False, background_color="#101226")
        try:
            w = webview.create_window(title, html=html, js_api=self, focus=False, **kw)  # nimmt dir nicht den Fokus weg
        except TypeError:
            w = webview.create_window(title, html=html, js_api=self, **kw)
        ld = threading.Event()
        try:
            w.events.loaded += lambda *a: ld.set()
        except Exception:
            ld.set()
        self._rems[key] = (w, title, ev, ld)
        self._rorder.insert(0, key)  # neueste Erinnerung oben, die anderen rutschen nach unten
        threading.Thread(target=self._rem_place, args=(key,), daemon=True).start()
        try:
            import winsound
            winsound.PlaySound("SystemNotification", winsound.SND_ALIAS | winsound.SND_ASYNC)
        except Exception:
            pass

    def reminder_close(self, key):
        """Popup von außen schließen (z. B. Augenschutz-Hinweis, wenn die Augenpause startet)."""
        if key in self._rems:
            threading.Thread(target=self.rem_action, args=(key, "auto"), daemon=True).start()

    def win_locked(self):
        """Ist Windows gerade gesperrt (Win+L / Sperrbildschirm)? Dann gibt es keinen Eingabe-Desktop für uns."""
        if os.name != "nt":
            return False
        try:
            from ctypes import wintypes as W
            u = ctypes.windll.user32
            u.OpenInputDesktop.restype = W.HANDLE
            u.OpenInputDesktop.argtypes = [W.DWORD, W.BOOL, W.DWORD]
            u.SwitchDesktop.argtypes = [W.HANDLE]
            u.CloseDesktop.argtypes = [W.HANDLE]
            h = u.OpenInputDesktop(0, False, 0x0100)  # DESKTOP_SWITCHDESKTOP
            if not h:
                return True
            try:
                return not u.SwitchDesktop(h)
            finally:
                u.CloseDesktop(h)
        except Exception:
            return False

    def _rem_layout(self, m, skip=None):
        """Zielposition jedes Popups: oben rechts auf dem Hauptbildschirm, untereinander."""
        out, y = [], None
        for k in list(self._rorder):
            if k == skip or k not in self._rems:
                continue
            h = _hwnd(self._rems[k][1])
            if not h:
                continue
            s = _dpi(h)
            pw, ph, gap = int(RW * s), int(RH * s), int(14 * s)
            y = m["y"] + gap if y is None else y
            out.append((k, h, pw, ph, int(16 * s), m["x"] + m["w"] - pw - gap, y))
            y += ph + int(10 * s)
        return out

    def _rem_place(self, new=None):
        """Neues Popup fällt als ganzes Fenster von oben herein, die vorhandenen rutschen gleichzeitig nach unten."""
        if os.name != "nt":
            return
        with self._rlock:
            m = _prim()
            if new in self._rems:
                h = None
                for i in range(300):  # Fenster-Handle so früh wie möglich holen und sofort wegschneiden
                    h = _hwnd(self._rems[new][1])
                    if h:
                        break
                    time.sleep(0.01)
                if not h:
                    return
                s = _dpi(h)
                pw, ph = int(RW * s), int(RH * s)
                _rem_frame(h, m["x"] + m["w"] - pw - int(14 * s), m["y"] - ph - 4, pw, ph, m["y"], int(16 * s), z=True)
                self._rems[new][3].wait(4)  # Inhalt geladen ...
                time.sleep(0.15)            # ... und gezeichnet
            items = []
            for k, h, pw, ph, r, tx, ty in self._rem_layout(m):
                old = self._rpos.get(k)
                if k == new or old is None:
                    old = (tx, m["y"] - ph - 4)
                    _rem_frame(h, old[0], old[1], pw, ph, m["y"], r, z=True)
                if old != (tx, ty):
                    items.append((h, old[0], old[1], tx, ty, pw, ph, r))
                self._rpos[k] = (tx, ty)
            _rem_anim(items, m["y"], 420 if new else 300)

    def rem_action(self, key, act, mins=0):
        """Knopf im Erinnerungs-Popup: open | snooze | close."""
        it = self._rems.get(key)
        if not it:
            return
        w, title, ev, _ = it
        mail = ev.get("kind") == "mail"
        if act in ("open", "read") and ev.get("id"):
            def work():
                if act == "read":
                    r = _ol_run(_ol_read, ev.get("id", ""), ev.get("sid", ""))
                else:
                    r = _ol_run(_ol_open, ev.get("id", ""), ev.get("sid", ""), ev.get("start", "") if ev.get("rec") else "")
                if mail:  # Dashboard sofort nachziehen (Mail nicht mehr fett) bzw. Fehler anzeigen
                    self._js(self._mw(), "window.__olMarked&&__olMarked(%s,%s,%s)" % (
                        json.dumps(ev.get("id", "")), "true" if r.get("ok") else "false", json.dumps(r.get("error", ""))))
            threading.Thread(target=work, daemon=True).start()
        if act == "inbox":
            threading.Thread(target=lambda: _ol_run(_ol_inbox), daemon=True).start()
        if act == "open" and ev.get("kind") == "task":  # Aufgabe bearbeiten -> Dashboard nach vorn holen
            self.focus_main()
        if os.name == "nt":  # Popup fährt nach oben raus, die anderen rücken gleichzeitig nach
            try:
                with self._rlock:
                    m, items = _prim(), []
                    h, pos = _hwnd(title), self._rpos.get(key)
                    if h and pos:
                        s = _dpi(h)
                        pw, ph = int(RW * s), int(RH * s)
                        items.append((h, pos[0], pos[1], pos[0], m["y"] - ph - 4, pw, ph, int(16 * s)))
                    for k, hh, pw, ph, r, tx, ty in self._rem_layout(m, skip=key):
                        old = self._rpos.get(k)
                        if old and old != (tx, ty):
                            items.append((hh, old[0], old[1], tx, ty, pw, ph, r))
                        self._rpos[k] = (tx, ty)
                    _rem_anim(items, m["y"], 340, "both")
                    if h:
                        _RVIS.pop(h, None)
            except Exception:
                pass
        self._rems.pop(key, None)
        self._rpos.pop(key, None)
        if key in self._rorder:
            self._rorder.remove(key)
        try:
            w.destroy()
        except Exception:
            pass
        self._js(self._mw(), "window.__remDone&&__remDone(%s,%d,%s)" % (json.dumps(key), int(mins if act == "snooze" else 0),
                                                                         json.dumps(act)))

    # ---------- Sticky Notes ----------
    def _mw(self):
        return self._main or webview.windows[0]

    def note_push(self, tid, data):
        """Dashboard -> Notiz: aktueller Inhalt (Titel, Checkliste, Farbe)."""
        self._ndata[tid] = data
        w = self._notes.get(tid)
        if w:
            self._js(w, "window.__ntSet&&__ntSet(%s)" % json.dumps(data))

    def note_ready(self, tid):
        return self._ndata.get(tid)

    def note_painted(self, tid):
        """Notiz meldet: Inhalt ist auf dem Bildschirm gezeichnet -> der Flug darf sichtbar starten."""
        ev = getattr(self, "_npaint", {}).get(tid)
        if ev:
            ev.set()

    def note_ev(self, tid, kind, arg=0):
        """Notiz -> Dashboard: Haken gesetzt, erledigt, bearbeiten, zurück."""
        self._js(self._mw(), "window.__noteEv&&__noteEv(%s,%s,%s)" % (json.dumps(tid), json.dumps(kind), json.dumps(arg)))

    def note_open(self, tid, title="", geo=None, src=None):
        """src = {x, y, w, h}: Bildschirm-Rechteck (echte Pixel, relativ zum Dashboard-Inhalt) der geschrumpften
        Kachel -> die Notiz startet dort klein und fliegt an ihren Platz (bzw. beim ersten Mal nach oben rechts)."""
        w = self._notes.get(tid)
        if w:
            try:
                w.show()
            except Exception:
                pass
            return
        g = geo or {}
        has_pos = g.get("x") is not None and g.get("y") is not None and _on_screen(int(g["x"]), int(g["y"]))
        kw = {"width": int(g.get("w") or 270), "height": int(g.get("h") or 230)}
        if has_pos:
            kw.update(x=int(g["x"]), y=int(g["y"]))
        fly = bool(src) and os.name == "nt"
        d = self._ndata.get(tid) or {}
        c, fg = str(d.get("c") or "#8b7bff"), str(d.get("fg") or "#fff")
        html = NOTE_HTML.replace("__ID__", json.dumps(tid)).replace("__FLY__", "true" if fly else "false") \
                        .replace(":root{--c:#8b7bff;--fg:#fff}", ":root{--c:%s;--fg:%s}" % (c, fg), 1)
        w = webview.create_window("Notiz - %s" % (title or "")[:40], html=html,
                                  js_api=self, frameless=True, easy_drag=False, on_top=True, min_size=(60, 40),
                                  background_color=c if c.startswith("#") and len(c) == 7 else "#2a2a3a", hidden=fly, **kw)
        self._notes[tid] = w
        threading.Thread(target=_set_icon, args=(w.title,), daemon=True).start()
        if fly:
            threading.Thread(target=self._note_fly, args=(tid, w, dict(src), has_pos), daemon=True).start()

        def changed(*a):
            self._geo_later(tid)

        def closed(*a):
            if self._notes.get(tid) is w:
                del self._notes[tid]
                if not self._quit:  # per Alt+F4 o. ä. geschlossen -> Aufgabe zurück ins Dashboard
                    self.note_ev(tid, "close", 0)
        try:
            w.events.moved += changed
            w.events.resized += changed
            w.events.closed += closed
        except Exception:
            pass

    def _note_fly(self, tid, w, src, has_pos):
        """Notiz-Fenster startet klein an der Stelle der Kachel im Dashboard und fliegt in einem Bogen an seinen
        Platz; dort geht es auf und der Inhalt schwingt herein."""
        from ctypes import wintypes as W
        u = ctypes.windll.user32
        u.SetWindowPos.argtypes = [W.HWND, W.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.UINT]
        u.GetWindowRect.argtypes = [W.HWND, ctypes.POINTER(W.RECT)]
        u.ClientToScreen.argtypes = [W.HWND, ctypes.POINTER(W.POINT)]
        done = lambda: self._js(w, "window.__ntArrive&&__ntArrive()")
        try:
            h = None
            for _ in range(300):  # Fenster wird gerade erzeugt
                try:
                    h = int(w.native.Handle.ToInt64())
                except Exception:
                    h = _hwnd(w.title)
                if h:
                    break
                time.sleep(0.01)
            if not h:
                w.show()
                return done()
            r = W.RECT()
            u.GetWindowRect(h, ctypes.byref(r))
            tw, th = r.right - r.left, r.bottom - r.top
            if has_pos:
                tx, ty = r.left, r.top
            else:  # erstes Mal: oben rechts auf dem Hauptbildschirm, weitere Notizen darunter
                m, s = _prim(), _dpi(h)
                k = max(0, len(self._notes) - 1)
                tx = m["x"] + m["w"] - tw - int(24 * s)
                ty = m["y"] + int(24 * s) + (k * (th + int(12 * s))) % max(1, m["h"] - th - int(48 * s))
            # Startpunkt: Kachel-Rechteck im Dashboard -> Bildschirmkoordinaten
            pt = W.POINT(0, 0)
            try:
                mh = int(self._mw().native.Handle.ToInt64())
            except Exception:
                mh = _hwnd(MAIN_TITLE)
            if mh:
                u.ClientToScreen(mh, ctypes.byref(pt))
            sx, sy = pt.x + int(src.get("x", 0)), pt.y + int(src.get("y", 0))
            sw, sh = max(40, int(src.get("w", 120))), max(30, int(src.get("h", 80)))
            flags = 0x0010 | 0x0004  # SWP_NOACTIVATE | SWP_NOZORDER
            # gegen das schwarze Aufblitzen: Fenster erst ganz durchsichtig zeigen, warten bis der Inhalt einmal
            # gezeichnet ist, dann sichtbar machen (die Karte im Dashboard bleibt bis dahin stehen)
            layered = False
            try:
                u.SetWindowLongW(h, -20, u.GetWindowLongW(h, -20) | 0x80000)  # WS_EX_LAYERED
                layered = bool(u.SetLayeredWindowAttributes(h, 0, 0, 2))  # Alpha 0
            except Exception:
                pass
            # Schnappschuss-Flug – Fenster gleich in voller Größe an den Zielplatz (fast unsichtbar), fotografieren,
            # nur das Bild fliegt. Klappt das Foto nicht, geht es mit dem alten Flug weiter.
            if layered:
                u.SetLayeredWindowAttributes(h, 0, 1, 2)  # Alpha 1 statt 0: sonst zeichnet Windows es evtl. nicht
            u.SetWindowPos(h, None, tx, ty, tw, th, flags)
            if not hasattr(self, "_npaint"):
                self._npaint = {}
            ev = self._npaint[tid] = threading.Event()
            w.show()
            u.SetWindowPos(h, W.HWND(-1), tx, ty, tw, th, 0x0010 | 0x0040)  # oben halten + zeigen, ohne Fokus
            t1 = time.time()
            while not ev.is_set() and time.time() - t1 < 0.9:
                self._js(w, "window.__ntPaintReq&&__ntPaintReq()")
                ev.wait(0.06)
            self._npaint.pop(tid, None)
            img = _snap(h) if layered else None
            if img is not None:
                scx, scy, tcx, tcy = sx + sw / 2, sy + sh / 2, tx + tw / 2, ty + th / 2
                arc = min(220, max(60, int(((tcx - scx) ** 2 + (tcy - scy) ** 2) ** .5 * .22)))
                a = _fit([sx, sy, sw, sh], tw, th)  # klein, unverzerrt, auf der Kachel

                def path(k, e):  # gleicher Bogen wie bisher: klein fliegen, am Ziel aufgehen
                    gk = 0.0 if k < .62 else 1 - (1 - (k - .62) / .38) ** 3
                    cx = scx + (tcx - scx) * e
                    cy = scy + (tcy - scy) * e - math.sin(math.pi * e) * arc
                    ww, hh = a[2] + (tw - a[2]) * gk, a[3] + (th - a[3]) * gk
                    return [cx - ww / 2, cy - hh / 2, ww, hh]
                dts = _ghost_run(img, a, [tx, ty, tw, th], 700,
                                 lambda k: 4 * k ** 3 if k < .5 else 1 - (-2 * k + 2) ** 3 / 2, path=path,
                                 at_start=lambda: self._js(self._mw(), "window.__ntFlyGo&&__ntFlyGo(%s)" % json.dumps(tid)),
                                 at_end=lambda: u.SetLayeredWindowAttributes(h, 0, 255, 2))
                _alog("Notiz-Flug", dts)
                return done()
            u.SetWindowPos(h, None, sx, sy, sw, sh, flags)  # alter Flug (Fallback)
            if layered:
                time.sleep(0.03)
                u.SetLayeredWindowAttributes(h, 0, 255, 2)
            self._js(self._mw(), "window.__ntFlyGo&&__ntFlyGo(%s)" % json.dumps(tid))  # Kachel-Kopie im Dashboard weg
            # Flugbahn über die Fenstermitte: von der Kachel-Mitte zur Ziel-Mitte, mit Bogen nach oben
            scx, scy, tcx, tcy = sx + sw / 2, sy + sh / 2, tx + tw / 2, ty + th / 2
            arc = min(220, max(60, int(((tcx - scx) ** 2 + (tcy - scy) ** 2) ** .5 * .22)))
            ms, t0 = 700.0, time.perf_counter()
            while True:
                k = min(1.0, (time.perf_counter() - t0) * 1000 / ms)
                e = 4 * k ** 3 if k < .5 else 1 - (-2 * k + 2) ** 3 / 2  # sanft los, sanft an
                gk = 0.0 if k < .62 else 1 - (1 - (k - .62) / .38) ** 3  # klein fliegen, am Ziel aufgehen
                cx = scx + (tcx - scx) * e
                cy = scy + (tcy - scy) * e - math.sin(math.pi * e) * arc
                ww, hh = round(sw + (tw - sw) * gk), round(sh + (th - sh) * gk)
                u.SetWindowPos(h, None, round(cx - ww / 2), round(cy - hh / 2), ww, hh, flags)
                if k >= 1:
                    break
                _vsync()
            u.SetWindowPos(h, None, tx, ty, tw, th, flags)
        except Exception as ex:
            _log("Notiz-Flug: %s" % ex)
            try:
                w.show()
            except Exception:
                pass
        done()

    def note_close(self, tid):
        w = self._notes.pop(tid, None)
        self._ndata.pop(tid, None)
        if w:
            try:
                w.destroy()
            except Exception:
                pass

    def note_resize(self, tid, width, height):
        w = self._notes.get(tid)
        if w:
            w.resize(int(width), int(height))

    def _geo_later(self, tid):
        t = self._gt.get(tid)
        if t:
            t.cancel()
        t = threading.Timer(0.8, self._geo_send, args=(tid,))
        t.daemon = True
        self._gt[tid] = t
        t.start()

    def _geo_send(self, tid):
        w = self._notes.get(tid)
        if not w:
            return
        try:
            g = {"x": int(w.x), "y": int(w.y), "w": int(w.width), "h": int(w.height)}
        except Exception:
            return
        self._js(self._mw(), "window.__noteGeo&&__noteGeo(%s,%s)" % (json.dumps(tid), json.dumps(g)))

    # ---------- Salesforce-Leiste ----------
    def sf_push(self, data):
        """Dashboard -> Leiste: Buttons, Sperre, Ausrichtung."""
        self._sfdata = data
        if self._sf:
            self._js(self._sf, "window.__sfSet&&__sfSet(%s)" % json.dumps(data))

    def sf_ready(self):
        return self._sfdata

    def sf_ev(self, kind, arg=""):
        """Leiste -> Dashboard: hinzufügen, bearbeiten, sperren, ausrichten, schließen."""
        if kind in ("add", "edit"):
            self._front()  # Dialog erscheint im Dashboard -> nach vorn holen
        self._js(self._mw(), "window.__sfEv&&__sfEv(%s,%s)" % (json.dumps(kind), json.dumps(arg)))

    def sf_open(self, geo=None):
        if self._sf:
            try:
                self._sf.show()
            except Exception:
                pass
            return
        g = geo or {}
        kw = {"width": 320, "height": 40}
        if g.get("x") is not None and g.get("y") is not None and _on_screen(int(g["x"]), int(g["y"])):
            kw.update(x=int(g["x"]), y=int(g["y"]))
        self._sfsize = None
        w = webview.create_window(SF_TITLE, html=SF_HTML, js_api=self, frameless=True, easy_drag=False, on_top=True,
                                  min_size=(30, 30), background_color="#705333", **kw)
        self._sf = w
        threading.Thread(target=_set_icon, args=(SF_TITLE,), daemon=True).start()
        threading.Thread(target=_sf_corners, args=(SF_TITLE,), daemon=True).start()

        def moved(*a):
            if self._sft:
                self._sft.cancel()
            self._sft = threading.Timer(0.8, self._sf_geo)
            self._sft.daemon = True
            self._sft.start()

        def closed(*a):
            if self._sf is w:
                self._sf = None
                if not self._quit:  # per Alt+F4 o. ä. geschlossen -> im Dashboard als "aus" merken
                    self.sf_ev("closed")
        try:
            w.events.moved += moved
            w.events.closed += closed
        except Exception:
            pass

    def _wdrag(self, key, h, dx, dy, phase):
        """Fenster h verschieben: phase 1 = Start (Position merken), 0 = ziehen, 2 = Ende. dx/dy in Bildschirm-Pixeln."""
        from ctypes import wintypes as W
        u = ctypes.windll.user32
        if not hasattr(self, "_dorg"):
            self._dorg = {}
        if phase == 1:
            rc = W.RECT()
            u.GetWindowRect(h, ctypes.byref(rc))
            self._dorg[key] = (h, rc.left, rc.top)
            return
        o = self._dorg.get(key)
        if o:
            u.SetWindowPos(o[0], None, int(o[1] + dx), int(o[2] + dy), 0, 0, 0x0001 | 0x0004 | 0x0010)
        if phase == 2:
            self._dorg.pop(key, None)

    def note_drag(self, tid, dx, dy, phase=0, title=""):
        """Sticky Note verschieben (wie die Salesforce-Leiste). title = aktueller Fenstertitel der Notiz."""
        if os.name != "nt" or tid not in self._notes:
            return
        try:
            h = None
            if phase == 1:
                w = self._notes.get(tid)
                try:  # neueres pywebview: direkter Zugriff auf das Fenster
                    h = int(w.native.Handle.ToInt64())
                except Exception:
                    h = _hwnd(title) if title else None
                if not h:
                    return
            self._wdrag("n:" + str(tid), h, dx, dy, phase)
        except Exception:
            pass

    def sf_drag(self, dx, dy, phase=0):
        """Leiste verschieben: phase 1 = Start (Position merken), 0 = ziehen, 2 = Ende. dx/dy in Bildschirm-Pixeln."""
        if os.name != "nt" or not self._sf:
            return
        try:
            from ctypes import wintypes as W
            u = ctypes.windll.user32
            h = _hwnd(SF_TITLE)
            if not h:
                return
            if phase == 1:
                rc = W.RECT()
                u.GetWindowRect(h, ctypes.byref(rc))
                self._sfo = (rc.left, rc.top)
                return
            o = getattr(self, "_sfo", None)
            if o:
                u.SetWindowPos(h, None, int(o[0] + dx), int(o[1] + dy), 0, 0, 0x0001 | 0x0004 | 0x0010)
            if phase == 2:
                self._sfo = None
        except Exception:
            pass

    def sf_center(self, width=0):
        """Leiste waagerecht in die Mitte des Bildschirms setzen, auf dem sie gerade liegt (Höhe bleibt).
        width = Breite der Leiste ohne die aufgeklappten Zusatz-Buttons (Bildschirm-Pixel)."""
        if os.name != "nt" or not self._sf:
            return
        try:
            from ctypes import wintypes as W

            class MI(ctypes.Structure):
                _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT), ("dwFlags", W.DWORD)]
            u = ctypes.windll.user32
            u.MonitorFromWindow.restype = W.HANDLE
            u.MonitorFromWindow.argtypes = [W.HWND, W.DWORD]
            u.GetMonitorInfoW.argtypes = [W.HANDLE, ctypes.c_void_p]
            h = _hwnd(SF_TITLE)
            if not h:
                return
            rc = W.RECT()
            u.GetWindowRect(h, ctypes.byref(rc))
            mi = MI()
            mi.cbSize = ctypes.sizeof(MI)
            u.GetMonitorInfoW(u.MonitorFromWindow(h, 2), ctypes.byref(mi))  # MONITOR_DEFAULTTONEAREST
            a, pw, ph = mi.rcWork, rc.right - rc.left, rc.bottom - rc.top
            cw = int(width) if width and 0 < int(width) <= pw else pw  # Breite ohne Zusatz-Buttons
            x, y = a.left + (a.right - a.left - cw) // 2, rc.top  # nur waagerecht zentrieren, Höhe bleibt
            u.SetWindowPos(h, None, x, y, 0, 0, 0x0001 | 0x0004 | 0x0010)
        except Exception:
            pass

    def sf_close(self):
        w, self._sf = self._sf, None
        if w:
            try:
                w.destroy()
            except Exception:
                pass

    def sf_fit(self, width, height, dpr=1):
        """Fenster an die Leiste anpassen - wie bei den Sticky Notes, die Leiste füllt das ganze Fenster."""
        w, k = self._sf, float(dpr or 1)
        if not w:
            return
        s = (int(round(width * k)), int(round(height * k)))
        if s != self._sfsize:
            self._sfsize = s
            try:
                w.resize(*s)
            except Exception:
                pass

    def _sf_geo(self):
        w = self._sf
        if not w:
            return
        try:
            g = {"x": int(w.x), "y": int(w.y)}
        except Exception:
            return
        self._js(self._mw(), "window.__sfGeo&&__sfGeo(%s)" % json.dumps(g))

    def _front(self):
        """Dashboard nach vorn holen (bei Minimierung wiederherstellen, maximiert bleibt maximiert)."""
        if os.name != "nt":
            return
        try:
            u = ctypes.windll.user32
            h = _hwnd(getattr(self._mw(), "title", None) or MAIN_TITLE)
            if h:
                if u.IsIconic(h):
                    u.ShowWindow(h, 9)  # SW_RESTORE -> vorheriger Zustand
                u.SetForegroundWindow(h)
        except Exception:
            pass

    def _notes_visible(self, on):
        for w in list(self._notes.values()) + ([self._sf] if self._sf else []) + ([self._wb] if getattr(self, "_wb", None) else []):
            try:
                w.show() if on else w.hide()
            except Exception:
                pass

    # ---------- Notizblock (Strg+Shift+N): immer im Vordergrund, lässt sich zu einem runden Icon am Rand verkleinern ----------
    def _np_state(self):
        if not hasattr(self, "_nps"):
            try:
                with open(NP_FILE, encoding="utf-8") as f:
                    self._nps = json.load(f) or {}
            except (OSError, ValueError):
                self._nps = {}
        return self._nps

    def _np_write(self):
        with _STATE_LOCK:
            tmp = NP_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self._np_state(), f, ensure_ascii=False)
            os.replace(tmp, NP_FILE)

    def np_load(self):
        st = self._np_state()
        self._np_img_cleanup(st.get("text", ""))
        return {"text": st.get("text", ""), "mode": st.get("mode", "open")}

    # Fotos im Notizblock: Datei in np_img\, im Text steht nur [[img:ID]]
    _NP_IMG_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/bmp": "bmp"}

    @staticmethod
    def _np_img_path(iid):
        iid = str(iid or "")
        if not re.fullmatch(r"[\w-]+\.(png|jpg|gif|webp|bmp)", iid):
            return ""
        return os.path.join(NP_IMG, iid)

    def np_img_add(self, data_url):
        """Speichert ein eingefügtes Bild (data:-URL) und gibt seine ID zurück."""
        try:
            head, b64 = str(data_url).split(",", 1)
            ext = self._NP_IMG_EXT.get(head[5:].split(";")[0].lower())
            if not ext:
                return ""
            os.makedirs(NP_IMG, exist_ok=True)
            iid = "%s-%s.%s" % (datetime.now().strftime("%Y%m%d-%H%M%S"), os.urandom(3).hex(), ext)
            with open(os.path.join(NP_IMG, iid), "wb") as f:
                f.write(base64.b64decode(b64))
            return iid
        except Exception:
            return ""

    def np_img_get(self, iid):
        p = self._np_img_path(iid)
        try:
            with open(p, "rb") as f:
                raw = f.read()
        except OSError:
            return ""
        mime = next((m for m, e in self._NP_IMG_EXT.items() if p.endswith("." + e)), "image/png")
        return "data:%s;base64,%s" % (mime, base64.b64encode(raw).decode())

    def np_img_open(self, iid):
        p = self._np_img_path(iid)
        if p and os.path.exists(p):
            os.startfile(p)

    def np_img_big(self, iid):
        """Doppelklick: Foto groß auf dem Bildschirm zeigen, auf dem der Notizblock liegt."""
        if not self._np_img_path(iid):
            return False
        self.np_big_close()
        m = _prim()
        try:
            h = self._np_hwnd()
            if h:
                x, y, w, hh = self._np_rect(h)
                cx, cy = x + w // 2, y + hh // 2
                m = next((k for k in _monitors() if k["x"] <= cx < k["x"] + k["w"] and k["y"] <= cy < k["y"] + k["h"]), m)
        except Exception:
            pass
        w = webview.create_window(NPBIG_TITLE, html=NPBIG_HTML.replace("__ID__", json.dumps(iid)), js_api=self, frameless=True,
                                  easy_drag=False, on_top=True, width=800, height=600, background_color="#0b0d1c", hidden=True)
        self._npbig = w
        hb = None
        for _ in range(300):
            try:
                hb = int(w.native.Handle.ToInt64())
            except Exception:
                hb = None
            if hb:
                break
            time.sleep(0.01)
        if hb:  # echte Pixel, ganzer Monitor
            _u32().SetWindowPos(hb, None, m["x"], m["y"], m["w"], m["h"], 0x0004)
        w.show()
        return True

    def np_big_close(self):
        w, self._npbig = getattr(self, "_npbig", None), None
        if w:
            try:
                w.destroy()
            except Exception:
                pass

    def np_img_copy(self, iid):
        """Bild in die Windows-Zwischenablage (als Bild, nicht als Datei)."""
        p = self._np_img_path(iid)
        if not (p and os.path.exists(p)):
            return False
        ps = ("Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
              "$i=[System.Drawing.Image]::FromFile($env:NP_IMG_FILE);[System.Windows.Forms.Clipboard]::SetImage($i);$i.Dispose()")
        try:
            r = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", ps], env=dict(os.environ, NP_IMG_FILE=p),
                               capture_output=True, timeout=15, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            return r.returncode == 0
        except Exception:
            return False

    @staticmethod
    def _np_img_cleanup(text):
        """Beim Start: Fotos löschen, die nicht mehr im Text vorkommen (im Notizblock gelöscht)."""
        try:
            used = set(re.findall(r"\[\[img:([\w.-]+)\]\]", text or ""))
            for fn in os.listdir(NP_IMG):
                if fn not in used:
                    os.remove(os.path.join(NP_IMG, fn))
        except OSError:
            pass

    def np_save(self, text):
        self._np_state()["text"] = str(text or "")
        self._np_write()

    def _np_hwnd(self):
        w = getattr(self, "_np", None)
        if not w:
            return None
        try:
            return int(w.native.Handle.ToInt64())
        except Exception:
            return _hwnd(NP_TITLE)

    @staticmethod
    def _np_rect(h):
        from ctypes import wintypes as W
        r = W.RECT()
        _u32().GetWindowRect(h, ctypes.byref(r))
        return [r.left, r.top, r.right - r.left, r.bottom - r.top]

    @staticmethod
    def _np_region(h, w=0, hh=0, rad=0):
        """Runde Ecken über Windows 11 (DWM) – geglättet, mit Schatten. Eine eigene Fensterform (SetWindowRgn)
        hat harte, pixelige Kanten und wird deshalb entfernt."""
        try:
            _u32().SetWindowRgn(h, None, True)
            pref = ctypes.c_int(2)  # DWMWCP_ROUND
            ctypes.windll.dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(h), 33, ctypes.byref(pref), 4)
        except Exception:
            pass

    def _np_anim(self, h, a, b, ra, rb, ms=280):
        """Fenster von Rechteck a nach b gleiten lassen (x, y, w, h in Pixeln), Ecken von ra nach rb runden."""
        u, t0 = _u32(), time.perf_counter()
        self._np_region(h)
        while True:  # ein Schritt pro Bildaufbau, Fortschritt nach echter Zeit (gleiche Dauer wie vorher)
            t = min(1.0, (time.perf_counter() - t0) * 1000 / ms)
            e = 1 - (1 - t) ** 3  # ease-out
            x, y, w, hh = [int(round(a[k] + (b[k] - a[k]) * e)) for k in range(4)]
            u.SetWindowPos(h, None, x, y, w, hh, 0x0010 | 0x0004)  # NOACTIVATE | NOZORDER
            if t >= 1:
                break
            _vsync()

    def _np_icon_rect(self, h):
        s, m, st = _dpi(h), _prim(), self._np_state()
        z = int(58 * s)
        ix, iy = st.get("ix"), st.get("iy")
        if ix is None or iy is None or not _on_screen(int(ix) + z // 2, int(iy) + z // 2):
            ix, iy = m["x"] + m["w"] - z - int(12 * s), m["y"] + int(m["h"] * .38)
        return [int(ix), int(iy), z, z]

    @staticmethod
    def _np_geo_ok(g, s):
        """Gespeicherte Größe des offenen Notizblocks plausibel? (nicht etwa versehentlich die Icon-Größe)"""
        return bool(g) and len(g) == 4 and g[2] >= 200 * s and g[3] >= 150 * s

    def _np_open_rect(self, h):
        s, m, g = _dpi(h), _prim(), self._np_state().get("geo")
        if self._np_geo_ok(g, s) and _on_screen(int(g[0]) + 40, int(g[1]) + 20):
            return [int(v) for v in g]
        w, hh = int(380 * s), int(440 * s)
        return [m["x"] + m["w"] - w - int(40 * s), m["y"] + int(80 * s), w, hh]

    def _np_make(self):
        """Fenster einmal (unsichtbar) erzeugen und warten, bis Handle und Seite bereit sind."""
        if getattr(self, "_np", None):
            return self._np_hwnd()
        w = webview.create_window(NP_TITLE, html=NP_HTML, js_api=self, frameless=True, easy_drag=False, on_top=True,
                                  width=380, height=440, min_size=(40, 40), background_color="#171a2c", hidden=True)
        self._np = w

        def closed(*a):
            if getattr(self, "_np", None) is w:
                self._np = None
        try:
            w.events.closed += closed
        except Exception:
            pass
        threading.Thread(target=_set_icon, args=(NP_TITLE,), daemon=True).start()
        h = None
        for _ in range(500):  # die Seite holt sich Text und Zustand beim Laden selbst (np_load)
            h = self._np_hwnd()
            if h:
                break
            time.sleep(0.01)
        return h

    def _np_go(self, mode, focus=True):
        """mode: 'open' | 'mini' (rundes Icon am Rand) | 'closed' (unsichtbar)."""
        lk = self.__dict__.setdefault("_np_lock", threading.Lock())
        if not lk.acquire(blocking=False):  # läuft schon eine Animation
            return
        try:
            if os.name != "nt":
                return
            h = self._np_make()
            if not h:
                return
            w, st, u, s = self._np, self._np_state(), _u32(), _dpi(h)
            vis = bool(u.IsWindowVisible(h))
            cur = self._np_rect(h)
            was = st.get("mode") if vis else "closed"
            if was == "open":
                if self._np_geo_ok(cur, s):
                    st["geo"] = cur
            elif was == "mini":
                st["ix"], st["iy"] = cur[0], cur[1]
            rr = 14 * s  # Eckenradius im geöffneten Zustand
            st["mode"] = mode  # schon jetzt, damit eine gerade ladende Seite den richtigen Zustand bekommt
            if was != mode and self._np_ghost(mode, was, vis, cur, h, w, u, s, focus):
                pass  # Schnappschuss-Animation hat es erledigt
            elif mode == "open":
                b = self._np_open_rect(h)
                if was == "mini":
                    a, ra = cur, cur[2] / 2
                elif was == "open":
                    a, ra = cur, rr
                else:  # aus dem Nichts: klein in der Mitte des Ziels starten und aufgehen
                    z = int(64 * s)
                    a, ra = [b[0] + b[2] // 2 - z // 2, b[1] + b[3] // 2 - z // 2, z, z], z / 2
                self._js(w, "window.__npMode&&__npMode('open')")
                if not vis:
                    u.SetWindowPos(h, None, a[0], a[1], a[2], a[3], 0x0010 | 0x0004)
                    self._np_region(h, a[2], a[3], ra)
                    w.show()
                    u.SetWindowPos(h, None, a[0], a[1], a[2], a[3], 0x0010 | 0x0004)
                self._np_anim(h, a, b, ra, rr)
                if focus:
                    u.SetForegroundWindow(h)
                    self._js(w, "window.__npFocus&&__npFocus()")
            elif mode == "mini":
                b = self._np_icon_rect(h)
                self._js(w, "window.__npMode&&__npMode('mini')")
                if not vis:
                    u.SetWindowPos(h, None, b[0], b[1], b[2], b[3], 0x0010 | 0x0004)
                    self._np_region(h, b[2], b[3], b[2] / 2)
                    w.show()
                    u.SetWindowPos(h, None, b[0], b[1], b[2], b[3], 0x0010 | 0x0004)
                else:
                    self._np_anim(h, cur, b, rr if was == "open" else cur[2] / 2, b[2] / 2, 320)
            elif vis:  # schließen: zur Mitte zusammenziehen, dann ausblenden
                z = int(40 * s)
                c = [cur[0] + cur[2] // 2 - z // 2, cur[1] + cur[3] // 2 - z // 2, z, z]
                self._js(w, "window.__npMode&&__npMode('bye')")
                self._np_anim(h, cur, c, rr if was == "open" else cur[2] / 2, z / 2, 200)
                w.hide()
            st["mode"] = mode
            self._np_write()
        except Exception:
            pass
        finally:
            lk.release()

    def _np_img_get(self):
        """Letzter Schnappschuss des offenen Notizblocks (auch über Neustarts, liegt neben notepad.json)."""
        img = getattr(self, "_np_img", None)
        if img is None:
            try:
                import numpy as np
                img = self._np_img = np.load(os.path.join(DATA, "np_snap.npy"))
            except Exception:
                img = None
        return img

    def _np_img_set(self, img):
        self._np_img = img
        try:
            import numpy as np
            np.save(os.path.join(DATA, "np_snap.npy"), img)
        except Exception:
            pass

    def _np_ghost(self, mode, was, vis, cur, h, w, u, s, focus):
        """Notizblock öffnen/verkleinern/schließen per Schnappschuss (siehe _Ghost): das echte Fenster springt
        unsichtbar an seinen Platz, nur das Bild fliegt. False -> alte Animation benutzen."""
        rad, fl = 8 * s, 0x0010 | 0x0004  # Windows-11-Rundung (DWMWCP_ROUND); NOACTIVATE | NOZORDER
        out3 = lambda k: 1 - (1 - k) ** 3
        if mode == "open" and was in ("mini", "closed"):
            b = self._np_open_rect(h)
            if was == "mini":
                a = cur
            else:  # aus dem Nichts: klein in der Mitte des Ziels
                z = int(64 * s)
                a = [b[0] + b[2] // 2 - z // 2, b[1] + b[3] // 2 - z // 2, z, z]

            def prep():  # echtes Fenster fast unsichtbar (Alpha 1, bei 0 zeichnet Windows evtl. nicht) an den Zielplatz
                _alpha(h, 1)
                self._js(w, "window.__npMode&&__npMode('open')")
                u.SetWindowPos(h, None, b[0], b[1], b[2], b[3], fl)
                if not vis:
                    w.show()
                    u.SetWindowPos(h, None, b[0], b[1], b[2], b[3], fl)
            img, start = self._np_img_get(), prep
            if img is None or img.shape[0] != b[3] or img.shape[1] != b[2]:
                prep()  # kein passendes Bild: erst unsichtbar aufbauen lassen, dann fotografieren
                start = None
                time.sleep(0.18)
                img = _snap(h, rad)
                if img is None:
                    _alpha(h, 255)
                    return True  # ohne Flug: Fenster steht schon richtig
                self._np_img_set(img)
            dts = _ghost_run(img, _fit(a, img.shape[1], img.shape[0]), b, 280, out3,
                             fade=lambda k: 255 * min(1.0, k / .2), at_start=start, at_end=lambda: _alpha(h, 255))
            _alog("Notizblock auf", dts)
            if focus:
                u.SetForegroundWindow(h)
                self._js(w, "window.__npFocus&&__npFocus()")
            return True
        if mode == "mini" and was == "open":
            b = self._np_icon_rect(h)
            img = _snap(h, rad)
            if img is None:
                return False
            self._np_img_set(img)

            def hide():
                _alpha(h, 1)
                self._js(w, "window.__npMode&&__npMode('mini')")
                u.SetWindowPos(h, None, b[0], b[1], b[2], b[3], fl)

            def tick(k):  # letztes Drittel: Bild blendet aus, Icon blendet ein
                if k > .65:
                    _alpha(h, 1 + 254 * (k - .65) / .35)
            dts = _ghost_run(img, cur, _fit(b, img.shape[1], img.shape[0]), 320, out3,
                             fade=lambda k: 255 if k < .65 else 255 * (1 - (k - .65) / .35),
                             at_start=hide, tick=tick, at_end=lambda: _alpha(h, 255))
            _alog("Notizblock verkleinern", dts)
            return True
        if mode == "closed" and vis:
            img = _snap(h, rad)
            if img is None:
                return False
            if was == "open":
                self._np_img_set(img)
            z = int(40 * s)
            c = [cur[0] + cur[2] // 2 - z // 2, cur[1] + cur[3] // 2 - z // 2, z, z]
            dts = _ghost_run(img, cur, _fit(c, img.shape[1], img.shape[0]), 200, out3,
                             fade=lambda k: 255 * (1 - k), at_start=w.hide)
            _alpha(h, 255)  # beim nächsten Öffnen normal sichtbar
            _alog("Notizblock schließen", dts)
            return True
        return False

    def np_toggle(self):
        """Strg+Shift+N: zu/verkleinert -> öffnen; offen, aber im Hintergrund -> nach vorn; offen und vorne -> verkleinern."""
        h, st, u = self._np_hwnd(), self._np_state(), _u32()
        if not h or not u.IsWindowVisible(h) or st.get("mode") != "open":
            return self._np_go("open")
        if getattr(self, "_np_fg", False) or (u.GetForegroundWindow() or 0) & 0xFFFFFFFF == h & 0xFFFFFFFF:
            return self._np_go("mini")
        u.SetForegroundWindow(h)
        self._js(self._np, "window.__npFocus&&__npFocus()")

    def np_fg(self, on):
        """Notizblock meldet, ob er gerade den Fokus hat (zuverlässiger als GetForegroundWindow)."""
        self._np_fg = bool(on)

    def np_open(self):
        self._np_go("open")

    def np_min(self):
        self._np_go("mini")

    def np_close(self):
        self._np_go("closed")

    def np_restore(self):
        """Beim Start: Notizblock so wiederherstellen, wie er beim Beenden war (offen oder als Icon)."""
        m = self._np_state().get("mode")
        if m in ("open", "mini"):
            threading.Thread(target=self._np_go, args=(m, False), daemon=True).start()

    def np_drag(self, dx, dy, phase=0):
        h = self._np_hwnd()
        if not h or os.name != "nt":
            return
        try:
            lk = self.__dict__.setdefault("_np_lock", threading.Lock())
            if lk.locked():  # Öffnen/Verkleinern läuft gerade (Klick aufs Icon) -> nicht dazwischenfunken
                if phase == 2:
                    getattr(self, "_dorg", {}).pop("np", None)
                return
            self._wdrag("np", h, dx, dy, phase)
            if phase == 2:
                r, st = self._np_rect(h), self._np_state()
                if st.get("mode") == "mini":
                    st["ix"], st["iy"] = r[0], r[1]
                elif self._np_geo_ok(r, _dpi(h)):
                    st["geo"] = r
                self._np_write()
        except Exception:
            pass

    def np_resize(self, w, hh):
        h = self._np_hwnd()
        if not h or os.name != "nt":
            return
        try:
            if w > 0:
                _u32().SetWindowPos(h, None, 0, 0, int(w), int(hh), 0x0002 | 0x0004 | 0x0010)  # NOMOVE
                self._np_region(h, int(w), int(hh), 14 * _dpi(h))
            else:  # Ende des Ziehens: Größe merken
                self._np_state()["geo"] = self._np_rect(h)
                self._np_write()
        except Exception:
            pass

    # ---------- Netz-Browser (🌐 in der SF-Leiste) ----------
    def _wb_state(self):
        if not hasattr(self, "_wbs"):
            try:
                with open(WB_FILE, encoding="utf-8") as f:
                    self._wbs = json.load(f) or {}
            except (OSError, ValueError):
                self._wbs = {}
        return self._wbs

    def _wb_write(self):
        with _STATE_LOCK:
            tmp = WB_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self._wb_state(), f, ensure_ascii=False)
            os.replace(tmp, WB_FILE)

    @staticmethod
    def _wb_label(cfg):
        cfg = cfg or {}
        return ("%s · WLAN „%s“" % (cfg["if"], cfg["ssid"])) if cfg.get("ssid") else (cfg.get("if") or "")

    def wb_nets(self):
        """Für die Einstellungen: wählbare Netze (Adapter, bei WLAN je gespeichertem WLAN-Profil) + aktuelle Wahl."""
        try:
            ads = _net_adapters()
        except Exception:
            ads = {}
        ssid, profs = _wlan_ssids(), _wlan_profiles()
        none = "– kein Netz gewählt (Browser gesperrt) –"
        opts, m = [none], {none: None}
        for name, a in sorted(ads.items(), key=lambda x: (not x[1]["up"], x[0].lower())):
            if re.search(r"(?i)wi-fi direct|virtual", a["desc"]):
                continue
            if a["wlan"]:
                for p in sorted(set(profs + ([ssid[name]] if ssid.get(name) else [])), key=str.lower):
                    c = {"if": name, "ssid": p}
                    lb = self._wb_label(c) + (" · verbunden" if ssid.get(name) == p else "")
                    opts.append(lb)
                    m[lb] = c
            elif a["desc"] and not re.search(r"(?i)virtual|hyper-v|vpn|tap-|wan miniport|bluetooth|loopback", a["desc"]):
                c = {"if": name}
                lb = "%s (%s)%s" % (name, a["desc"], " · verbunden" if a["up"] and a["ip"] else " · nicht verbunden")
                opts.append(lb)
                m[lb] = c
        cur = self._wb_state().get("net")
        sel = next((k for k, v in m.items() if v == cur), None)
        if cur and not sel:  # gewählt, aber gerade nicht in der Liste (z. B. Stick abgesteckt)
            sel = self._wb_label(cur) + " · nicht vorhanden"
            opts.append(sel)
            m[sel] = cur
        self._wbmap = m
        return {"opts": opts, "cur": sel or none}

    def wb_set_net(self, label):
        m = getattr(self, "_wbmap", {}) or {}
        if label not in m:
            return False
        self._wb_state()["net"] = m[label]
        self._wb_write()
        self._wbnet = None  # sofort neu prüfen
        self._wb_check(force=True)
        return True

    def _wb_status(self):
        """Ist das gewählte Netz da? -> {ok, label, ip, msg, src, dns}. Zwischengespeichert (Proxy fragt bei jeder Verbindung)."""
        c = getattr(self, "_wbnet", None)
        if c and c[0] > time.time():
            return c[1]
        cfg = self._wb_state().get("net") or {}
        r = {"ok": False, "label": cfg.get("ssid") or cfg.get("if") or "", "ip": "", "msg": ""}
        try:
            if os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"):
                r["msg"] = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ist gesetzt (Test-Modus) – damit würde der Proxy übergangen."
            elif not cfg.get("if"):
                r["msg"] = "Im Dashboard unter ⚙ Einstellungen → „Netz-Browser läuft über“ ein Netz wählen."
            else:
                a = _net_adapters().get(cfg["if"])
                if not a:
                    r["msg"] = "Adapter „%s“ ist nicht vorhanden." % cfg["if"]
                elif not a["up"] or not a["ip"]:
                    r["msg"] = "Adapter „%s“ ist nicht verbunden." % cfg["if"]
                elif not a["gw"]:
                    r["msg"] = "„%s“ hat kein Gateway (kein Internet über dieses Netz)." % cfg["if"]
                else:
                    cur = _wlan_ssids().get(cfg["if"]) if cfg.get("ssid") else None
                    if cfg.get("ssid") and cur != cfg["ssid"]:
                        r["msg"] = ("„%s“ ist gerade mit „%s“ verbunden." % (cfg["if"], cur)) if cur else \
                            ("„%s“ ist mit keinem WLAN verbunden." % cfg["if"])
                    else:
                        r.update(ok=True, ip=a["ip"][0], src=a["ip"][0], dns=a["dns"] or a["gw"])
        except Exception as e:
            r["msg"] = "Netz-Prüfung fehlgeschlagen: %s" % e
        self._wbnet = (time.time() + (4 if r["ok"] else 2), r)
        return r

    def _wb_proxy_net(self):
        s = self._wb_status()
        if not s["ok"]:
            return "Gesperrt: %s" % (s["msg"] or "Netz nicht verbunden")
        return s["src"], s["dns"]

    def _wb_push(self, **d):
        w = getattr(self, "_wb", None)
        if w:
            self._js(w, "window.__wbSet&&__wbSet(%s)" % json.dumps(d))

    @staticmethod
    def _wb_pub(s):
        return {k: s.get(k, "") for k in ("ok", "label", "ip", "msg")}

    def _wb_ui(self, fn):
        """fn im UI-Thread des Browser-Fensters ausführen (WinForms-Steuerelemente nur dort anfassen)."""
        w = getattr(self, "_wb", None)
        if not w:
            return
        try:
            from System import Action
            w.native.Invoke(Action(fn))
        except Exception as e:
            _log("Netz-Browser UI: %s" % e)

    def wb_ready(self):
        st = self._wb_state()
        return {"top": 1 if st.get("top", 1) else 0, "net": self._wb_pub(self._wb_status()), "url": st.get("url") or ""}

    def wb_toggle(self):
        """🌐 in der SF-Leiste: zu -> öffnen; offen -> nach vorn holen."""
        if getattr(self, "_wb", None):
            h = self._wb_hwnd()
            if h:
                u = _u32()
                if u.IsIconic(h):
                    u.ShowWindow(h, 9)
                u.SetForegroundWindow(h)
            return
        threading.Thread(target=self._wb_open, daemon=True).start()

    def _wb_hwnd(self):
        try:
            return int(self._wb.native.Handle.ToInt64())
        except Exception:
            return None

    def _wb_open(self):
        lk = self.__dict__.setdefault("_wb_lock", threading.Lock())
        if os.name != "nt" or not lk.acquire(blocking=False):
            return
        try:
            if getattr(self, "_wb", None):
                return
            st = self._wb_state()
            w = webview.create_window(WB_TITLE, html=WB_HTML, js_api=self, frameless=True, easy_drag=False, on_top=bool(st.get("top", 1)),
                                      width=900, height=640, min_size=(300, 220), background_color="#171a2c", hidden=True)
            self._wb, self._wbv, self._wbr = w, None, None
            threading.Thread(target=_set_icon, args=(WB_TITLE,), daemon=True).start()

            def closed(*a):
                if getattr(self, "_wb", None) is w:
                    self._wb_save_geo()
                    self._wb = self._wbv = None
                    p, self._wbp = getattr(self, "_wbp", None), None
                    p and p.close()
            try:
                w.events.closed += closed
            except Exception:
                pass
            h = None
            for _ in range(500):
                h = self._wb_hwnd()
                if h:
                    break
                time.sleep(0.01)
            if not h:
                return
            s, m, g = _dpi(h), _prim(), st.get("geo")
            if not (g and len(g) == 4 and _on_screen(int(g[0]) + 40, int(g[1]) + 20)):
                ww, hh = int(900 * s), int(640 * s)
                g = [m["x"] + (m["w"] - ww) // 2, m["y"] + (m["h"] - hh) // 2, ww, hh]
            _u32().SetWindowPos(h, None, int(g[0]), int(g[1]), int(g[2]), int(g[3]), 0x0010 | 0x0004)
            self._np_region(h)
            w.show()
            _u32().SetWindowPos(h, None, int(g[0]), int(g[1]), int(g[2]), int(g[3]), 0x0010 | 0x0004)
            if not getattr(self, "_wbp", None):
                self._wbp = _WbProxy(self._wb_proxy_net)
            self._wb_ui(self._wb_attach)
            threading.Thread(target=self._wb_watch, args=(w,), daemon=True).start()
        except Exception as e:
            _log("Netz-Browser öffnen: %s" % e)
        finally:
            lk.release()

    def _wb_attach(self):
        """Im UI-Thread: eigenes WebView2 (eigenes Profil, alles über den Proxy) ins Browser-Fenster setzen."""
        from Microsoft.Web.WebView2.WinForms import WebView2, CoreWebView2CreationProperties
        from System.Drawing import Color
        form, p = self._wb.native, CoreWebView2CreationProperties()
        p.UserDataFolder = os.path.join(DATA, "wb_web")
        p.AdditionalBrowserArguments = ("--disable-features=ElasticOverscroll --proxy-server=http://127.0.0.1:%d "
                                        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp --disable-quic" % self._wbp.port)
        wv = WebView2()
        wv.CreationProperties = p
        wv.DefaultBackgroundColor = Color.White
        wv.Visible = False  # erst zeigen, wenn das Netz da ist
        r = getattr(self, "_wbr", None)
        if r:
            wv.SetBounds(*r)
        form.Controls.Add(wv)
        wv.BringToFront()
        self._wbv, self._wbgo = wv, False

        def state(*a):
            try:
                c = wv.CoreWebView2
                src = str(c.Source)
                if src.startswith("http"):
                    self._wb_state()["url"] = src
                self._wb_push(url="" if src == "about:blank" else src, title=str(c.DocumentTitle or ""),
                              back=bool(c.CanGoBack), fwd=bool(c.CanGoForward))
            except Exception:
                pass

        def ready(sender, args):
            if not args.IsSuccess:
                _log("Netz-Browser WebView2: %s" % args.InitializationException)
                return
            c = wv.CoreWebView2
            se = c.Settings
            se.AreDevToolsEnabled = False
            se.IsStatusBarEnabled = True
            se.IsSwipeNavigationEnabled = False

            def neww(s, a):  # Links mit target=_blank im selben Fenster öffnen
                a.Handled = True
                c.Navigate(a.Uri)
            c.NewWindowRequested += neww
            c.SourceChanged += state
            c.HistoryChanged += state
            c.DocumentTitleChanged += state
            c.NavigationStarting += lambda s, a: self._wb_push(busy=True)
            c.NavigationCompleted += lambda s, a: (self._wb_push(busy=False), state())
            threading.Thread(target=self._wb_check, kwargs={"force": True}, daemon=True).start()

        wv.CoreWebView2InitializationCompleted += ready
        wv.EnsureCoreWebView2Async(None)

    def _wb_check(self, force=False):
        """Netz prüfen; bei Änderung Anzeige anpassen und Webseite zeigen/sperren."""
        if force:
            self._wbnet = None
        s = self._wb_status()
        key = (s["ok"], s["label"], s["ip"], s["msg"])
        if not force and key == getattr(self, "_wbkey", None):
            return
        self._wbkey = key
        self._wb_push(net=self._wb_pub(s))

        def apply():
            wv = getattr(self, "_wbv", None)
            if not wv or wv.CoreWebView2 is None:
                return
            wv.Visible = bool(s["ok"])
            if not s["ok"]:
                try:
                    wv.CoreWebView2.Stop()
                except Exception:
                    pass
            elif not self._wbgo:  # erstes Mal frei: Startseite bzw. letzte Seite laden
                self._wbgo = True
                wv.CoreWebView2.Navigate(self._wb_state().get("url") or WB_HOME)
            else:
                wv.CoreWebView2.Reload()
        self._wb_ui(apply)

    def _wb_watch(self, w):
        while getattr(self, "_wb", None) is w:
            time.sleep(3)
            try:
                self._wb_check()
            except Exception:
                pass

    def wb_rect(self, x, y, ww, hh):
        self._wbr = (int(x), int(y), max(1, int(ww)), max(1, int(hh)))

        def f():
            wv = getattr(self, "_wbv", None)
            if wv:
                wv.SetBounds(*self._wbr)
        self._wb_ui(f)

    def wb_nav(self, kind, arg=""):
        url = None
        if kind == "go":
            v = str(arg or "").strip()
            if re.match(r"(?i)^https?://", v):
                url = v
            elif " " not in v and re.match(r"(?i)^([\w-]+\.)+[a-z]{2,}(:\d+)?(/.*)?$|^\d{1,3}(\.\d{1,3}){3}(:\d+)?(/.*)?$", v):
                url = "https://" + v
            else:
                from urllib.parse import quote_plus
                url = "https://www.google.com/search?q=" + quote_plus(v)
        elif kind == "home":
            url = WB_HOME

        def f():
            wv = getattr(self, "_wbv", None)
            c = wv and wv.CoreWebView2
            if not c:
                return
            if url:
                self._wbgo = True
                c.Navigate(url)
            elif kind == "back" and c.CanGoBack:
                c.GoBack()
            elif kind == "fwd" and c.CanGoForward:
                c.GoForward()
            elif kind == "reload":
                c.Reload()
            elif kind == "stop":
                c.Stop()
            if url or kind != "stop":
                wv.Focus()
        self._wb_ui(f)

    def wb_top(self, on):
        on = bool(on)
        self._wb_state()["top"] = 1 if on else 0
        self._wb_write()
        w = getattr(self, "_wb", None)
        if w:
            try:
                w.on_top = on
            except Exception:
                pass
        self._wb_push(top=1 if on else 0)

    def _wb_save_geo(self):
        h = self._wb_hwnd() if getattr(self, "_wb", None) else None
        try:
            if h and _u32().IsWindowVisible(h) and not _u32().IsIconic(h):
                self._wb_state()["geo"] = self._np_rect(h)
            self._wb_write()
        except Exception:
            pass

    def wb_close(self):
        w = getattr(self, "_wb", None)
        if w:
            self._wb_save_geo()
            try:
                w.destroy()
            except Exception:
                pass

    def wb_drag(self, dx, dy, phase=0):
        h = self._wb_hwnd() if getattr(self, "_wb", None) else None
        if not h or os.name != "nt":
            return
        try:
            self._wdrag("wb", h, dx, dy, phase)
            if phase == 2:
                self._wb_save_geo()
        except Exception:
            pass

    def wb_resize(self, w, hh):
        h = self._wb_hwnd() if getattr(self, "_wb", None) else None
        if not h or os.name != "nt":
            return
        try:
            if w > 0:
                _u32().SetWindowPos(h, None, 0, 0, int(w), int(hh), 0x0002 | 0x0004 | 0x0010)  # NOMOVE
            else:
                self._wb_save_geo()
        except Exception:
            pass

    def quit_notes(self):
        self._quit = True
        self.wb_close()
        for w in list(self._notes.values()) + [r[0] for r in self._rems.values()] + ([self._sf] if self._sf else []) \
                + ([self._np] if getattr(self, "_np", None) else []) \
                + [w for _t, w in (getattr(self, "_cov_w", None) or {}).get("wins", [])]:
            try:
                w.destroy()
            except Exception:
                pass

    def cover_screens(self, on, cfg=None):
        """Pause/Sperre: deckt ALLE Monitore komplett ab (inkl. Taskleiste). Der mittlere Monitor zeigt
        Uhrzeit bzw. PAUSE und das Entsperren - egal, auf welchem Monitor das Dashboard liegt."""
        cfg = dict(cfg or {})
        self._covered = bool(on)  # Pause/Sperre aktiv -> Anwesenheitserkennung (Kamera) ruht
        self._cov_pw = bool(on and (cfg.get("lock") or cfg.get("pw")))  # Passwort nötig -> Fokus festhalten
        if on:
            self._notes_visible(False)  # Sticky Notes + Salesforce-Leiste bei Pause/Sperre ausblenden (sonst lägen sie über der Sperre)
        if not on:
            self._gen += 1
            old, titles = self._cov, [t for t, _m, _md in self._pins]
            self._cov, self._mid, self._pins = [], None, []
            if old:  # Abdeckungen nicht schlagartig schließen: Glows lösen sich auf, dann ausblenden
                threading.Thread(target=self._cov_out, args=(old, titles), daemon=True).start()
            else:
                self._notes_visible(True)
            return
        if self._cov:  # schon abgedeckt -> nur Anzeige auf dem mittleren Monitor aktualisieren
            if self._mid:
                self._js(self._mid, "window.__cvSet&&__cvSet(%s)" % json.dumps(cfg))
            return
        mons = _monitors()
        if not mons:
            return
        mi = _mid_index(mons)
        if cfg.get("eye"):  # Augenschutz: die Augen erscheinen auf dem Hauptmonitor
            mi = next((i for i, m in enumerate(mons) if m["primary"]), mi)
        self._gen += 1
        gen = self._gen
        self._cov_t0 = time.perf_counter()
        fade = os.name == "nt"  # Sperr-/Pausenansicht weich einblenden
        warm =self._cov_take(mons) if fade else None  # vorab geladene Fenster (sofort bereit)
        wins, go = [], []
        # mittleren Monitor zuletzt anlegen, damit er den Fokus (Passwortfeld) bekommt
        for i in sorted(range(len(mons)), key=lambda i: i == mi):
            m, mid = mons[i], i == mi
            if warm:
                title, w = warm[i]
                go.append((w, dict(cfg, mid=mid)))
            else:
                title = "AdminDashboard-Cover-%d-%d" % (gen, i)
                w = webview.create_window(
                    title, html=_cover_html(dict(cfg, mid=mid)), js_api=self, x=m["x"], y=m["y"],
                    width=m["w"], height=m["h"], frameless=True, on_top=True,
                    background_color="#000000" if cfg.get("eye") else "#0c0e1a", hidden=fade)
            self._cov.append(w)
            self._pins.append((title, m, mid))
            wins.append((title, m, w))
            if mid:
                self._mid = w
        if fade:
            threading.Thread(target=self._cov_fade, args=(gen, wins, go), daemon=True).start()
        else:
            threading.Thread(target=self._pin_loop, args=(gen,), daemon=True).start()

    def _cov_warm(self):
        """Abdeckfenster für Pause/Sperre/Augenpause vorab unsichtbar anlegen und laden. Beim Tastendruck müssen
        sie dann nur noch eingestellt und eingeblendet werden, statt erst das ganze Dashboard 3x zu laden."""
        try:
            if os.name != "nt" or self._quit or self._covered or self._cov or getattr(self, "_cov_w", None):
                return
            mons = _monitors()
            if not mons:
                return
            self._wgen = getattr(self, "_wgen", 0) + 1
            wins = []
            for i, m in enumerate(mons):
                title = "AdminDashboard-Cover-W%d-%d" % (self._wgen, i)
                w = webview.create_window(
                    title, html=_cover_html({"warm": 1}), js_api=self, x=m["x"], y=m["y"], width=m["w"],
                    height=m["h"], frameless=True, on_top=True, background_color="#0c0e1a", hidden=True)
                wins.append((title, w))
            self._cov_w = {"mons": [(m["x"], m["y"], m["w"], m["h"]) for m in mons], "wins": wins}
        except Exception as ex:
            _log("Abdeckung vorbereiten: %s" % ex)

    def _cov_take(self, mons):
        """Vorab geladene Abdeckfenster übernehmen – nur, wenn die Monitore noch genauso stehen. Sonst weg damit
        (dann werden wie früher neue Fenster angelegt)."""
        W, self._cov_w = getattr(self, "_cov_w", None), None
        if not W:
            return None
        if W["mons"] == [(m["x"], m["y"], m["w"], m["h"]) for m in mons]:
            return W["wins"]
        for _t, w in W["wins"]:
            try:
                w.destroy()
            except Exception:
                pass
        return None

    def _cov_fade(self, gen, wins, go=()):
        """Sperre/Pause weich einblenden: Fenster unsichtbar (Alpha 1) auf die Monitore legen, dann in ~0,25 s
        voll sichtbar machen. Bei jedem Fehler wird die Abdeckung sofort voll sichtbar (Sicherheit vor Optik).
        go: vorab geladene Fenster mit ihrer Einstellung (Sperre/Pause/Augen, mittlerer Monitor ...)."""
        u = ctypes.windll.user32
        hs = []
        try:
            for w, c in go:  # vorab geladene Seite jetzt als Sperre/Pause/Augenpause aufbauen
                try:
                    w.evaluate_js("window.__cvGo&&__cvGo(%s)" % json.dumps(c))
                except Exception:
                    pass
            t0 = time.time()
            found = {}
            while len(found) < len(wins) and time.time() - t0 < 3:
                for title, m, w in wins:
                    if title not in found:
                        h = _hwnd(title)
                        if h:
                            found[title] = h
                time.sleep(0.003)
            for title, m, w in wins:
                h = found.get(title)
                if h:
                    try:
                        u.SetWindowLongW(h, -20, u.GetWindowLongW(h, -20) | 0x80000)  # WS_EX_LAYERED
                        u.SetLayeredWindowAttributes(h, 0, 1, 2)  # Alpha 1 (bei 0 zeichnet Windows evtl. gar nicht)
                        hs.append(h)
                    except Exception:
                        pass
                    _pin(title, m)
                try:
                    w.show()
                except Exception:
                    pass
            # erst einblenden, wenn alle Abdeckungen ihren Inhalt gezeichnet haben (vorher lief das Einblenden
            # gleichzeitig mit dem Laden von 3 WebView2-Seiten und ruckelte). Höchstens 1 s warten.
            t2, pend = time.time(), [w for _t, _m, w in wins]
            while pend and self._gen == gen and time.time() - t2 < 1.0:
                nxt = []
                for w in pend:
                    try:
                        ok = w.evaluate_js("!!window.__cvReady")
                    except Exception:
                        ok = False
                    if not ok:
                        nxt.append(w)
                pend = nxt
                if pend:
                    time.sleep(0.03)
            _alog("Sperre bereit nach %d ms%s" % ((time.time() - t2) * 1000, " (Zeitlimit)" if pend else ""), [])
            t1 = time.time()
            while self._gen == gen:
                k = min(1.0, (time.time() - t1) / 0.25)
                a = int(255 * (1 - (1 - k) ** 2))
                for h in hs:
                    u.SetLayeredWindowAttributes(h, 0, a, 2)
                if k >= 1:
                    break
                _vsync()
            _alog("Sperre voll sichtbar nach %d ms (%s)" % ((time.perf_counter() - getattr(self, "_cov_t0", 0)) * 1000,
                                                             "vorab geladen" if go else "neu geladen"), [])
        except Exception as ex:
            _log("Sperre einblenden: %s" % ex)
        for h in hs:
            try:
                u.SetLayeredWindowAttributes(h, 0, 255, 2)
            except Exception:
                pass
        for title, m, w in wins:
            try:
                w.show()
            except Exception:
                pass
        # erst jetzt (Abdeckung voll sichtbar) schaltet das Dashboard dahinter auf Pause um
        self._js(self._mw(), "window.__covIn&&__covIn()")
        if self._gen == gen:
            self._pin_loop(gen)

    def _cov_out(self, wins, titles):
        """Entsperren: in jedem Abdeckfenster lösen sich die Ambient-Glows auf (Animation im Fenster), danach
        blendet das ganze Fenster weich aus und wird geschlossen."""
        for w in wins:
            self._js(w, "window.__cvOut&&__cvOut()")
        time.sleep(0.6)
        if os.name == "nt":
            try:
                u = ctypes.windll.user32
                hs = [h for h in (_hwnd(t) for t in titles) if h]
                for h in hs:  # Fenster durchsichtig machbar machen (WS_EX_LAYERED)
                    u.SetWindowLongW(h, -20, u.GetWindowLongW(h, -20) | 0x80000)
                t0 = time.perf_counter()
                while True:  # ~0,18 s wie vorher, aber ein Schritt pro Bildaufbau
                    k = min(1.0, (time.perf_counter() - t0) / 0.18)
                    for h in hs:
                        u.SetLayeredWindowAttributes(h, 0, int(255 * (1 - k)), 2)  # LWA_ALPHA
                    if k >= 1:
                        break
                    _vsync()
            except Exception:
                pass
        for w in wins:
            try:
                w.destroy()
            except Exception:
                pass
        if not self._covered:  # inzwischen nicht wieder gesperrt -> Notizen/Leiste zurück
            self._notes_visible(True)
        t = threading.Timer(1.5, self._cov_warm)  # frische Abdeckfenster für das nächste Mal bereitlegen
        t.daemon = True
        t.start()

    def _pin_loop(self, gen):
        """Hält die Abdeckungen über der Taskleiste (Windows holt sie sonst gern wieder nach vorn) und sorgt bei
        Sperre/Passwort dafür, dass die Tastatur IMMER im Passwortfeld landet - nicht in einem Fenster dahinter."""
        t0, focused, nxt = time.time(), False, 0.0
        while self._gen == gen and self._cov:
            now = time.time()
            if now >= nxt:  # Abdeckungen oben halten
                for title, m, mid in list(self._pins):
                    _pin(title, m)
                nxt = now + (0.4 if now - t0 < 4 else 2)
            mid_title = next((t for t, _m, md in self._pins if md), None)
            if mid_title and (not focused or getattr(self, "_cov_pw", False)):
                h = _hwnd(mid_title)
                if h and not _is_front(h, [t for t, _m, _md in self._pins]):
                    if _force_front(h):
                        focused = True
                        if self._mid:  # Fenster ist vorn -> Cursor ins Passwortfeld
                            self._js(self._mid, "window.__cvFocus&&__cvFocus()")
                elif h:
                    focused = True
            time.sleep(0.3)

    def _js(self, w, code):
        threading.Thread(target=lambda: self._safe_eval(w, code), daemon=True).start()

    @staticmethod
    def _safe_eval(w, code):
        try:
            w.evaluate_js(code)
        except Exception:
            pass

    def cover_unlock(self, pw=""):
        """Entsperren vom mittleren Monitor -> Passwort prüft das Dashboard-Fenster."""
        self._js(webview.windows[0], "window.__covUnlock&&__covUnlock(%s)" % json.dumps(pw or ""))

    def cover_try(self, pw=""):
        """Jede Eingabe im Passwortfeld: stimmt das Passwort, sofort entsperren (ohne Enter, ohne Schütteln)."""
        self._js(webview.windows[0], "window.__covTry&&__covTry(%s)" % json.dumps(pw or ""))

    def cover_bad(self):
        """Falsches Passwort -> Eingabefeld auf dem mittleren Monitor schütteln."""
        if self._mid:
            self._js(self._mid, "window.__cvBad&&__cvBad()")


def _app_id():
    """Nur beim Start als Skript: eigene App-ID, damit Windows das Fenster nicht unter Python einsortiert.
    Die exe braucht das nicht - dort würde eine eigene ID das Anheften an die Taskleiste stören (falsches Icon)."""
    if os.name == "nt" and not getattr(sys, "frozen", False):
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Leander.AdminDashboardReact")
        except Exception:
            pass


def _set_icon(title):
    """App-Icon (app.ico) in Titelleiste, Taskleiste und Alt+Tab setzen."""
    if os.name != "nt" or not os.path.exists(ICON):
        return
    try:
        from ctypes import wintypes as W
        u = ctypes.windll.user32
        u.LoadImageW.restype = W.HANDLE
        u.LoadImageW.argtypes = [W.HINSTANCE, W.LPCWSTR, W.UINT, ctypes.c_int, ctypes.c_int, W.UINT]
        u.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
        h = None
        for _ in range(100):
            h = _hwnd(title)
            if h:
                break
            time.sleep(0.1)
        if not h:
            return
        scl = getattr(u, "SetClassLongPtrW", None) or u.SetClassLongW  # 32-bit-Python kennt nur SetClassLongW
        scl.argtypes = [W.HWND, ctypes.c_int, ctypes.c_void_p]
        sc = _dpi(h)
        big = u.LoadImageW(None, ICON, 1, int(32 * sc), int(32 * sc), 0x0010)  # IMAGE_ICON, LR_LOADFROMFILE
        small = u.LoadImageW(None, ICON, 1, int(16 * sc), int(16 * sc), 0x0010)
        # zweimal: WinForms setzt sein eigenes Icon kurz nach dem Anzeigen noch einmal
        for _ in range(2):
            if big:
                u.SendMessageW(h, 0x0080, 1, big)      # WM_SETICON, ICON_BIG -> Taskleiste, Alt+Tab
                scl(h, -14, big)        # GCLP_HICON
            if small:
                u.SendMessageW(h, 0x0080, 0, small)    # ICON_SMALL -> Titelleiste
                scl(h, -34, small)      # GCLP_HICONSM
            time.sleep(1.5)
    except Exception:
        pass


def _single_instance():
    """Nur ein Dashboard gleichzeitig: läuft schon eins, wird es nach vorn geholt und dieser Start beendet sich.
    Der Mutex bleibt bis zum Programmende bestehen (Windows gibt ihn beim Beenden selbst frei)."""
    if os.name != "nt":
        return True
    try:
        k, u = ctypes.windll.kernel32, ctypes.windll.user32
        k.CreateMutexW.restype = ctypes.c_void_p
        globals()["_MUTEX"] = k.CreateMutexW(None, False, "AdminDashboardReact-EinzigeInstanz")
        if k.GetLastError() != 183:  # ERROR_ALREADY_EXISTS
            return True
        h = _hwnd(MAIN_TITLE)
        if h:
            u.AllowSetForegroundWindow(-1)
            if u.IsIconic(h):
                u.ShowWindow(h, 9)  # SW_RESTORE
            u.SetForegroundWindow(h)
        return False
    except Exception:
        return True


def _fresh_web_cache():
    """Nach einem Update lieferte WebView2 die alte dashboard.html aus seinem HTTP-Cache aus.
    Hat sich dashboard.html geändert (Version/Größe/Zeitstempel), wird deshalb nur der Browser-Cache
    geleert - Local Storage, Cookies und alle Daten in %APPDATA%\\AdminDashboard bleiben unberührt."""
    try:
        import shutil
        st = os.stat(DASHBOARD)
        key = "%s|%d|%d" % (APP_VERSION, st.st_size, int(st.st_mtime))
        mark = os.path.join(DATA, "web_cache.key")
        try:
            with open(mark, encoding="utf-8") as f:
                if f.read().strip() == key:
                    return
        except OSError:
            pass
        prof = os.path.join(DATA, "web", "EBWebView", "Default")
        for sub in ("Cache", "Code Cache"):
            shutil.rmtree(os.path.join(prof, sub), ignore_errors=True)
        os.makedirs(DATA, exist_ok=True)
        with open(mark, "w", encoding="utf-8") as f:
            f.write(key)
    except Exception:
        pass


if __name__ == "__main__":
    if not _single_instance():
        _splash_close()
        sys.exit(0)
    _app_id()
    _fresh_web_cache()
    API = Api()
    API._main = webview.create_window(MAIN_TITLE, DASHBOARD, js_api=API, width=1500, height=950,
                                      min_size=(1000, 700), maximized=True, background_color="#0c0e1a")
    _splash_progress(55)
    try:  # Dashboard zu -> Notizen mit schließen, aber gemerkt lassen (öffnen beim nächsten Start wieder)
        API._main.events.closing += lambda *a: API.quit_notes()
    except Exception:
        pass
    try:  # Startbildschirm schließen, sobald die Seite geladen ist (spätestens nach 25 s)
        API._main.events.loaded += lambda *a: _splash_close()
    except Exception:
        pass
    try:  # Abdeckfenster für Pause/Sperre ein paar Sekunden nach dem Start unsichtbar vorbereiten
        def _warm_later(*a):
            t = threading.Timer(8, API._cov_warm)
            t.daemon = True
            t.start()
        API._main.events.loaded += _warm_later
    except Exception:
        pass
    _st = threading.Timer(25, _splash_close)
    _st.daemon = True
    _st.start()
    threading.Thread(target=_set_icon, args=(MAIN_TITLE,), daemon=True).start()
    try:  # icon= kennt erst neueres pywebview
        webview.start(private_mode=False, http_port=HTTP_PORT, storage_path=os.path.join(DATA, "web"), icon=ICON if os.path.exists(ICON) else None)
    except TypeError:
        webview.start(private_mode=False, http_port=HTTP_PORT, storage_path=os.path.join(DATA, "web"))
