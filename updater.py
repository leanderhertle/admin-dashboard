"""Updates aus einem privaten GitHub-Repository.

Ablauf: In GitHub wird der Workflow „Release bauen“ per „Run workflow“ gestartet. Er baut Installer und legt ein
Release (Tag vX.Y.Z) an. Das Dashboard fragt die GitHub-API nach dem neuesten Release, vergleicht die Version,
lädt den Installer und startet ihn still. Der Installer beendet das Dashboard, ersetzt die Programmdateien und
startet es neu. Benutzerdaten in %APPDATA% bleiben erhalten.

Zugang: Repository „besitzer/name“ und ein Fine-grained Token mit nur „Contents: Read-only“ auf dieses eine
Repository. Der Token wird mit Windows-DPAPI verschlüsselt in update.json gespeichert (nur dieser Windows-Benutzer
kann ihn entschlüsseln) und nie ins Repository geschrieben.
"""
import base64
import ctypes
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from ctypes import wintypes
from urllib.parse import urlparse

ASSET_RE = re.compile(r"^AdminDashboardReact-Setup-.*\.exe$", re.I)
API = "https://api.github.com"


# ---------- Token verschlüsseln (DPAPI, ohne Zusatzpakete) ----------
class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _dpapi(data: bytes, protect: bool) -> bytes:
    c = ctypes.windll.crypt32
    k = ctypes.windll.kernel32
    buf = ctypes.create_string_buffer(data, len(data))
    src = _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    dst = _Blob()
    fn = c.CryptProtectData if protect else c.CryptUnprotectData
    ok = fn(ctypes.byref(src), None, None, None, None, 0x1, ctypes.byref(dst))  # 0x1 = UI_FORBIDDEN
    if not ok:
        raise OSError("DPAPI fehlgeschlagen")
    try:
        return ctypes.string_at(dst.pbData, dst.cbData)
    finally:
        k.LocalFree(dst.pbData)


def _vt(v: str):
    """'v6.0.12' -> (6, 0, 12); Zusätze wie '-dev' werden ignoriert."""
    nums = re.findall(r"\d+", (v or "").split("-")[0])
    return tuple(int(x) for x in (nums + ["0", "0", "0"])[:3])


class _NoAuthOnRedirect(urllib.request.HTTPRedirectHandler):
    """GitHub leitet Downloads auf einen anderen Server um; dort darf der Token NICHT mitgeschickt werden."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urlparse(newurl).netloc != urlparse(req.full_url).netloc:
            new.headers.pop("Authorization", None)
            new.unredirected_hdrs.pop("Authorization", None)
        return new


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

    def _token(self):
        enc = self._load().get("token")
        if not enc:
            return ""
        try:
            return _dpapi(base64.b64decode(enc), False).decode("utf-8")
        except Exception:
            return ""

    def get(self):
        c = self._load()
        return {"repo": c.get("repo", ""), "has_token": bool(c.get("token")), "auto": c.get("auto", True),
                "version": self.version, "frozen": bool(getattr(sys, "frozen", False))}

    def set(self, repo="", token=None, auto=True):
        """token=None -> unverändert lassen, "" -> löschen."""
        repo = (repo or "").strip().strip("/")
        if repo.startswith("https://github.com/"):
            repo = repo[len("https://github.com/"):]
        if repo and not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
            return {"ok": False, "error": "Repository bitte als besitzer/name angeben"}
        c = self._load()
        c["repo"], c["auto"] = repo, bool(auto)
        if token is not None:
            token = token.strip()
            c["token"] = base64.b64encode(_dpapi(token.encode("utf-8"), True)).decode("ascii") if token else ""
        tmp = self.file + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(c, f)
        os.replace(tmp, self.file)
        return {"ok": True, **self.get()}

    # ---------- GitHub ----------
    def _req(self, url, accept="application/vnd.github+json"):
        h = {"Accept": accept, "User-Agent": "AdminDashboard-Updater", "X-GitHub-Api-Version": "2022-11-28"}
        tok = self._token()
        if tok:
            h["Authorization"] = "Bearer " + tok
        opener = urllib.request.build_opener(_NoAuthOnRedirect(), urllib.request.HTTPSHandler(context=self.ssl_ctx))
        return opener.open(urllib.request.Request(url, headers=h), timeout=30)

    def check(self):
        c = self._load()
        if not c.get("repo"):
            return {"ok": False, "error": "Kein Repository eingetragen"}
        if not c.get("token"):
            return {"ok": False, "error": "Kein Zugangs-Token eingetragen"}
        try:
            with self._req("%s/repos/%s/releases/latest" % (API, c["repo"])) as r:
                rel = json.load(r)
        except urllib.error.HTTPError as e:
            msg = {401: "Token ungültig oder abgelaufen", 403: "Kein Zugriff (Token-Rechte prüfen)",
                   404: "Repository oder Release nicht gefunden (oder Token ohne Zugriff)"}.get(e.code, "GitHub-Fehler %s" % e.code)
            return {"ok": False, "error": msg}
        except Exception as e:
            return {"ok": False, "error": "Keine Verbindung zu GitHub (%s)" % e}
        asset = next((a for a in rel.get("assets", []) if ASSET_RE.match(a.get("name", ""))), None)
        latest = (rel.get("tag_name") or "").lstrip("vV")
        info = {"ok": True, "current": self.version, "latest": latest, "newer": _vt(latest) > _vt(self.version),
                "notes": rel.get("body") or "", "date": rel.get("published_at", ""),
                "asset": asset and {"id": asset["id"], "name": asset["name"], "size": asset["size"]}}
        self._latest = info
        return info

    # ---------- Herunterladen + installieren ----------
    def install(self):
        if not getattr(sys, "frozen", False):
            return {"ok": False, "error": "Installieren geht nur in der installierten App (nicht beim Start als Skript)"}
        info = self._latest or self.check()
        if not info.get("ok"):
            return info
        if not info.get("newer"):
            return {"ok": False, "error": "Schon aktuell"}
        if not info.get("asset"):
            return {"ok": False, "error": "Im Release fehlt der Installer"}
        with self._lock:
            if self.prog["state"] == "download":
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
            url = "%s/repos/%s/releases/assets/%s" % (API, self._load()["repo"], a["id"])
            with self._req(url, accept="application/octet-stream") as r, open(path + ".part", "wb") as f:
                while True:
                    chunk = r.read(256 * 1024)
                    if not chunk:
                        break
                    f.write(chunk)
                    self.prog["done"] += len(chunk)
            if os.path.getsize(path + ".part") != a["size"]:
                raise OSError("Download unvollständig")
            os.replace(path + ".part", path)
            self.prog["state"] = "install"
            # still installieren; der Installer beendet das Dashboard selbst und startet es danach neu
            subprocess.Popen([path, "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"],
                             creationflags=0x00000008 | 0x00000200)  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        except Exception as e:
            self.prog = {"state": "error", "done": 0, "total": 0, "error": str(e)}
