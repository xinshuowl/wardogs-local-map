"""Stage and install the versioned Sabatulo resources from MetaForge."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import math
import sys
import uuid

import build_assets as imagery
import build_models as models
import build_terrain as heights
import download_scene_detail as scenes
from update_assets import ROOT, KINDS, commit, fetch_json, write_json

MAP = "sabatulo"
WORLD = "russia"
IMAGE_VERSION = "20261112"
MAP_PREFIX = "window.WARDOGS_MAPS = "
SOURCE_URL = f"https://metaforge.app/api/wardogs/map/{MAP}"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def merge_json(staged, live, output):
    value = read(live)
    value.update(read(staged))
    write_json(output, value)


def map_config(source):
    terrain = source["terrain"]
    bounds = terrain["worldBounds"]
    origin = (bounds["minX"], bounds["minY"])
    span = bounds["maxX"] - origin[0]
    if terrain["world"] != WORLD or origin != (-816000, -816000) or span != 1632000 or bounds["maxY"] - origin[1] != span:
        raise ValueError("Unexpected Sabatulo raster coordinate extent")
    config = {"bounds": [*origin, span]}
    center = imagery.pixel(config, -20000, 0)
    start = [max(0, min(24, math.floor(pos / 64) - 4)) for pos in center]
    points = []
    for point in source["zones"] + source["facilities"] + source["features"]:
        position = imagery.pixel(config, point["lng"], point["lat"])
        kind = point.get("kind", point.get("subcategory"))
        if kind not in KINDS or not all(0 <= axis <= 2048 for axis in position):
            raise ValueError("Unexpected Sabatulo point category or position")
        points.append({"id": point["id"], "name": point["name"], "kind": kind, "position": position,
                       "alt": point.get("alt"), "faction": point.get("faction"), "label": False})
    if len({point["id"] for point in points}) != len(points):
        raise ValueError("Duplicate Sabatulo point IDs")
    zones = [{"id": zone["id"], "kind": zone["subcategory"], "polygon": [
              imagery.pixel(config, point["lng"], point["lat"]) for point in zone["polygon"]]}
             for zone in source["zones"] if len(zone.get("polygon", [])) >= 3]
    return {**config, "id": MAP, "name": "Sabatulo", "zh": "萨巴图洛", "region": "城市 · 河岸街区",
            "description": "穿过高层街区、市中心与河岸。地图覆盖五座控制塔和已公开的战场设施。",
            "center": center, "detail": {"x": start[0] * 64, "y": start[1] * 64, "size": 512},
            "points": points, "zones": zones, "control": [], "tileVersion": IMAGE_VERSION,
            "image": f"assets/{MAP}.webp", "detailImage": f"assets/{MAP}-detail.webp", "preview": f"assets/{MAP}-preview.webp"}


def prepare_base(source, assets, operation):
    config = map_config(source)
    write_json(assets / f"{MAP}-source.json", source)
    imagery.ASSETS = assets
    jobs = []
    for zoom, first_x, first_y in [(3, 0, 0), (5, config["detail"]["x"] // 64, config["detail"]["y"] // 64)]:
        for column in range(first_x, first_x + 8):
            for row in range(first_y, first_y + 8):
                url = f"{imagery.CDN}/wardogs/maps/{MAP}/{IMAGE_VERSION}/{zoom}/{column}_{row}.webp"
                cache = ROOT / "assets/tiles" / MAP / str(zoom) / f"{column}_{row}.webp"
                stage = assets / "tiles" / MAP / str(zoom) / cache.name
                jobs.append((url, cache, stage))

    def fetch_tile(job):
        url, cache, stage = job
        safe = imagery.download((url, cache))
        stage.parent.mkdir(parents=True, exist_ok=True)
        stage.write_bytes(safe.read_bytes())

    with ThreadPoolExecutor(max_workers=12) as executor:
        list(executor.map(fetch_tile, jobs))
    overview = imagery.assemble(MAP, 3, 0, 0, assets / f"{MAP}.webp")
    overview.thumbnail((480, 480))
    overview.save(assets / f"{MAP}-preview.webp", "WEBP", quality=82)
    imagery.assemble(MAP, 5, config["detail"]["x"] // 64, config["detail"]["y"] // 64, assets / f"{MAP}-detail.webp")

    heights.ASSETS = assets
    heights.TARGET = assets / "terrain"
    heights.MAPS = [MAP]
    heights.build()
    live_assets = ROOT / "assets"
    merged = operation / "terrain-manifest.json"
    merge_json(assets / "terrain/manifest.json", live_assets / "terrain/manifest.json", merged)
    source_manifest = read(live_assets / "source-manifest.json")
    source_manifest.setdefault("tileVersions", {})[MAP] = IMAGE_VERSION
    if SOURCE_URL not in source_manifest["mapData"]:
        source_manifest["mapData"].append(SOURCE_URL)
    write_json(assets / "source-manifest.json", source_manifest)
    existing = (ROOT / "map-data.js").read_text(encoding="utf-8")
    if not existing.startswith(MAP_PREFIX):
        raise ValueError("Unrecognized map data format")
    maps = json.loads(existing[len(MAP_PREFIX):].strip().removesuffix(";"))
    maps[MAP] = config
    (operation / "map-data.js").write_text(MAP_PREFIX + json.dumps(maps, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    versions = operation / "map-image-versions.js"
    imagery.write_image_versions(maps, versions, assets)
    return [
        (versions, ROOT / "map-image-versions.js"),
        *[(assets / name, live_assets / name) for name in [f"{MAP}-source.json", f"{MAP}.webp", f"{MAP}-detail.webp", f"{MAP}-preview.webp", "source-manifest.json"]],
        (assets / f"terrain/{MAP}-height-native.bin", live_assets / f"terrain/{MAP}-height-native.bin"),
        (merged, live_assets / "terrain/manifest.json"),
        (operation / "map-data.js", ROOT / "map-data.js"),
    ]


def prepare_detail(source, assets, operation):
    live_assets = ROOT / "assets"
    write_json(assets / f"{MAP}-source.json", source)
    write_json(assets / "terrain/manifest.json", read(live_assets / "terrain/manifest.json"))
    terrain = read(live_assets / "terrain/manifest.json")[MAP]
    if terrain["sourceVersion"] != source["terrain"]["tiles"]["version"]:
        raise ValueError("Install the matching base terrain before adding detail")
    scenes.MAPS = {MAP: WORLD}
    scenes.build_scene(assets, {MAP: fetch_json(MAP, "/landscape")})
    merged = operation / "scene-manifest.json"
    merge_json(assets / "scene-manifest.json", live_assets / "scene-manifest.json", merged)
    return [
        (assets / "terrain/detail" / MAP, live_assets / "terrain/detail" / MAP),
        (assets / "landscape" / MAP, live_assets / "landscape" / MAP),
        (merged, live_assets / "scene-manifest.json"),
    ]


def prepare_models(assets):
    models.TARGET = assets / "models"
    models.build(MAP, workers=12, texture_size=1024)
    return [(models.TARGET / name, ROOT / "assets/models" / name)
            for name in [MAP, f"{MAP}-source.json", f"{MAP}-materials-source.json"]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("part", choices=["check", "base", "detail", "models"])
    args = parser.parse_args()
    source = fetch_json(MAP, "") if args.part != "models" else None
    if args.part == "check":
        config = map_config(source)
        print(f"{MAP}: {len(config['points'])} points, imagery {IMAGE_VERSION}, height {source['terrain']['tiles']['version']}")
        return
    key = uuid.uuid4().hex
    operation = ROOT / ".asset-updates" / ("stage-" + key)
    assets = operation / "assets"
    if args.part == "base":
        replacements = prepare_base(source, assets, operation)
    elif args.part == "detail":
        replacements = prepare_detail(source, assets, operation)
    else:
        replacements = prepare_models(assets)
    commit(replacements, ROOT / ".asset-updates" / ("backup-" + key))
    print(f"{MAP} {args.part}: installed", flush=True)


if __name__ == "__main__":
    main()
