"""Updates aus dem öffentlichen GitHub-Repository (Vorbild: mortel / Tauri-Updater).

Ablauf: In GitHub startet man Actions → „Release“ → Run workflow. Der Workflow baut den Installer, signiert ihn und
legt ein Release vX.Y.Z mit dem Installer und einer latest.json an. Das Dashboard liest
  https://github.com/<REPO>/releases/latest/download/latest.json
(ohne Token, das Repository ist öffentlich), vergleicht die Version, lädt den Installer, prüft Prüfsumme und
Signatur und startet ihn dann „passiv“ (Fortschrittsfenster, keine Fragen). Der Installer beendet das Dashboard,
ersetzt die Programmdateien und startet es neu. Benutzerdaten in %APPDATA% bleiben erhalten.

Signatur: Ed25519 über "<version>\\n<sha256 des Installers>". Den geheimen Schlüssel kennt nur der Workflow
(Repository-Secret UPDATE_SIGNING_KEY), der öffentliche steht hier in PUBKEY. Ein Installer, der nicht dazu passt,
wird nie gestartet – auch nicht, wenn jemand das Release austauscht.
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request

import ed25519

REPO = "leanderhertle/admin-dashboard"
LATEST = "https://github.com/%s/releases/latest/download/latest.json" % REPO
PUBKEY = "2q2HCo+BJgM7L/0mGFRsF5TwOkaaJCU/t92T0jOqyyw="
PLATFORM = "windows-x86_64"
NAME_RE = re.compile(r"^AdminDashboardReact-Setup-[\w.-]+\.exe$", re.I)
URL_RE = re.compile(r"^https://github\.com/%s/releases/download/[^?#]+$" % re.escape(REPO))


def _vt(v: str):
    """'v6.0.12' -> (6, 0, 12); Zusätze wie '-dev' werden ignoriert."""
    nums = re.findall(r"\d+", (v or "").split("-")[0])
    return tuple(int(x) for x in (nums + ["0", "0", "0"])[:3])


def signed_message(version: str, sha256_hex: str) -> bytes:
    return ("%s\n%s" % (version, sha256_hex.lower())).encode("utf-8")


def verify(version: str, sha256_hex: str, sig_b64: str, pubkey_b64: str = PUBKEY) -> bool:
    try:
        return ed25519.verify(base64.b64decode(pubkey_b64), signed_message(version, sha256_hex),
                              base64.b64decode(sig_b64))
    except Exception:
        return False


class Updater:
    def __init__(self, data_dir, version, ssl_ctx):
        self.file = os.path.join(data_dir, "update.json")
        self.version = version
        self.ssl_ctx = ssl_ctx
        self.prog = {"state": "idle", "done": 0, "total": 0, "error": ""}
        self._latest = None
        self._lock = threading.Lock()

    # ---------- Einstellungen ----------
    def _load(self):
        try:
            with open(self.file, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}

    def get(self):
        return {"auto": self._load().get("auto", True), "version": self.version, "repo": REPO,
                "frozen": bool(getattr(sys, "frozen", False))}

    def set(self, auto=True):
        c = self._load()
        c.pop("repo", None)   # Reste der früheren privaten Variante (Token) entfernen
        c.pop("token", None)
        c["auto"] = bool(auto)
        tmp = self.file + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(c, f)
        os.replace(tmp, self.file)
        return {"ok": True, **self.get()}

    # ---------- GitHub ----------
    def _open(self, url):
        h = {"User-Agent": "AdminDashboard-Updater", "Cache-Control": "no-cache"}
        opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=self.ssl_ctx))
        return opener.open(urllib.request.Request(url, headers=h), timeout=30)

    def check(self):
        try:
            with self._open(LATEST) as r:
                j = json.loads(r.read(256 * 1024).decode("utf-8"))
        except urllib.error.HTTPError as e:
            msg = "Noch kein Release veröffentlicht" if e.code == 404 else "GitHub-Fehler %s" % e.code
            return {"ok": False, "error": msg}
        except Exception as e:
            return {"ok": False, "error": "Keine Verbindung zu GitHub (%s)" % e}
        latest = str(j.get("version") or "").lstrip("vV")
        p = (j.get("platforms") or {}).get(PLATFORM) or {}
        asset = None
        if p.get("url") and p.get("sha256") and p.get("signature"):
            name = p["url"].rsplit("/", 1)[-1]
            if URL_RE.match(p["url"]) and NAME_RE.match(name):
                asset = {"url": p["url"], "name": name, "size": int(p.get("size") or 0),
                         "sha256": p["sha256"].lower(), "signature": p["signature"]}
        info = {"ok": True, "current": self.version, "latest": latest, "newer": _vt(latest) > _vt(self.version),
                "notes": j.get("notes") or [], "date": j.get("pub_date", ""), "asset": asset}
        self._latest = info
        return info

    # ---------- Herunterladen, prüfen, installieren ----------
    def install(self):
        if not getattr(sys, "frozen", False):
            return {"ok": False, "error": "Installieren geht nur in der installierten App (nicht beim Start als Skript)"}
        info = self._latest or self.check()
        if not info.get("ok"):
            return info
        if not info.get("newer"):
            return {"ok": False, "error": "Schon aktuell"}
        if not info.get("asset"):
            return {"ok": False, "error": "Im Release fehlt der Installer oder seine Signatur"}
        with self._lock:
            if self.prog["state"] in ("download", "verify", "install"):
                return {"ok": True}
            self.prog = {"state": "download", "done": 0, "total": info["asset"]["size"], "error": ""}
        threading.Thread(target=self._download_and_run, args=(info,), daemon=True).start()
        return {"ok": True}

    def progress(self):
        return dict(self.prog)

    def _download_and_run(self, info):
        a = info["asset"]
        path = os.path.join(tempfile.gettempdir(), a["name"])
        try:
            h = hashlib.sha256()
            with self._open(a["url"]) as r, open(path + ".part", "wb") as f:
                while True:
                    chunk = r.read(256 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
                    h.update(chunk)
                    self.prog["done"] += len(chunk)
            self.prog["state"] = "verify"
            if a["size"] and os.path.getsize(path + ".part") != a["size"]:
                raise OSError("Download unvollständig")
            if h.hexdigest() != a["sha256"]:
                raise OSError("Prüfsumme stimmt nicht – Update wird nicht installiert")
            if not verify(info["latest"], a["sha256"], a["signature"]):
                raise OSError("Signatur ungültig – Update wird nicht installiert")
            os.replace(path + ".part", path)
            self.prog["state"] = "install"
            # passiv: Fortschrittsfenster, keine Fragen; der Installer beendet das Dashboard und startet es neu
            subprocess.Popen([path, "/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"],
                             creationflags=0x00000008 | 0x00000200)  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        except Exception as e:
            try:
                os.remove(path + ".part")
            except OSError:
                pass
            self.prog = {"state": "error", "done": 0, "total": 0, "error": str(e)}
