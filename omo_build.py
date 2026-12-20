"""
One More Orbit (OMO) - character generator for Blender.

Run:  Scripting tab > open this file > Run Script
  or  blender -b -P omo_build.py -- --export --render

Builds Oppo / Obsio / Outo side by side in their own scene named "OMO".
Other scenes in the file are left alone; re-running replaces only "OMO".
Units: body width = 1.0. Front faces -Y, up is +Z, the base sits on Z = 0.
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

# ------------------------------------------------------------------ settings

PERSONAS = [
    # key,    engraved label, signature color, left eye, mouth, right eye
    ("Oppo",  "OPPO",  "#FFD600", "O", "M", "O"),
    ("Obsio", "OBSIO", "#7C4DFF", "O", "_", "O"),
    ("Outo",  "OUTO",  "#00E676", "^", "M", "^"),
]

BODY_COLOR = "#F5F5F7"
VISOR_COLOR = "#0A0A0C"
LOGO_COLOR = "#2C2C2E"

WIDTH = 1.0
HEIGHT = 1.65               # final height, after the base is cut flat
BASE_DIAMETER = 0.35

VISOR_TOP_GAP = 0.15        # fraction of HEIGHT above the visor
VISOR_HEIGHT = 0.38         # fraction of HEIGHT
VISOR_WIDTH = 0.78          # not in the spec: seen from the front
VISOR_CORNER = 0.22
VISOR_RAISE = 0.012

RING_INNER_DIAMETER = 1.35
RING_THICKNESS = 0.025
RING_TILT_DEG = 20.0        # rises from lower left to upper right
RING_Z = HEIGHT / 2

LOGO_Z = 0.62               # on the straight wall, below the visor
LOGO_CAP_HEIGHT = 0.058
LOGO_TRACKING = 1.45
LOGO_FONTS = [r"C:\Windows\Fonts\seguisb.ttf",
              "/System/Library/Fonts/Helvetica.ttc"]  # else Blender's font

LED_PITCH = 0.027
LED_RADIUS = 0.0112
LED_GAP_COLUMNS = 2

SPACING = 1.9               # distance between characters in the line-up

GLYPHS = {                  # 5 x 7 dot matrix
    "O": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    "^": [".....", "..#..", ".#.#.", "#...#", ".....", ".....", "....."],
    "M": [".....", ".....", "#...#", "##.##", "#.#.#", "#...#", "#...#"],
    "_": [".....", ".....", ".....", ".....", ".....", ".....", "#####"],
}

# ------------------------------------------------------------------ geometry

R = WIDTH / 2
BASE_R = BASE_DIAMETER / 2
Z_LOW = math.sqrt(R * R - BASE_R * BASE_R)   # centre of the lower sphere
Z_HIGH = HEIGHT - R                          # centre of the upper sphere
VISOR_Z1 = HEIGHT * (1 - VISOR_TOP_GAP)
VISOR_Z0 = VISOR_Z1 - HEIGHT * VISOR_HEIGHT
VISOR_ZC = (VISOR_Z0 + VISOR_Z1) / 2


def on_body(x, z, offset=0.0):
    """Project a front-view point onto the capsule, pushed out by offset."""
    axis_z = min(max(z, Z_LOW), Z_HIGH)
    dz = z - axis_z
    y = -math.sqrt(max(R * R - x * x - dz * dz, 0.0))
    normal = Vector((x, y, dz)) / R
    return Vector((0, 0, axis_z)) + normal * (R + offset)


def make_mesh(name, verts, faces, flat=()):
    mesh = bpy.data.meshes.new("OMO_" + name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    for i, poly in enumerate(mesh.polygons):
        poly.use_smooth = i not in flat
    mesh.update()
    return mesh


def body_mesh(segments=128, arc_steps=28, wall_steps=6):
    profile = []
    start = -math.acos(BASE_R / R)
    for i in range(arc_steps + 1):
        a = start * (1 - i / arc_steps)
        profile.append((R * math.cos(a), Z_LOW + R * math.sin(a)))
    for i in range(1, wall_steps):
        profile.append((R, Z_LOW + (Z_HIGH - Z_LOW) * i / wall_steps))
    for i in range(arc_steps):
        a = math.pi / 2 * i / arc_steps
        profile.append((R * math.cos(a), Z_HIGH + R * math.sin(a)))

    verts, faces = [], []
    for r, z in profile:
        for s in range(segments):
            a = 2 * math.pi * s / segments
            verts.append((r * math.cos(a), r * math.sin(a), z))
    for p in range(len(profile) - 1):
        for s in range(segments):
            n = (s + 1) % segments
            faces.append((p * segments + s, p * segments + n,
                          (p + 1) * segments + n, (p + 1) * segments + s))
    top = len(verts)
    verts.append((0, 0, HEIGHT))
    last = (len(profile) - 1) * segments
    for s in range(segments):
        faces.append((last + s, last + (s + 1) % segments, top))
    faces.append(tuple(reversed(range(segments))))
    return make_mesh("Body", verts, faces, flat={len(faces) - 1})


def visor_mesh(rings=40, corner_steps=20, edge_steps=8):
    hw, hh, c = VISOR_WIDTH / 2, (VISOR_Z1 - VISOR_Z0) / 2, VISOR_CORNER
    corners = [(hw - c, hh - c, 0), (c - hw, hh - c, 90),
               (c - hw, c - hh, 180), (hw - c, c - hh, 270)]
    arcs = []
    for cx, cz, deg in corners:
        arcs.append([(cx + c * math.cos(math.radians(deg + 90 * i / corner_steps)),
                      cz + c * math.sin(math.radians(deg + 90 * i / corner_steps)))
                     for i in range(corner_steps + 1)])
    outline = []
    for i, arc in enumerate(arcs):
        outline += arc
        (x0, z0), (x1, z1) = arc[-1], arcs[(i + 1) % 4][0]
        outline += [(x0 + (x1 - x0) * k / edge_steps, z0 + (z1 - z0) * k / edge_steps)
                    for k in range(1, edge_steps)]

    verts, faces, n = [on_body(0, VISOR_ZC, VISOR_RAISE)], [], len(outline)
    for r in range(1, rings + 1):
        s = 1 - (1 - r / rings) ** 2.5       # denser towards the rounded edge
        offset = -0.004 + (VISOR_RAISE + 0.004) * math.sqrt(max(1 - s ** 24, 0))
        verts += [on_body(x * s, VISOR_ZC + z * s, offset) for x, z in outline]
    for k in range(n):
        faces.append((0, 1 + k, 1 + (k + 1) % n))
    for r in range(rings - 1):
        a, b = 1 + r * n, 1 + (r + 1) * n
        for k in range(n):
            m = (k + 1) % n
            faces.append((a + k, b + k, b + m, a + m))
    return make_mesh("Visor", verts, faces)


def ring_mesh(major_steps=192, minor_steps=16):
    minor = RING_THICKNESS / 2
    major = RING_INNER_DIAMETER / 2 + minor
    verts, faces = [], []
    for i in range(major_steps):
        a = 2 * math.pi * i / major_steps
        for j in range(minor_steps):
            b = 2 * math.pi * j / minor_steps
            d = major + minor * math.cos(b)
            verts.append((d * math.cos(a), d * math.sin(a), minor * math.sin(b)))
    for i in range(major_steps):
        i2 = (i + 1) % major_steps
        for j in range(minor_steps):
            j2 = (j + 1) % minor_steps
            faces.append((i * minor_steps + j, i2 * minor_steps + j,
                          i2 * minor_steps + j2, i * minor_steps + j2))
    return make_mesh("Ring", verts, faces)


def face_mesh(key, symbols, sides=16):
    columns = len(symbols) * 5 + (len(symbols) - 1) * LED_GAP_COLUMNS
    verts, faces = [], []
    for g, symbol in enumerate(symbols):
        for row, line in enumerate(GLYPHS[symbol]):
            for col, cell in enumerate(line):
                if cell != "#":
                    continue
                x = (g * (5 + LED_GAP_COLUMNS) + col - (columns - 1) / 2) * LED_PITCH
                z = VISOR_ZC + (3 - row) * LED_PITCH
                first = len(verts)
                for s in range(sides):
                    a = 2 * math.pi * s / sides
                    verts.append(on_body(x + LED_RADIUS * math.cos(a),
                                         z + LED_RADIUS * math.sin(a),
                                         VISOR_RAISE + 0.0015))
                faces.append(tuple(range(first, first + sides)))
    return make_mesh(key + "_Face", verts, faces)


def logo_mesh(key, text, scene):
    curve = bpy.data.curves.new("OMO_tmp", "FONT")
    curve.body = text
    curve.align_x = "CENTER"
    curve.space_character = LOGO_TRACKING
    for path in LOGO_FONTS:
        if os.path.exists(path):
            curve.font = bpy.data.fonts.load(path, check_existing=True)
            break
    obj = bpy.data.objects.new("OMO_tmp", curve)
    scene.collection.objects.link(obj)
    layer = scene.view_layers[0]
    layer.update()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(layer.depsgraph))
    bpy.data.objects.remove(obj)
    bpy.data.curves.remove(curve)

    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    scale = LOGO_CAP_HEIGHT / (max(ys) - min(ys))
    mid_x, mid_y = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    half = (max(xs) - min(xs)) / 2 * scale

    bm = bmesh.new()
    bm.from_mesh(mesh)
    for v in bm.verts:
        v.co = ((v.co.x - mid_x) * scale, (v.co.y - mid_y) * scale, 0)
    # Cut into narrow strips so flat letters can follow the curved wall.
    x = -half + 0.01
    while x < half:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:],
                               plane_co=(x, 0, 0), plane_no=(1, 0, 0))
        x += 0.01
    for v in bm.verts:
        angle = v.co.x / R                    # wrap by arc length
        v.co = on_body(R * math.sin(angle), LOGO_Z + v.co.y, 0.0015)
    bm.normal_update()
    for f in bm.faces:
        f.smooth = True
        if f.normal.y > 0:
            f.normal_flip()
    bm.to_mesh(mesh)
    bm.free()
    mesh.name = "OMO_" + key + "_Logo"
    mesh.materials.clear()
    return mesh


# ----------------------------------------------------------------- materials

def linear(hex_color):
    values = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
            for v in values] + [1.0]


def material(name, color, roughness=0.5, coat=0.0, emission=0.0):
    mat = bpy.data.materials.new("OMO_" + name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    rgba = linear(color)
    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1) if emission else rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    if emission:
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
        bsdf.inputs["Emission Color"].default_value = rgba
        bsdf.inputs["Emission Strength"].default_value = emission
    mat.diffuse_color = rgba
    return mat


# --------------------------------------------------------------------- scene

def fresh_scene():
    old = bpy.data.scenes.get("OMO")
    if old:
        old.name = "OMO_old"
    scene = bpy.data.scenes.new("OMO")
    bpy.context.window.scene = scene
    if old:
        for obj in list(old.collection.all_objects):
            bpy.data.objects.remove(obj)
        bpy.data.scenes.remove(old)
        for blocks in (bpy.data.meshes, bpy.data.materials, bpy.data.lights,
                       bpy.data.cameras, bpy.data.collections, bpy.data.worlds):
            for block in list(blocks):
                if block.name.startswith("OMO_") and block.users == 0:
                    blocks.remove(block)
    return scene


def add(collection, name, data, parent=None, mat=None, location=(0, 0, 0)):
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.parent = parent
    obj.location = location
    if mat:
        # Object-level slots let the three characters share one mesh.
        if not data.materials:
            data.materials.append(None)
        obj.material_slots[0].link = "OBJECT"
        obj.material_slots[0].material = mat
    return obj


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat("-Z", "Y").to_euler()


def build():
    scene = fresh_scene()
    body, visor, ring = body_mesh(), visor_mesh(), ring_mesh()
    white = material("Body", BODY_COLOR, roughness=0.55)
    glass = material("Visor", VISOR_COLOR, roughness=0.12, coat=1.0)
    ink = material("Logo", LOGO_COLOR, roughness=0.6)

    roots = {}
    for i, (key, label, color, *symbols) in enumerate(PERSONAS):
        col = bpy.data.collections.new("OMO_" + key)
        scene.collection.children.link(col)
        root = add(col, key, None, location=((i - 1) * SPACING, 0, 0))
        root.empty_display_size = 0.2
        root["persona"], root["color"] = key, color
        neon = material(key + "_Neon", color, emission=1.0)
        add(col, key + "_Body", body, root, white)
        add(col, key + "_Visor", visor, root, glass)
        add(col, key + "_Face", face_mesh(key, symbols), root, neon)
        add(col, key + "_Logo", logo_mesh(key, label, scene), root, ink)
        orbit = add(col, key + "_Ring", ring, root, neon, (0, 0, RING_Z))
        orbit.rotation_euler.y = -math.radians(RING_TILT_DEG)
        # Render-only twin: spills neon light while the visible ring keeps its exact color.
        glow = add(col, key + "_Glow", ring, root,
                   material(key + "_Glow", color, emission=14.0), (0, 0, RING_Z))
        glow.rotation_euler = orbit.rotation_euler
        glow.visible_camera = glow.visible_glossy = glow.visible_shadow = False
        glow["render_only"] = True
        roots[key] = root

    studio(scene)
    # Each glow lights only its own character and the floor, not its neighbours.
    for key, root in roots.items():
        lit = bpy.data.collections.new("OMO_" + key + "_Lit")
        for obj in list(root.children) + [bpy.data.objects["OMO_Backdrop"]]:
            lit.objects.link(obj)
        bpy.data.objects[key + "_Glow"].light_linking.receiver_collection = lit
    return scene, roots


def studio(scene):
    col = bpy.data.collections.new("OMO_Studio")
    scene.collection.children.link(col)

    # Floor that curves up into a backdrop.
    profile = [(-12, 0), (4, 0)]
    profile += [(4 + 3 * math.sin(a), 3 - 3 * math.cos(a))
                for a in [math.pi / 2 * i / 16 for i in range(1, 17)]] + [(7, 14)]
    verts = [(x, y, z) for y, z in profile for x in (-20, 20)]
    faces = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(profile) - 1)]
    add(col, "OMO_Backdrop", make_mesh("Backdrop", verts, faces),
        mat=material("Backdrop", "#55565E", roughness=0.9))

    for name, loc, size, power in (("Key", (-4, -5, 6), 4, 390),
                                   ("Fill", (5, -5, 3), 5, 150),
                                   ("Rim", (2, 3.5, 5), 3, 200)):
        light = bpy.data.lights.new("OMO_" + name, "AREA")
        light.size, light.energy = size, power
        aim(add(col, "OMO_" + name, light, location=loc), (0, 0, 0.8))

    world = bpy.data.worlds.new("OMO_World")
    if world.node_tree is None:
        world.use_nodes = True
    sky = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs[0].default_value = (0.8, 0.85, 1.0, 1)
    sky.inputs[1].default_value = 0.25
    scene.world = world

    for name, loc, target, lens in (
            ("Lineup", (0, -11, 1.75), (0, 0, 0.8), 68),
            ("Hero", (-SPACING - 1.7, -5.2, 1.7), (-SPACING, 0, 0.82), 78)):
        cam = bpy.data.cameras.new("OMO_" + name)
        cam.lens = lens
        aim(add(col, "OMO_Cam_" + name, cam, location=loc), target)
    scene.camera = bpy.data.objects["OMO_Cam_Lineup"]

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 128
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
    scene.view_settings.view_transform = "Standard"   # keeps the HEX colors exact


# -------------------------------------------------------------------- output

def export_glb(roots, folder):
    """One GLB per character, centred on the origin, without render-only parts."""
    paths = []
    layer = bpy.context.view_layer
    for key, root in roots.items():
        for obj in layer.objects:
            obj.select_set(False)
        home = root.location.copy()
        root.location = (0, 0, 0)
        for obj in [root] + list(root.children):
            obj.select_set(not obj.get("render_only"))
        layer.objects.active = root
        path = os.path.join(folder, "omo_%s.glb" % key.lower())
        bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                                  use_active_scene=True,
                                  export_extras=True, export_animations=False)
        root.location = home
        paths.append(path)
    return paths


def render(scene, camera, path, size=(1920, 1080), samples=128, only=None):
    for key, *_ in PERSONAS:
        bpy.data.collections["OMO_" + key].hide_render = only not in (None, key)
    scene.camera = bpy.data.objects[camera]
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.cycles.samples = samples
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    for key, *_ in PERSONAS:
        bpy.data.collections["OMO_" + key].hide_render = False


if __name__ == "__main__":
    scene, roots = build()
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    here = os.path.dirname(os.path.abspath(__file__))
    if "--export" in args:
        export_glb(roots, here)
    if "--render" in args:
        render(scene, "OMO_Cam_Lineup", os.path.join(here, "omo_lineup.png"))
        render(scene, "OMO_Cam_Hero", os.path.join(here, "omo_hero.png"), (1200, 1200), only="Oppo")
