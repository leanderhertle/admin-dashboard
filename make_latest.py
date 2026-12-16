"""Erzeugt installer/latest.json und installer/release-notes.md für ein Release (läuft im GitHub-Workflow).

  python make_latest.py <version>
Braucht die Umgebungsvariable UPDATE_SIGNING_KEY (geheimer Ed25519-Schlüssel, Base64; Repository-Secret).
Prüft außerdem, dass src/changelog.json einen Eintrag für genau diese Version hat und die Signatur zum
öffentlichen Schlüssel in updater.py passt – sonst bricht es ab, bevor ein Release entsteht.
"""
import base64
import datetime
import hashlib
import json
import os
import sys

import ed25519
import updater

ver = sys.argv[1].strip().lstrip("vV")
root = os.path.dirname(os.path.abspath(__file__))
name = "AdminDashboardReact-Setup-%s.exe" % ver
exe = os.path.join(root, "installer", name)

with open(os.path.join(root, "src", "changelog.json"), encoding="utf-8") as f:
    entry = next((c for c in json.load(f) if c.get("version") == ver), None)
if not entry or not entry.get("items"):
    sys.exit("In src/changelog.json fehlt ein Eintrag für Version %s – bitte ergänzen." % ver)

key = os.environ.get("UPDATE_SIGNING_KEY", "").strip()
if not key:
    sys.exit("Secret UPDATE_SIGNING_KEY fehlt (GitHub → Settings → Secrets and variables → Actions).")

h = hashlib.sha256()
with open(exe, "rb") as f:
    for chunk in iter(lambda: f.read(1024 * 1024), b""):
        h.update(chunk)
sha = h.hexdigest()
sig = base64.b64encode(ed25519.sign(base64.b64decode(key), updater.signed_message(ver, sha))).decode()
if not updater.verify(ver, sha, sig):
    sys.exit("Signatur passt nicht zum öffentlichen Schlüssel in updater.py (falsches Secret?).")

latest = {
    "version": ver,
    "notes": entry["items"],
    "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": {updater.PLATFORM: {
        "url": "https://github.com/%s/releases/download/v%s/%s" % (updater.REPO, ver, name),
        "size": os.path.getsize(exe), "sha256": sha, "signature": sig,
    }},
}
with open(os.path.join(root, "installer", "latest.json"), "w", encoding="utf-8") as f:
    json.dump(latest, f, ensure_ascii=False, indent=2)
with open(os.path.join(root, "installer", "release-notes.md"), "w", encoding="utf-8") as f:
    f.write("\n".join("- " + i for i in entry["items"]))
    f.write("\n\nWenn das Dashboard schon installiert ist, kommt das Update automatisch über die App.\n"
            "Zum ersten Installieren `%s` herunterladen und starten.\n" % name)
print("latest.json geschrieben:", ver, sha)
