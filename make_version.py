"""Erzeugt version_info.txt (Versionsangaben in den Datei-Eigenschaften der exe) aus VERSION.txt.
Wird von build.ps1 aufgerufen - die Versionsnummer nur in VERSION.txt ändern (oder der Workflow setzt sie)."""
import os

here = os.path.dirname(os.path.abspath(__file__))
ver = open(os.path.join(here, "VERSION.txt"), encoding="utf-8").read().strip()
nums = [int(x) for x in (ver.split("-")[0].split(".") + ["0", "0", "0", "0"])[:4]]
t = tuple(nums)
txt = f"""VSVersionInfo(
  ffi=FixedFileInfo(filevers={t}, prodvers={t}, mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('040704B0', [
      StringStruct('FileDescription', 'Admin Dashboard React'),
      StringStruct('FileVersion', '{ver}'),
      StringStruct('InternalName', 'AdminDashboardReact'),
      StringStruct('OriginalFilename', 'AdminDashboardReact.exe'),
      StringStruct('ProductName', 'Admin Dashboard React'),
      StringStruct('ProductVersion', '{ver}')])]),
    VarFileInfo([VarStruct('Translation', [0x0407, 1200])])
  ]
)
"""
open(os.path.join(here, "version_info.txt"), "w", encoding="utf-8").write(txt)
print(ver)
