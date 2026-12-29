"""Verify the complete release set before it reaches the stable updater."""
import base64
import datetime
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

version = json.loads(Path("src-tauri/tauri.conf.json").read_text())["version"]
tag = "v" + version
if os.environ["GITHUB_REF_NAME"] != tag or json.loads(Path("package.json").read_text())["version"] != version:
    raise SystemExit("Expected matching app version and tag " + tag)

section = re.search(r"^## " + re.escape(tag) + r"\s[^\n]*\n(.*?)(?=^## |\Z)",
                    Path("CHANGELOG.md").read_text(), re.M | re.S)
if not section or not section[1].strip():
    raise SystemExit("Missing changelog")
notes = section[1].strip()
Path("release-notes.md").write_text(notes)
dist = Path("dist")
dist.mkdir(exist_ok=True)
for item in Path("incoming").rglob("*"):
    if item.is_file():
        dest = dist / item.name.replace(" ", ".")
        if dest.exists():
            raise SystemExit("Duplicate asset " + dest.name)
        shutil.copyfile(item, dest)


def one(pattern):
    (asset,) = dist.glob(pattern)
    if not asset.stat().st_size:
        raise SystemExit("Empty asset " + asset.name)
    return asset


installer = one("*-setup.exe")
msi = one("*.msi")
mac = one("*.app.tar.gz")
one("*.dmg")
one("deva-light-hook")
one("install-ubuntu-hook.sh")
collector = one("deva-collector")
with zipfile.ZipFile(one("*-windows-x64.zip")) as package:
    if package.testzip() or package.read("deva-collector") != collector.read_bytes():
        raise SystemExit("Collector mismatch")
    for name in ["deva-light.exe", "deva-light-hook.exe"]:
        if not package.read(name).startswith(b"MZ"):
            raise SystemExit("Invalid Windows executable")
with tempfile.TemporaryDirectory() as tmp:
    subprocess.run(["7z", "x", "-o" + tmp, str(installer)], check=True, stdout=subprocess.DEVNULL)
    (embedded,) = Path(tmp).rglob("deva-collector")
    if embedded.read_bytes() != collector.read_bytes():
        raise SystemExit("Installer collector mismatch")
    pubkey = json.loads(Path("src-tauri/tauri.conf.json").read_text())["plugins"]["updater"]["pubkey"]
    key = Path(tmp) / "updater.pub"
    key.write_bytes(base64.b64decode(pubkey))
    signature = Path(tmp) / "updater.sig"
    for asset in (installer, msi, mac):
        signature.write_bytes(base64.b64decode(one(asset.name + ".sig").read_text().strip()))
        subprocess.run(["minisign", "-Vm", str(asset), "-x", str(signature), "-p", str(key)], check=True)

base = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/releases/download/{tag}/"
targets = {"windows-x86_64": installer, "windows-x86_64-nsis": installer, "windows-x86_64-msi": msi}
for arch in ("aarch64", "x86_64"):
    for suffix in ("", "-app"):
        targets[f"darwin-{arch}{suffix}"] = mac
platforms = {target: {"signature": one(file.name + ".sig").read_text().strip(), "url": base + file.name}
             for target, file in targets.items()}
manifest = dict(version=version, notes=notes, platforms=platforms,
                pub_date=datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
(dist / "latest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
