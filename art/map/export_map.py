"""
Exports the map drawn in Blender to the game (docs/BLENDER-MAP.md).

In Blender: Scripting tab, choose export_map.py in the text editor, Run Script (the triangle).
Or headless:  blender -b art/map/open-road-map.blend -P art/map/export_map.py [-- --out DIR]

Writes only what differs from the game's own plan, so an untouched map changes nothing:
  - the relief, if it was changed: public/map/terrain-<hash>.bin (uint16, see blendermap.ts);
  - the roads redrawn, re-set or added: src/world/blender-map.json (which also names the relief).
"""
import hashlib
import json
import os
import re
import sys

import bpy
import numpy as np

# The relief file's height encoding: h = OFFSET + v * SCALE (2 cm steps, -100 m to 1210 m).
OFFSET = -100.0
SCALE = 0.02
# Below this (m) a height or a road point counts as unchanged.
SAME_HEIGHT = 0.05
SAME_POINT = 0.25
ROADS_COLLECTION = "Routes"
# The road settings the game reads, and their type.
SETTINGS = {
    "name": str, "width": float, "maxGrade": float, "smoothing": float, "lanes": int,
    "surface": str, "lines": bool, "guardrails": bool, "lamps": bool, "noBridges": bool,
}


def repo_dir():
    scene = bpy.context.scene
    if bpy.data.filepath:
        guess = os.path.normpath(os.path.join(os.path.dirname(bpy.data.filepath), "..", ".."))
        if os.path.exists(os.path.join(guess, "src", "world", "blendermap.ts")):
            return guess
    if "or_repo" in scene:
        return scene["or_repo"]
    raise RuntimeError("Projet Open Road introuvable : enregistre le fichier dans art/map/")


def out_dirs():
    """Where to write (public/map and src/world), or one folder given after `-- --out`."""
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if "--out" in argv:
        d = argv[argv.index("--out") + 1]
        os.makedirs(d, exist_ok=True)
        return d, d
    root = repo_dir()
    return os.path.join(root, "public", "map"), os.path.join(root, "src", "world")


def relief(report):
    """The relief's heights if it was changed, else None."""
    ob = next((o for o in bpy.data.objects if o.get("or_kind") == "relief"), None)
    if ob is None:
        report.append("Pas d'objet Relief : le relief du jeu reste celui généré.")
        return None, None
    n, step = ob["or_grid"]
    deps = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(deps)
    me = ev.to_mesh()
    try:
        if len(me.vertices) != n * n:
            raise RuntimeError(
                f"Le relief a {len(me.vertices)} sommets au lieu de {n * n} : on ne peut que le déplacer en hauteur "
                "(sculpter, éditer avec l'édition proportionnelle), pas ajouter ou supprimer des sommets."
            )
        co = np.empty(n * n * 3, dtype=np.float64)
        me.vertices.foreach_get("co", co)
        base = np.empty(n * n, dtype=np.float32)
        ob.data.attributes["or_base"].data.foreach_get("value", base)
    finally:
        ev.to_mesh_clear()
    co = co.reshape(-1, 3)
    m = np.array(ob.matrix_world)
    z = co @ m[2, :3] + m[2, 3]
    moved = np.abs(z - base)
    if moved.max() < SAME_HEIGHT:
        report.append("Relief : inchangé.")
        return None, (n, step)
    report.append(f"Relief : modifié ({int((moved >= SAME_HEIGHT).sum())} points, jusqu'à {moved.max():.1f} m).")
    lo, hi = z.min(), z.max()
    if lo < OFFSET or hi > OFFSET + 65535 * SCALE:
        report.append(f"  Attention : hauteurs de {lo:.0f} à {hi:.0f} m, ramenées entre {OFFSET:.0f} et {OFFSET + 65535 * SCALE:.0f} m.")
    v = np.clip(np.round((z - OFFSET) / SCALE), 0, 65535).astype("<u2")
    return v, (n, step)


def road_id(name):
    return re.sub(r"[^a-z0-9-]+", "-", name.lower()).strip("-") or "route"


def road_points(ob):
    """The first spline's points in the game's (x, z), metres."""
    sp = ob.data.splines[0] if ob.data.splines else None
    if sp is None:
        return None, False
    m = ob.matrix_world
    raw = [p.co for p in sp.bezier_points] if sp.type == "BEZIER" else [p.co.to_3d() for p in sp.points]
    pts = []
    for c in raw:
        w = m @ c
        pts.append([round(w.x, 2), round(-w.y, 2)])
    return pts, sp.use_cyclic_u


def settings_of(ob, report):
    out = {}
    for k, t in SETTINGS.items():
        if k not in ob:
            continue
        v = ob[k]
        try:
            v = t(v) if t is not bool else bool(v)
        except (TypeError, ValueError):
            report.append(f"  {ob.name} : réglage {k} illisible ({v!r}), ignoré.")
            continue
        out[k] = v
    return out


def roads(report):
    col = bpy.data.collections.get(ROADS_COLLECTION)
    if col is None:
        report.append(f"Pas de collection « {ROADS_COLLECTION} » : aucune route exportée.")
        return []
    out = []
    seen = set()
    planned = set(bpy.context.scene.get("or_planned_roads", []))
    for ob in col.all_objects:
        if ob.type != "CURVE":
            continue
        rid = road_id(ob.name)
        if rid in seen:
            report.append(f"  {ob.name} : deux routes portent le nom {rid}, la seconde est ignorée.")
            continue
        seen.add(rid)
        pts, closed = road_points(ob)
        if not pts or len(pts) < 2:
            report.append(f"  {ob.name} : moins de 2 points, ignorée.")
            continue
        settings = settings_of(ob, report)
        # (A copy of a road, Shift+D, carries the original's: it is a new road all the same.)
        base = json.loads(ob["or_base"]) if ob.get("or_base") and rid in planned else None
        if base:
            bp = base["points"]
            same_pts = len(bp) == len(pts) and max(max(abs(a[0] - b[0]), abs(a[1] - b[1])) for a, b in zip(pts, bp)) < SAME_POINT
            bs = base["settings"]
            same_set = all(settings.get(k) == bs.get(k) for k in SETTINGS) and closed == bool(bs.get("closed"))
            if same_pts and same_set:
                continue
            report.append(f"Route modifiée : {rid}")
        else:
            report.append(f"Route ajoutée : {rid}")
        entry = {"id": rid, "points": pts, **settings}
        if closed:
            entry["closed"] = True
        out.append(entry)
    missing = sorted(planned - seen)
    if missing:
        report.append("Routes du jeu absentes du fichier (le jeu les garde telles quelles) : " + ", ".join(missing))
    return out


def to_json(doc):
    """Indented, but a road's points one [x, z] per line (readable diffs)."""
    def dump(v, pad):
        inner = pad + "  "
        if isinstance(v, dict):
            if not v:
                return "{}"
            return "{\n" + ",\n".join(f"{inner}{json.dumps(k)}: {dump(x, inner)}" for k, x in v.items()) + "\n" + pad + "}"
        if isinstance(v, list) and v and not all(isinstance(x, (int, float)) for x in v):
            return "[\n" + ",\n".join(inner + dump(x, inner) for x in v) + "\n" + pad + "]"
        return json.dumps(v, ensure_ascii=False)
    return dump(doc, "") + "\n"


def export():
    report = []
    maps_dir, json_dir = out_dirs()
    heights, grid = relief(report)
    terrain = None
    if heights is not None:
        data = heights.tobytes()
        name = f"terrain-{hashlib.sha1(data).hexdigest()[:10]}.bin"
        os.makedirs(maps_dir, exist_ok=True)
        for f in os.listdir(maps_dir):
            if re.fullmatch(r"terrain-[0-9a-f]+\.bin", f) and f != name:
                os.remove(os.path.join(maps_dir, f))
        with open(os.path.join(maps_dir, name), "wb") as f:
            f.write(data)
        terrain = {"file": name, "n": grid[0], "step": grid[1], "offset": OFFSET, "scale": SCALE}
    elif os.path.isdir(maps_dir):
        for f in os.listdir(maps_dir):
            if re.fullmatch(r"terrain-[0-9a-f]+\.bin", f):
                os.remove(os.path.join(maps_dir, f))
    road_list = roads(report)
    doc = {"version": 1, "terrain": terrain, "roads": road_list}
    with open(os.path.join(json_dir, "blender-map.json"), "w") as f:
        f.write(to_json(doc))
    if terrain is None and not road_list:
        report.append("Rien de modifié : le jeu garde sa carte générée.")
    report.append("Export terminé. Dans le terminal : npm run bake:routes, puis recharge le jeu.")
    return report


def show(report):
    print("\n".join(["[Open Road] " + line for line in report]))
    if bpy.app.background:
        return

    def draw(menu, _context):
        for line in report:
            menu.layout.label(text=line)

    bpy.context.window_manager.popup_menu(draw, title="Export vers Open Road", icon="EXPORT")


try:
    show(export())
except RuntimeError as err:
    show([f"Export impossible : {err}"])
    if bpy.app.background:
        sys.exit(1)
