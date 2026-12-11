"""
Creates the Blender file to draw Open Road's map in: art/map/open-road-map.blend.

    npm run map:blend        (writes art/map/source/ from the game, then runs this script)

Made from art/map/source/ (npm run map:source): the relief in use, the roads as the game lays
them, landmarks. Blender axes: x east, y north (the game's -z), z up; 1 unit = 1 metre.
The guide is docs/BLENDER-MAP.md. Export with export_map.py (kept inside the .blend as a text).
"""
import json
import os
import shutil
import sys
import time

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
SOURCE = os.path.join(HERE, "source")
OUT = os.path.join(HERE, "open-road-map.blend")

# Collections (French names: the user's language) and the road colours in the viewport.
COL_RELIEF = "Relief"
COL_ROADS = "Routes"
COL_MARKS = "Repères (ne pas modifier)"
COL_SEA = "Mer (repère)"
ROAD_COLOURS = {
    "highway": (0.95, 0.75, 0.1, 1),
    "road": (0.9, 0.9, 0.9, 1),
    "stage": (0.95, 0.35, 0.2, 1),
    "gravel": (0.75, 0.55, 0.35, 1),
}


def load():
    with open(os.path.join(SOURCE, "source.json")) as f:
        src = json.load(f)
    n = src["n"]
    base = np.fromfile(os.path.join(SOURCE, "base.f32"), dtype="<f4")
    current = np.fromfile(os.path.join(SOURCE, "current.f32"), dtype="<f4")
    assert base.size == n * n and current.size == n * n, "art/map/source is incomplete: run npm run map:source"
    return src, base, current


def collection(name, parent=None):
    c = bpy.data.collections.new(name)
    (parent or bpy.context.scene.collection).children.link(c)
    return c


def material(name, colour):
    m = bpy.data.materials.new(name)
    m.diffuse_color = colour
    bsdf = m.node_tree.nodes.get("Principled BSDF") if m.node_tree else None
    if bsdf:
        bsdf.inputs["Base Color"].default_value = colour
        bsdf.inputs["Roughness"].default_value = 0.9
    return m


def terrain(src, base, current, col):
    """The relief: an n x n grid, vertex i * n + j at game (x, z) = (i, j) * step - half."""
    n, step = src["n"], src["step"]
    half = (n - 1) * step / 2
    i, j = np.meshgrid(np.arange(n), np.arange(n), indexing="ij")
    co = np.empty((n * n, 3), dtype=np.float32)
    co[:, 0] = (i.ravel() * step - half)
    co[:, 1] = -(j.ravel() * step - half)
    co[:, 2] = current
    a = (i[:-1, :-1] * n + j[:-1, :-1]).ravel()
    # Counter-clockwise seen from above (Blender y is the game's -z): normals up.
    quads = np.stack([a, a + n, a + n + 1, a + 1], axis=1)
    quads = quads[:, ::-1].copy()
    me = bpy.data.meshes.new("Relief")
    me.vertices.add(n * n)
    me.vertices.foreach_set("co", co.ravel())
    me.loops.add(quads.size)
    me.loops.foreach_set("vertex_index", quads.ravel().astype(np.int32))
    me.polygons.add(len(quads))
    me.polygons.foreach_set("loop_start", np.arange(0, quads.size, 4, dtype=np.int32))
    me.update(calc_edges=True)
    # The generated relief, to tell on export what was changed.
    attr = me.attributes.new("or_base", "FLOAT", "POINT")
    attr.data.foreach_set("value", base.astype(np.float32))
    me.polygons.foreach_set("use_smooth", np.ones(len(quads), dtype=bool))
    ob = bpy.data.objects.new("Relief", me)
    ob["or_kind"] = "relief"
    ob["or_grid"] = [n, step]
    ob.data.materials.append(material("Relief", (0.36, 0.45, 0.26, 1)))
    col.objects.link(ob)
    return ob


def sea(src, col):
    size = src["size"]
    bpy.ops.mesh.primitive_plane_add(size=size, location=(0, 0, src["waterLevel"]))
    ob = bpy.context.active_object
    ob.name = "Mer"
    for c in ob.users_collection:
        c.objects.unlink(ob)
    col.objects.link(ob)
    m = material("Mer", (0.1, 0.3, 0.55, 1))
    ob.data.materials.append(m)
    ob.display_type = "SOLID"
    ob.color = (0.1, 0.3, 0.55, 0.6)
    ob.hide_select = True


def road(r, col, mats):
    cu = bpy.data.curves.new(r["id"], "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = 2.5
    cu.bevel_resolution = 0
    sp = cu.splines.new("POLY")
    pts = r["points"]
    sp.points.add(len(pts) - 1)
    for p, (x, z, y) in zip(sp.points, pts):
        p.co = (x, -z, y + 1.5, 1)
    sp.use_cyclic_u = bool(r["settings"].get("closed"))
    ob = bpy.data.objects.new(r["id"], cu)
    ob["or_kind"] = "road"
    # The road's settings, editable in Object properties > Custom Properties.
    for k, v in r["settings"].items():
        if k != "closed":
            ob[k] = v
    # As planned in the game: on export, only what differs from it is written.
    ob["or_base"] = json.dumps(r["base"]) if r["base"] else ""
    cu.materials.append(mats[r["kind"]])
    ob.color = ROAD_COLOURS[r["kind"]]
    col.objects.link(ob)


def landmarks(src, col):
    for l in src["landmarks"]:
        e = bpy.data.objects.new("Repère " + l["name"], None)
        e.empty_display_type = "SINGLE_ARROW"
        e.empty_display_size = 60
        e.location = (l["x"], -l["z"], l["y"])
        e.show_name = True
        e.hide_select = True
        col.objects.link(e)


def views():
    """Every 3D view: metres, far clipping (the map is 8 km), seen from above, objects coloured."""
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type != "VIEW_3D":
                    continue
                space.clip_start = 1
                space.clip_end = 40000
                space.shading.type = "SOLID"
                space.shading.color_type = "OBJECT"
                space.overlay.show_floor = False
                r3d = space.region_3d
                r3d.view_perspective = "PERSP"
                r3d.view_location = (0, 0, 0)
                r3d.view_distance = 11000
                r3d.view_rotation = (1, 0, 0, 0)


def main():
    src, base, current = load()
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "METERS"
    scene["or_repo"] = REPO
    relief = terrain(src, base, current, collection(COL_RELIEF))
    sea(src, collection(COL_SEA))
    roads = collection(COL_ROADS)
    mats = {k: material("Route " + k, c) for k, c in ROAD_COLOURS.items()}
    for r in src["roads"]:
        road(r, roads, mats)
    scene["or_planned_roads"] = [r["id"] for r in src["roads"] if r["base"]]
    landmarks(src, collection(COL_MARKS))
    # The export script, ready to run from the Scripting tab.
    with open(os.path.join(HERE, "export_map.py")) as f:
        text = bpy.data.texts.new("export_map.py")
        text.write(f.read())
    views()
    for ob in scene.objects:
        ob.select_set(False)
    bpy.context.view_layer.objects.active = relief
    if os.path.exists(OUT):
        # Never lose a map: the previous file is kept beside it, dated.
        old = OUT.replace(".blend", time.strftime("-%Y%m%d-%H%M%S.blend"))
        shutil.move(OUT, old)
        print(f"Previous map kept as {old}")
    bpy.ops.wm.save_as_mainfile(filepath=OUT, compress=True)
    print(f"Created {OUT}: {len(src['roads'])} roads, {len(src['landmarks'])} landmarks")


if __name__ == "__main__":
    main()
    sys.exit(0)
