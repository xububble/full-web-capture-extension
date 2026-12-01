"""Build a loadable extension and ZIP, excluding unrelated workspace files."""

import json
import shutil
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
RUNTIME_FILES = (
    "manifest.json", "LICENSE", "README.md", "TESTING.md",
    "extension-core.js", "capture-target.js", "api.js", "page.js",
    "popup.html", "popup.js", "popup-config.js", "languages.js",
    "screenshot-config.js", "result.html", "result.js", "jspdf.min.js",
    "icon-999.png", "icon16-999.png", "icon48-999.png", "icon128-999.png",
    "assets/images/loading.gif",
)


def main():
    version = json.loads((ROOT / "manifest.json").read_text())["version"]
    name = f"full-web-capture-extension-{version}"
    unpacked = ROOT / "dist" / name
    if unpacked.exists():
        shutil.rmtree(unpacked)
    for filename in RUNTIME_FILES:
        destination = unpacked / filename
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / filename, destination)

    archive_path = ROOT / "dist" / f"{name}.zip"
    with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for filename in RUNTIME_FILES:
            archive.write(unpacked / filename, f"{name}/{filename}")
    print(f"Unpacked extension: {unpacked}")
    print(f"ZIP: {archive_path}")


if __name__ == "__main__":
    main()
