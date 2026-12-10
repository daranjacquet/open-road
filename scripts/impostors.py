# Render tree impostors with Blender: each top-level object (variant) of each glTF in
# art/polyhaven/<id>/ from 8 directions round it, orthographic and level, against a transparent
# background, under soft even light; the 8 views side by side in one PNG per variant
# (art/impostors/<id>__<variant>.png) and their sizes in art/impostors/<id>__<variant>.json.
# Usage: blender -b -P scripts/impostors.py -- id [id ...]
import bpy, sys, json, math, os
from mathutils import Vector

ids = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = 'art/impostors'
os.makedirs(OUT, exist_ok=True)
FRAMES = 8
FW, FH = 256, 512


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            pass
    sc.render.film_transparent = True
    sc.view_settings.view_transform = 'Standard'
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[1].default_value = 1.0
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.85, 0.88, 0.92, 1)
    sc.world = world
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy = 2.2
    so = bpy.data.objects.new('sun', sun)
    so.rotation_euler = (math.radians(40), 0, math.radians(30))
    sc.collection.objects.link(so)
    return sc


def descendants(o):
    out = [o]
    for c in o.children:
        out += descendants(c)
    return out


for id_ in ids:
    sc = reset()
    bpy.ops.import_scene.gltf(filepath=f'art/polyhaven/{id_}/{id_}.gltf')
    roots = [o for o in sc.objects if o.parent is None and o.type in ('MESH', 'EMPTY')]
    # Alpha: cut-out leaves (hashed in EEVEE renders them crisp at this size).
    for m in bpy.data.materials:
        try:
            m.surface_render_method = 'DITHERED'
        except Exception:
            pass
    for root in roots:
        objs = descendants(root)
        for o in sc.objects:
            if o.type == 'MESH':
                o.hide_render = o not in objs
        # Bounds of this variant (world space).
        pts = [o.matrix_world @ Vector(c) for o in objs if o.type == 'MESH' for c in o.bound_box]
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        centre = (lo + hi) / 2
        width = max(hi.x - lo.x, hi.y - lo.y) * 1.02
        height = (hi.z - lo.z) * 1.02
        # Each frame fits the tree: 512 px tall, as wide as the tree's proportions call for.
        fw = max(128, min(1024, int(round(FH * width / height / 32)) * 32))
        cam_data = bpy.data.cameras.new('cam')
        cam_data.type = 'ORTHO'
        cam_data.ortho_scale = max(width, height * fw / FH) if fw >= FH else height * max(1.0, fw / FH)
        span = height
        cam = bpy.data.objects.new('cam', cam_data)
        sc.collection.objects.link(cam)
        sc.camera = cam
        sc.render.resolution_x = fw
        sc.render.resolution_y = FH
        frames = []
        name = root.name.replace('_LOD0', '')
        for k in range(FRAMES):
            a = 2 * math.pi * k / FRAMES
            d = span * 4
            cam.location = (centre.x + math.sin(a) * d, centre.y - math.cos(a) * d, lo.z + height / 2)
            cam.rotation_euler = (math.pi / 2, 0, a)
            path = os.path.abspath(f'{OUT}/_tmp_{k}.png')
            sc.render.filepath = path
            bpy.ops.render.render(write_still=True)
            frames.append(path)
        # Side by side into one atlas.
        atlas = bpy.data.images.new('atlas', fw * FRAMES, FH, alpha=True)
        px = [0.0] * (fw * FRAMES * FH * 4)
        for k, f in enumerate(frames):
            img = bpy.data.images.load(f)
            src = list(img.pixels)
            for y in range(FH):
                row = src[y * fw * 4:(y + 1) * fw * 4]
                start = (y * fw * FRAMES + k * fw) * 4
                px[start:start + fw * 4] = row
            bpy.data.images.remove(img)
            os.remove(f)
        atlas.pixels = px
        atlas.filepath_raw = os.path.abspath(f'{OUT}/{id_}__{name}.png')
        atlas.file_format = 'PNG'
        atlas.save()
        # Sizes: the frame is span*2 tall and span wide (m); the ground at its bottom edge.
        # The frame is `height` m tall (the tree's height with a small margin), frameW m wide.
        frame_h = height
        frame_w = height * fw / FH
        meta = {'id': id_, 'variant': name, 'frames': FRAMES, 'frameW': frame_w, 'frameH': frame_h, 'treeH': height / 1.02, 'treeW': width / 1.02}
        with open(f'{OUT}/{id_}__{name}.json', 'w') as fh:
            json.dump(meta, fh)
        bpy.data.objects.remove(cam)
        print('IMPOSTOR', id_, name, round(height, 2), 'm')
