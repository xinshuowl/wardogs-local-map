"""Build a local icon sheet from a checksummed wardogs-data full release."""
import argparse
from hashlib import file_digest, sha256
from io import BytesIO
import json
from math import ceil
from pathlib import Path, PurePosixPath
import re
from zipfile import ZipFile

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
COLUMNS = 16
TILE = 96


def build(archive_path, checksum_path):
    checksum = checksum_path.read_text(encoding="utf-8-sig").split()[0]
    with archive_path.open("rb") as stream:
        if not re.fullmatch(r"[a-fA-F0-9]{64}", checksum) or file_digest(stream, "sha256").hexdigest() != checksum.lower():
            raise ValueError("Full release checksum mismatch")
    with ZipFile(archive_path) as archive:
        manifests = [entry for entry in archive.namelist() if entry.endswith("/assets/icons.manifest.json")]
        if len(manifests) != 1:
            raise ValueError("Missing unique icon manifest")
        package = manifests[0].removesuffix("assets/icons.manifest.json")
        build_id = json.loads(archive.read(package + "data/MANIFEST.json"))["provenance"]["gameBuild"]
        if not re.fullmatch(r"[0-9]{6,10}", str(build_id)):
            raise ValueError("Invalid game build")
        manifest = json.loads(archive.read(manifests[0]))
        assets = manifest["files"]
        if manifest["schemaVersion"] != 1 or not 1 <= len(assets) <= 1000:
            raise ValueError("Unsupported icon manifest")
        rows = max(2, ceil(len(assets) / COLUMNS))
        sprite = Image.new("RGBA", (COLUMNS * TILE, rows * TILE))
        icons = {}
        for index, entry in enumerate(assets):
            relative = PurePosixPath(entry["path"])
            if relative.is_absolute() or relative.suffix.lower() != ".png" or ".." in relative.parts or "\\" in entry["path"]:
                raise ValueError("Invalid icon path")
            path = entry["path"]
            x, y = index % COLUMNS, index // COLUMNS
            if path.lower() in icons:
                raise ValueError(f"Duplicate icon: {path}")
            source = archive.getinfo(package + "assets/icons/" + path)
            if source.file_size != entry["bytes"] or source.file_size > 8 * 1024 * 1024:
                raise ValueError(f"Invalid icon size: {path}")
            payload = archive.read(source)
            if sha256(payload).hexdigest() != entry["sha256"]:
                raise ValueError(f"Icon checksum mismatch: {path}")
            with Image.open(BytesIO(payload), formats=["PNG"]) as original:
                if max(original.size) > 4096:
                    raise ValueError(f"Invalid icon dimensions: {path}")
                icon = original.convert("RGBA")
                icon.thumbnail((TILE - 6, TILE - 6), Image.Resampling.LANCZOS)
            sprite.paste(icon, (x * TILE + (TILE - icon.width) // 2, y * TILE + (TILE - icon.height) // 2))
            icons[path.lower()] = [x, y]
    filename = f"field-icons-{build_id}.webp"
    image_path = ROOT / "assets" / filename
    staged_image = image_path.with_suffix(".webp.part")
    sprite.save(staged_image, "WEBP", quality=88, method=6)
    staged_image.replace(image_path)
    target = ROOT / "data" / f"icons-{build_id}.json"
    staged_index = target.with_suffix(".json.part")
    staged_index.write_text(json.dumps({"build": int(build_id), "columns": COLUMNS, "rows": rows, "tilePixels": TILE, "image": filename,
                                        "imageSha256": sha256(image_path.read_bytes()).hexdigest(), "icons": icons}, separators=(",", ":")) + "\n", encoding="utf-8")
    staged_index.replace(target)
    print(f"Build {build_id}: {len(icons)} verified icons in {filename} ({image_path.stat().st_size:,} bytes).")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("checksum", type=Path)
    args = parser.parse_args()
    build(args.archive, args.checksum)
