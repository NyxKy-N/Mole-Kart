"""Export the project's visual meshes as individual glTF files with per-track shared buffers."""

import argparse
import copy
import json
import re
import struct
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
IDENTITY = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
MODEL_KINDS = (
    ("course", r"^route[-_]|^deck[-_]|road|guardrail|railings|^rail(?:[-_]|$)|path-edge|ramp|slop_sta|accelerater|speed-speed|bridge|gate|barrier|brickfloor|manor_tiles|shortcuts|amber-edges"),
    ("vegetation", r"tree|palm|spruce|pine|shrub|flower|foliage|bush|coral|reed|mush(?:[0-9]|_sta)|fern|rflo|^flo[0-9]|^leaf|cactus|casuarina"),
    ("actors", r"monster|cow|horse|pterosaur|ghost|ghos_int|robot|qiqi|seal|bear_|bearking|robb|rabb_mov|audi_mov|stone_man|shark|octopus|pirate[0-9]+_.+mov"),
    ("rocks", r"rock|boulder|crystal|stalactite|stalagmite|seabed-spire|outcrop"),
    ("vehicles", r"boat|truck|kart|train|cart_sta|trolley|locomotive|wreck"),
    ("terrain", r"skybox|skyrock|sky_|^sky$|water|(?:^|[-_])sea(?:[-_]|$)|island|terrain|hillside|cliff|seabed|cave_i|massif|mountain|hillock|(?:^|[-_])(?:sand|grass|fgras|land|ground)[0-9_-]*$|volcanoC_sta"),
    ("effects", r"additive|flare|halo|particle|spark|smoke|decal|shadow|glow|start_sta|^star|checker|arrow|brake-lights|turn-markings|charge_[0-9]|^light_mov|(?:^|[-_])guid(?:e)?(?:[0-9]+|[_-])|boar_sta|manor_logo"),
    ("structures", r"build|hous|tower|hangar|factory-wall|roof|column|arch|ceiling|vault|tunnel|window|beam|metalwall|brushed-trim|abyss-(?:deep-metal|glass|metal)|manor_wall|factory-fac_"),
    ("props", r"crate|crat_sta|barrel|barr_sta|pirate_box|box|milk_sta|lamp|lantern|guideboard|signboard|fence|bench|rope|flag|statue|cart|trap_int|chair_sta|port_sta-para|tyre|container|^prop[0-9]"),
)
KIND_PATTERNS = [(kind, re.compile(pattern, re.I)) for kind, pattern in MODEL_KINDS]


def mesh_kind(name, source, mesh):
    def pick(value):
        return next((kind for kind, pattern in KIND_PATTERNS if pattern.search(value)), None)

    named = pick(name)
    if named and not (named == "props" and re.match(r"^prop[0-9]", name)):
        return named
    for primitive in source["meshes"][mesh]["primitives"]:
        if "material" in primitive:
            material = source["materials"][primitive["material"]].get("name", "")
            classified = pick(material)
            if classified:
                return classified
    return named or "other"


def read_glb(path):
    data = path.read_bytes()
    magic, version, length, size, kind = struct.unpack_from("<5I", data)
    if (magic, version, length, kind) != (0x46546C67, 2, len(data), 0x4E4F534A):
        raise ValueError(f"Invalid GLB: {path}")
    document = json.loads(data[20:20 + size])
    length, kind = struct.unpack_from("<2I", data, 20 + size)
    if kind != 0x004E4942 or len(document["buffers"]) != 1:
        raise ValueError(f"Expected a single embedded binary: {path}")
    return document, data[28 + size:28 + size + length]


def multiply(a, b):
    return tuple(
        sum(a[k * 4 + row] * b[column * 4 + k] for k in range(4))
        for column in range(4) for row in range(4)
    )


def local_matrix(node):
    if "matrix" in node:
        return node["matrix"]
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    sx, sy, sz = node.get("scale", (1, 1, 1))
    tx, ty, tz = node.get("translation", (0, 0, 0))
    return [
        sx * (1 - 2 * (y*y + z*z)), sx * 2 * (x*y + z*w), sx * 2 * (x*z - y*w), 0,
        sy * 2 * (x*y - z*w), sy * (1 - 2 * (x*x + z*z)), sy * 2 * (y*z + x*w), 0,
        sz * 2 * (x*z + y*w), sz * 2 * (y*z - x*w), sz * (1 - 2 * (x*x + y*y)), 0,
        tx, ty, tz, 1,
    ]


# nk-ref: NyxKy
def references(document):
    found = {}

    def walk(index, parent):
        node = document["nodes"][index]
        world = multiply(parent, local_matrix(node))
        if "mesh" in node:
            found.setdefault(node["mesh"], []).append((index, world))
        for child in node.get("children", ()):
            walk(child, world)

    for scene in document["scenes"]:
        for root in scene.get("nodes", ()):
            walk(root, IDENTITY)
    return found


def centered_matrix(source, binary, mesh, world):
    # Keep authored rotation and scale, and ground the object using its actual vertices.
    world = list(world)
    world[12:15] = [0, 0, 0]
    minimum = [float("inf")] * 3
    maximum = [float("-inf")] * 3
    for primitive in mesh["primitives"]:
        accessor = source["accessors"][primitive["attributes"]["POSITION"]]
        if accessor["componentType"] != 5126 or accessor["type"] != "VEC3":
            raise ValueError("Expected float VEC3 positions")
        view = source["bufferViews"][accessor["bufferView"]]
        base = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        stride = view.get("byteStride", 12)
        for index in range(accessor["count"]):
            x, y, z = struct.unpack_from("<3f", binary, base + stride * index)
            for axis in range(3):
                value = x * world[axis] + y * world[axis + 4] + z * world[axis + 8]
                minimum[axis] = min(minimum[axis], value)
                maximum[axis] = max(maximum[axis], value)
    world[12:15] = [-(minimum[0] + maximum[0]) / 2, -minimum[1], -(minimum[2] + maximum[2]) / 2]
    return world


def single_mesh(source, binary, index, world, name):
    mesh = source["meshes"][index]
    result = {
        "asset": {"version": "2.0", "generator": "Mole Kart track model export"},
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"name": name, "mesh": 0, "matrix": centered_matrix(source, binary, mesh, world)}],
        "meshes": [copy.deepcopy(mesh)],
        "buffers": [{"uri": "shared.bin", "byteLength": source["buffers"][0]["byteLength"]}],
    }
    remapped = {}

    def include(table, index):
        used = remapped.setdefault(table, {})
        if index in used:
            return used[index]
        rows = result.setdefault(table, [])
        row = copy.deepcopy(source[table][index])
        next_index = len(rows)
        used[index] = next_index
        rows.append(row)
        if table == "accessors":
            if "bufferView" in row:
                row["bufferView"] = include("bufferViews", row["bufferView"])
            for block in row.get("sparse", {}).values():
                if isinstance(block, dict) and "bufferView" in block:
                    block["bufferView"] = include("bufferViews", block["bufferView"])
        elif table == "images" and "bufferView" in row:
            row["bufferView"] = include("bufferViews", row["bufferView"])
        elif table == "textures":
            for key, dependency in (("source", "images"), ("sampler", "samplers")):
                if key in row:
                    row[key] = include(dependency, row[key])
        elif table == "materials":
            remap_textures(row)
        return next_index

    def remap_textures(obj):
        for key, value in obj.items():
            if isinstance(value, dict):
                if key.lower().endswith("texture") and "index" in value:
                    value["index"] = include("textures", value["index"])
                else:
                    remap_textures(value)

    for primitive in result["meshes"][0]["primitives"]:
        for attributes in [primitive["attributes"], *primitive.get("targets", [])]:
            for name, old in attributes.items():
                attributes[name] = include("accessors", old)
        for key, table in (("indices", "accessors"), ("material", "materials")):
            if key in primitive:
                primitive[key] = include(table, primitive[key])
    used = {ext for mat in result.get("materials", ()) for ext in mat.get("extensions", {})}
    if used:
        result["extensionsUsed"] = sorted(used)
        required = used.intersection(source.get("extensionsRequired", ()))
        if required:
            result["extensionsRequired"] = sorted(required)
    return result


def export(archive_path, catalog_path):
    assets = ROOT / "public" / "assets"
    catalog, archive_index = {}, {}
    with ZipFile(archive_path, "w", ZIP_DEFLATED, compresslevel=5) as archive:
        for track in sorted((assets / "tracks").glob("*/visual.glb")):
            key = track.parent.name
            source, binary = read_glb(track)
            found = references(source)
            if len(found) != len(source["meshes"]):
                raise ValueError(f"Unreferenced meshes in {key}")
            archive.writestr(f"tracks/{key}/shared.bin", binary[:source["buffers"][0]["byteLength"]])
            collision = track.with_name("collision.glb")
            if collision.is_file():
                archive.write(collision, f"collision/{key}.glb")
            entries, manifest = [], []
            for mesh, instances in sorted(found.items()):
                index, world = instances[0]
                name = source["nodes"][index].get("name") or f"mesh_{mesh}"
                safe_name = "".join(c if c.isalnum() or c in "_-" else "_" for c in name).strip("_")[:65] or "mesh"
                filename = f"tracks/{key}/{mesh:04d}-{safe_name}.gltf"
                document = single_mesh(source, binary, mesh, world, name)
                archive.writestr(filename, json.dumps(document, ensure_ascii=False, separators=(",", ":")))
                kind = mesh_kind(name, source, mesh)
                entries.append({"mesh": mesh, "node": index, "label": name, "kind": kind})
                manifest.append({
                    "file": filename, "name": name, "meshIndex": mesh, "kind": kind,
                    "instances": [{"node": node, "matrix": matrix} for node, matrix in instances],
                })
            catalog[key] = entries
            archive_index[key] = manifest
        originals = sorted((assets / "models").rglob("*.glb"))
        for original in originals:
            archive.write(original, "standalone/" + original.relative_to(assets / "models").as_posix())
        archive.writestr("index.json", json.dumps(archive_index, ensure_ascii=False, separators=(",", ":")))
        archive.writestr("README.txt", "\n".join((
            "tracks/：每个赛道网格一份 glTF。解压后请把同目录下的 shared.bin 和 glTF 一起保留。",
            "standalone/：项目已有的独立 GLB，包含角色、赛车、赛道生物、道具和场景摆件。",
            "collision/：每张赛道的原始碰撞 GLB。",
            "index.json：每个赛道网格的文件路径和地图中各实例的原始变换矩阵。",
            "同一地图内引用同一个网格的实例在 index.json 中全部保留。",
            "合批网格按来源文件中的结构导出，保留其成组几何。",
        )))
    catalog_path.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(catalog)} tracks, {sum(map(len, catalog.values()))} track meshes, {len(originals)} standalone models")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--catalog", type=Path, default=ROOT / "src/assets/track-mesh-catalog.json")
    args = parser.parse_args()
    export(args.archive, args.catalog)
# @origin: NyxKy
