"""Install the latest published wardogs-data tables after validating the manifest."""
import argparse
from pathlib import Path, PurePosixPath
from io import BytesIO
import json
import re
import stat
import subprocess
from urllib.request import Request, urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
REPO = "warpuppies/wardogs-data"
LIMIT = 100 * 1024 * 1024


def download(url, size):
    request = Request(url, headers={"User-Agent": "WardogsLocalAtlas/3.1"})
    with urlopen(request, timeout=40) as response:
        content = response.read(size + 1)
    if len(content) > size:
        raise ValueError("Download exceeded its size limit")
    return content


def locate_data(archive):
    found = [entry for entry in archive.infolist() if entry.filename.endswith("/data/MANIFEST.json") or entry.filename == "data/MANIFEST.json"]
    if len(found) != 1:
        raise ValueError("Release is missing a unique data manifest")
    return found[0].filename.removesuffix("MANIFEST.json")


def stage_data(archive, target):
    prefix = locate_data(archive)
    verified_entries = set()
    extracted_total = 0
    for entry in archive.infolist():
        if entry.is_dir() or not entry.filename.startswith(prefix):
            continue
        relative = entry.filename.removeprefix(prefix)
        parts = PurePosixPath(relative).parts
        if not parts or not all(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", part) for part in parts) or stat.S_ISLNK(entry.external_attr >> 16):
            raise ValueError("Unsafe path in data archive")
        destination = (target / Path(*parts)).resolve()
        if not destination.is_relative_to(target.resolve()) or destination in verified_entries:
            raise ValueError("Invalid or duplicate archive destination")
        verified_entries.add(destination)
        extracted_total += entry.file_size
        if extracted_total > LIMIT:
            raise ValueError("Extracted data exceeds its size limit")
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(archive.read(entry))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check the release without modifying local data")
    args = parser.parse_args()
    index = json.loads((ROOT / "data/game-index.json").read_text(encoding="utf-8"))
    release = json.loads(download(f"https://api.github.com/repos/{REPO}/releases/latest", 1024 * 1024))
    tag = release.get("tag_name", "")
    if not re.fullmatch(r"build-[0-9]{6,10}", tag):
        raise ValueError("Unrecognized wardogs-data release tag")
    build = int(tag.removeprefix("build-"))
    print(f"Installed {index['build']}; GitHub release {build}", flush=True)
    if args.check or build <= index["build"]:
        return
    filename = f"wardogs-data-{build}.zip"
    expected_url = f"https://github.com/{REPO}/releases/download/{tag}/{filename}"
    matches = [entry for entry in release["assets"] if entry["name"] == filename and entry["browser_download_url"] == expected_url]
    if len(matches) != 1:
        raise ValueError("Release does not contain the expected data archive")
    content = download(expected_url, LIMIT)
    if len(content) != matches[0]["size"]:
        raise ValueError("Data archive size differs from the release")
    target = ROOT / ".local-data" / "wardogs-data" / ("build-" + str(build)) / "data"
    with zipfile.ZipFile(BytesIO(content)) as archive:
        stage_data(archive, target)
    manifest = json.loads((target / "MANIFEST.json").read_text(encoding="utf-8"))
    if int(manifest["provenance"]["gameBuild"]) != build:
        raise ValueError("Release and manifest build IDs differ")
    subprocess.run(["node", str(ROOT / "scripts/build_game_data.mjs"), str(target)], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
