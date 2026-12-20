"""
ORBIT (Sphere Core) - generator for Blender. Same measurements as
omo-web/src/orbit-core.js.

Run:  Scripting tab > open this file > Run Script, then press Space to play.

Builds the scene "ORBIT"; other scenes are left alone and re-running replaces
only "ORBIT". Sphere diameter = 1. Front faces -Y, up is +Z.
The idle motion is a seamless 24 second loop.
"""
import math
import os

import bmesh
import bpy
from mathutils import Quaternion, Vector

# ------------------------------------------------------------------ settings

SPACE, PURPLE, BLUE = "#090A0F", "#4A148C", "#1A237E"
VISOR, LED, LOGO = "#0A0A0C", "#FFFFFF", "#D1D1D6"
RING = ["#FFD600", "#7C4DFF", "#00E676"]

R = 0.5
CENTER_Z = 0.8                       # height above the floor
VISOR_W, VISOR_H, VISOR_CORNER = 0.65, 0.38, 0.13
VISOR_Z = 0.15                       # raised so the ring passes below the face
VISOR_INSET = 0.016
LED_PITCH, LED_RADIUS = 0.022, 0.0088
LOGO_Z, LOGO_CAP_HEIGHT = -0.215, 0.046
LOGO_TRACKING = 1.15                 # about +100 (0.1 em)
LOGO_FONTS = [r"C:\Windows\Fonts\arialbd.ttf"]     # else Blender's font
RING_INNER_DIAMETER, RING_THICKNESS, RING_TILT_DEG = 1.45, 0.025, 20.0

FPS, LOOP = 24, 576                  # 24 s: one turn of the ring
GLYPHS = {
    "O": [".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
    "M": [".....", ".....", "#...#", "##.##", "#.#.#", "#...#", "#...#"],
}
FACE = "OMO"

# ------------------------------------------------------------------ geometry


def on_sphere(x, z, radius=R):
    """A front-view point (x, z) placed on the sphere at the given radius."""
    y = -math.sqrt(max(R * R - x * x - z * z, 0.0))
    return Vector((x, y, z)).normalized() * radius


def outline(grow=0.0, corner_steps=24, edge_steps=12):
    hw, hh, c = VISOR_W / 2 + grow, VISOR_H / 2 + grow, VISOR_CORNER + grow
    arcs = []
    for q, (sx, sz) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        arcs.append([(sx * (hw - c) + c * math.cos(a), sz * (hh - c) + c * math.sin(a))
                     for a in [(q + i / corner_steps) * math.pi / 2
                               for i in range(corner_steps + 1)]])
    points = []
    for q, arc in enumerate(arcs):
        (x0, z0), (x1, z1) = arc[-1], arcs[(q + 1) % 4][0]
        points += arc + [(x0 + (x1 - x0) * k / edge_steps, z0 + (z1 - z0) * k / edge_steps)
                         for k in range(1, edge_steps)]
    return points


def make_mesh(name, verts, faces):
    mesh = bpy.data.meshes.new("ORBIT_" + name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.update()
    return mesh


def loft(name, loops, cap):
    """Skin closed loops; `cap` is a point that closes the last one, or None."""
    n = len(loops[0])
    verts = [v for loop in loops for v in loop]
    faces = []
    for r in range(len(loops) - 1):
        for k in range(n):
            m = (k + 1) % n
            faces.append((r * n + k, r * n + m, (r + 1) * n + m, (r + 1) * n + k))
    if cap is not None:
        last = (len(loops) - 1) * n
        faces += [(last + k, last + (k + 1) % n, len(verts)) for k in range(n)]
        verts.append(cap)
    return make_mesh(name, verts, faces)


def body_mesh(rings=72):
    """The sphere, swept from the edge of the visor opening round to the back."""
    axis = on_sphere(0, VISOR_Z, 1.0)
    starts = [on_sphere(x, z + VISOR_Z, 1.0) for x, z in outline(0.003)]
    loops = []
    for i in range(rings):
        loop = []
        for d in starts:
            theta = axis.angle(d)
            turn = Quaternion(axis.cross(d), (math.pi - theta) * i / rings)
            loop.append(turn @ d * R)
        loops.append(loop)
    mesh = loft("Body", loops, axis * -R)
    mesh.flip_normals()              # swept outwards, so the winding is reversed
    return mesh


def visor_meshes():
    def loop(grow, radius):
        return [on_sphere(x, z + VISOR_Z, radius) for x, z in outline(grow)]
    deep = R - VISOR_INSET
    lip = loft("Lip", [loop(0.006, R - 0.0005), loop(0.004, R + 0.0015),
                       loop(0.001, R + 0.0012), loop(-0.002, R - 0.003),
                       loop(-0.005, deep - 0.001)], None)
    edge, steps = outline(-0.002), 24
    screen = loft("Screen", [[on_sphere(x * s, z * s + VISOR_Z, deep) for x, z in edge]
                             for s in [1 - i / steps for i in range(steps)]],
                  on_sphere(0, VISOR_Z, deep))
    return lip, screen


def face_mesh(sides=16):
    """Pixel LEDs, stored relative to the eye line so the face can blink."""
    origin = Vector((0, 0, VISOR_Z))
    columns = len(FACE) * 7 - 2
    verts, faces = [], []
    for g, glyph in enumerate(FACE):
        for row, line in enumerate(GLYPHS[glyph]):
            for col, cell in enumerate(line):
                if cell != "#":
                    continue
                x = (g * 7 + col - (columns - 1) / 2) * LED_PITCH
                z = VISOR_Z + (3 - row) * LED_PITCH
                first = len(verts)
                for s in range(sides):
                    a = 2 * math.pi * s / sides
                    verts.append(on_sphere(x + LED_RADIUS * math.cos(a),
                                           z + LED_RADIUS * math.sin(a),
                                           R - VISOR_INSET + 0.0012) - origin)
                faces.append(tuple(range(first, first + sides)))
    return make_mesh("Face", verts, faces)


def ring_mesh(major_steps=220, minor_steps=20):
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


def logo_mesh(scene):
    curve = bpy.data.curves.new("ORBIT_tmp", "FONT")
    curve.body = "ORBIT"
    curve.space_character = LOGO_TRACKING
    for path in LOGO_FONTS:
        if os.path.exists(path):
            curve.font = bpy.data.fonts.load(path, check_existing=True)
            break
    obj = bpy.data.objects.new("ORBIT_tmp", curve)
    scene.collection.objects.link(obj)
    layer = scene.view_layers[0]
    layer.update()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(layer.depsgraph))
    bpy.data.objects.remove(obj)
    bpy.data.curves.remove(curve)

    xs, ys = [v.co.x for v in mesh.vertices], [v.co.y for v in mesh.vertices]
    scale = LOGO_CAP_HEIGHT / (max(ys) - min(ys))
    mid_x, mid_y = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    half = (max(xs) - min(xs)) / 2 * scale
    bm = bmesh.new()
    bm.from_mesh(mesh)
    for v in bm.verts:
        v.co = ((v.co.x - mid_x) * scale, (v.co.y - mid_y) * scale, 0)
    # Cut into a fine grid so the flat letters can follow the sphere.
    for normal, limit in (((1, 0, 0), half), ((0, 1, 0), LOGO_CAP_HEIGHT / 2)):
        p = -limit + 0.008
        while p < limit:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:],
                                   plane_co=Vector(normal) * p, plane_no=normal)
            p += 0.008
    for v in bm.verts:
        v.co = on_sphere(v.co.x, v.co.y + LOGO_Z, R + 0.0012)
    bm.normal_update()
    for f in bm.faces:
        f.smooth = True
        if f.normal.y > 0:
            f.normal_flip()
    bm.to_mesh(mesh)
    bm.free()
    mesh.name = "ORBIT_Logo"
    mesh.materials.clear()
    return mesh


# ----------------------------------------------------------------- materials


def linear(hex_color):
    values = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
            for v in values] + [1.0]


def material(name, color, roughness=0.5, coat=0.0, metallic=0.0, emission=0.0):
    mat = bpy.data.materials.new("ORBIT_" + name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    rgba = linear(color)
    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1) if emission else rgba
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Coat Weight"].default_value = coat
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    if emission:
        bsdf.inputs["Specular IOR Level"].default_value = 0.0
        bsdf.inputs["Emission Color"].default_value = rgba
        bsdf.inputs["Emission Strength"].default_value = emission
    mat.diffuse_color = rgba
    return mat, bsdf


class Graph:
    """Small helpers to write shader maths as function calls."""

    def __init__(self, tree):
        self.tree = tree

    def node(self, kind, **props):
        node = self.tree.nodes.new(kind)
        for key, value in props.items():
            setattr(node, key, value)
        return node

    def plug(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def math(self, op, a, b=0.0, clamp=False):
        node = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.plug(node.inputs[0], a)
        self.plug(node.inputs[1], b)
        return node.outputs[0]

    def vec(self, op, a, b=None, scale=None):
        node = self.node("ShaderNodeVectorMath", operation=op)
        self.plug(node.inputs[0], a)
        if b is not None:
            self.plug(node.inputs[1], b)
        if scale is not None:
            self.plug(node.inputs["Scale"], scale)
        return node.outputs[0]

    def smooth(self, value, low, high, to_low=0.0, to_high=1.0):
        node = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
        self.plug(node.inputs["Value"], value)
        for name, v in (("From Min", low), ("From Max", high),
                        ("To Min", to_low), ("To Max", to_high)):
            node.inputs[name].default_value = v
        return node.outputs[0]

    def noise(self, vector, w, scale, detail, distortion=0.0):
        node = self.node("ShaderNodeTexNoise", noise_dimensions="4D")
        self.plug(node.inputs["Vector"], vector)
        self.plug(node.inputs["W"], w)
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = detail
        node.inputs["Distortion"].default_value = distortion
        return node.outputs[0]


def key(owner, path, values, linear_motion=False, index=-1):
    """Insert (frame, value) keys; default easing turns low/high pairs into waves."""
    for frame, value in values:
        if index >= 0:
            getattr(owner, path)[index] = value
        else:
            setattr(owner, path, value)
        owner.keyframe_insert(path, index=index, frame=frame)
    if linear_motion:
        action = owner.id_data.animation_data.action
        wanted = owner.path_from_id(path) if owner.id_data != owner else path
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in bag.fcurves:
                        if curve.data_path == wanted and index in (-1, curve.array_index):
                            for point in curve.keyframe_points:
                                point.interpolation = "LINEAR"


def galaxy_material():
    mat, bsdf = material("Galaxy", SPACE, roughness=0.08, coat=1.0)
    g = Graph(mat.node_tree)
    position = g.node("ShaderNodeTexCoord").outputs["Object"]
    geometry = g.node("ShaderNodeNewGeometry")
    # Direction into the glass: the view ray, bent towards the surface normal.
    inward = g.vec("NORMALIZE", g.vec("ADD",
                                      g.vec("SCALE", geometry.outputs["Incoming"], scale=-0.65),
                                      g.vec("SCALE", geometry.outputs["Normal"], scale=-0.35)))

    drift = g.node("ShaderNodeValue", label="Nebula drift").outputs[0]
    key(drift, "default_value", [(1, 0.0), (1 + LOOP // 2, 0.7), (1 + LOOP, 0.0)])
    clock = g.node("ShaderNodeValue", label="Twinkle clock").outputs[0]
    key(clock, "default_value", [(1, 0.0), (1 + LOOP, 2 * math.pi)], linear_motion=True)

    total = None
    # Nebula sampled at several depths, so it shifts like something inside the ball.
    for depth, weight in ((0.0, 0.75), (0.16, 0.65), (0.34, 0.55)):
        p = g.vec("ADD", position, g.vec("SCALE", inward, scale=depth))
        cloud = g.smooth(g.noise(p, drift, 3.6, 4.0, 0.7), 0.5, 0.76)
        hue = g.smooth(g.noise(g.vec("ADD", p, (7.0, 3.0, 5.0)), drift, 2.6, 1.0), 0.42, 0.58)
        mix = g.node("ShaderNodeMix", data_type="RGBA")
        colors = [s for s in mix.inputs if s.type == "RGBA"]
        g.plug(mix.inputs[0], hue)
        colors[0].default_value, colors[1].default_value = linear(BLUE), linear(PURPLE)
        tint = next(s for s in mix.outputs if s.type == "RGBA")
        layer = g.vec("SCALE", tint, scale=g.math("MULTIPLY", cloud, weight * 1.9))
        total = layer if total is None else g.vec("ADD", total, layer)

    # Keep stars off the lettering, where one can read as punctuation.
    split = g.node("ShaderNodeSeparateXYZ")
    g.plug(split.inputs[0], position)
    away_x = g.math("SUBTRACT", g.math("ABSOLUTE", split.outputs[0]), 0.14)
    away_z = g.math("SUBTRACT", g.math("ABSOLUTE",
                                       g.math("SUBTRACT", split.outputs[2], LOGO_Z)), 0.035)
    clear = g.smooth(g.math("MAXIMUM", away_x, away_z), 0.0, 0.02)

    for depth, scale, size, power in ((0.0, 24.0, 0.13, 2.6), (0.07, 34.0, 0.14, 1.4),
                                      (0.16, 44.0, 0.15, 0.8)):
        p = g.vec("ADD", position, g.vec("SCALE", inward, scale=depth))
        cells = g.node("ShaderNodeTexVoronoi")
        g.plug(cells.inputs["Vector"], p)
        cells.inputs["Scale"].default_value = scale
        dot = g.smooth(cells.outputs["Distance"], 0.0, size, 1.0, 0.0)
        rand = g.node("ShaderNodeSeparateXYZ")
        g.plug(rand.inputs[0], cells.outputs["Color"])
        # Whole numbers of twinkles per loop keep the animation seamless.
        beats = g.math("FLOOR", g.math("ADD", g.math("MULTIPLY", rand.outputs[0], 9.0), 3.0))
        phase = g.math("ADD", g.math("MULTIPLY", clock, beats),
                       g.math("MULTIPLY", rand.outputs[1], 2 * math.pi))
        twinkle = g.math("ADD", g.math("MULTIPLY", g.math("SINE", phase), 0.42), 0.58)
        some = g.smooth(rand.outputs[2], 0.45, 0.8)
        glow = g.math("MULTIPLY", g.math("MULTIPLY", dot, twinkle),
                      g.math("MULTIPLY", some, power))
        star = g.vec("SCALE", (0.82, 0.86, 0.95), scale=g.math("MULTIPLY", glow, clear))
        total = g.vec("ADD", total, star)

    g.plug(bsdf.inputs["Emission Color"], total)
    bsdf.inputs["Emission Strength"].default_value = 1.0
    return mat


def ring_material(name, strength):
    mat, bsdf = material(name, RING[0], emission=strength)
    g = Graph(mat.node_tree)
    gradient = g.node("ShaderNodeTexGradient", gradient_type="RADIAL")
    g.plug(gradient.inputs[0], g.node("ShaderNodeTexCoord").outputs["Object"])
    ramp = g.node("ShaderNodeValToRGB")
    g.plug(ramp.inputs[0], next(s for s in gradient.outputs if s.type == "VALUE"))
    ramp.color_ramp.interpolation = "EASE"
    stops = ramp.color_ramp.elements
    stops[0].position, stops[1].position = 0.0, 1.0
    stops[0].color = stops[1].color = linear(RING[0])
    stops.new(1 / 3).color = linear(RING[1])
    stops.new(2 / 3).color = linear(RING[2])
    g.plug(bsdf.inputs["Emission Color"], ramp.outputs[0])
    return mat


# --------------------------------------------------------------------- scene


def fresh_scene():
    old = bpy.data.scenes.get("ORBIT")
    if old:
        old.name = "ORBIT_old"
    scene = bpy.data.scenes.new("ORBIT")
    bpy.context.window.scene = scene
    if old:
        for obj in list(old.collection.all_objects):
            bpy.data.objects.remove(obj)
        bpy.data.scenes.remove(old)
        for blocks in (bpy.data.meshes, bpy.data.materials, bpy.data.lights,
                       bpy.data.cameras, bpy.data.worlds, bpy.data.actions):
            for block in list(blocks):
                if block.name.startswith("ORBIT_") and block.users == 0:
                    blocks.remove(block)
    return scene


def build():
    scene = fresh_scene()

    def add(name, data, parent=None, mat=None, location=(0, 0, 0)):
        obj = bpy.data.objects.new("ORBIT_" + name, data)
        scene.collection.objects.link(obj)
        obj.parent, obj.location = parent, location
        if mat:
            data.materials.append(mat)
        return obj

    core = add("Core", None, location=(0, 0, CENTER_Z))
    core.empty_display_size = 0.15
    lip, screen = visor_meshes()
    add("Body", body_mesh(), core, galaxy_material())
    add("Lip", lip, core, material("Lip", "#4A4B54", roughness=0.28, metallic=1.0)[0])
    add("Visor", screen, core, material("Visor", VISOR, roughness=0.1, coat=1.0)[0])
    face = add("Face", face_mesh(), core, material("LED", LED, emission=1.0)[0],
               (0, 0, VISOR_Z))
    add("Logo", logo_mesh(scene), core, material("Logo", LOGO, emission=0.85)[0])

    tilt = add("RingTilt", None, core)
    tilt.empty_display_size = 0.1
    tilt.rotation_euler.y = -math.radians(RING_TILT_DEG)
    ring = add("Ring", ring_mesh(), tilt, ring_material("Ring", 1.0))
    # Render-only twin: casts the neon light while the visible ring keeps its HEX colors.
    glow = add("RingGlow", ring_mesh(), ring, ring_material("RingGlow", 9.0))
    glow.visible_camera = glow.visible_glossy = glow.visible_shadow = False

    # Idle motion: four floats, six breaths and one ring turn per loop.
    float_step, breath_step = LOOP // 8, LOOP // 12
    key(core, "location", [(1 + i * float_step, CENTER_Z + (0.032 if i % 2 else -0.032))
                           for i in range(9)], index=2)
    key(core, "scale", [(1 + i * breath_step, (s, s, s))
                        for i in range(13) for s in [1.006 if i % 2 else 0.994]])
    key(ring, "rotation_euler", [(1, 0.0), (1 + LOOP, -2 * math.pi)],
        linear_motion=True, index=2)
    for start in (80, 210, 222, 390, 505):
        key(face, "scale", [(start, 1.0), (start + 3, 0.04), (start + 6, 1.0)], index=2)

    studio(scene, add)
    return scene


def studio(scene, add):
    profile = [(-12, 0), (4, 0)]
    profile += [(4 + 3 * math.sin(a), 3 - 3 * math.cos(a))
                for a in [math.pi / 2 * i / 16 for i in range(1, 17)]] + [(7, 14)]
    verts = [(x, y, z) for y, z in profile for x in (-20, 20)]
    faces = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(profile) - 1)]
    add("Backdrop", make_mesh("Backdrop", verts, faces),
        mat=material("Backdrop", "#6A6B75", roughness=0.9)[0])

    target = Vector((0, 0, CENTER_Z))
    for name, loc, size, power in (("Key", (-3.6, 0.6, 9), (5, 3.4), 520),
                                   ("StripRight", (8, 1.5, 2.3), (1.4, 6), 130),
                                   ("StripLeft", (-8, 2, 0.6), (1.2, 5), 50),
                                   ("Fill", (0, -9, 6), (6, 2), 60)):
        light = bpy.data.lights.new("ORBIT_" + name, "AREA")
        light.shape, light.energy = "RECTANGLE", power
        light.size, light.size_y = size
        obj = add(name, light, location=loc)
        obj.rotation_euler = (target - obj.location).to_track_quat("-Z", "Y").to_euler()
    bpy.data.objects["ORBIT_Fill"].visible_glossy = False   # no extra box on the visor

    world = bpy.data.worlds.new("ORBIT_World")
    if world.node_tree is None:
        world.use_nodes = True
    sky = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs[0].default_value = (0.8, 0.85, 1.0, 1)
    sky.inputs[1].default_value = 0.12
    scene.world = world

    cam = bpy.data.cameras.new("ORBIT_Camera")
    cam.sensor_fit = "VERTICAL"
    cam.angle = math.radians(24)
    distance, lift = 0.88 / math.tan(math.radians(12)) + 0.3, math.radians(10)
    look = target - Vector((0, 0, 0.14))
    obj = add("Camera", cam, location=look + Vector((0, -math.cos(lift), math.sin(lift))) * distance)
    obj.rotation_euler = (look - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = obj

    scene.render.engine = "CYCLES"
    scene.cycles.samples = 128
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1600, 1200
    scene.render.fps = FPS
    scene.frame_start, scene.frame_end = 1, LOOP
    scene.frame_set(1)
    scene.view_settings.view_transform = "Standard"   # keeps the HEX colors exact


def show():
    """Frame ORBIT from the front in the open 3D viewports."""
    for area in bpy.context.window.screen.areas:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            view = space.region_3d
            view.view_perspective = "PERSP"
            view.view_location = (0, 0, CENTER_Z - 0.05)
            view.view_rotation = Quaternion((1, 0, 0), math.radians(80))
            view.view_distance = 1.9
            space.shading.type = "MATERIAL"
            space.shading.use_scene_lights = space.shading.use_scene_world = True


if __name__ == "__main__":
    build()
    show()
