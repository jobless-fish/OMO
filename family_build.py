"""
OMO family scene - ORBIT hovering over Oppo, Obsio and Outo.

Run:  Scripting tab > open this file > Run Script, then press Space to play.

Builds the scene "FAMILY" from linked copies of the characters in the scenes
"OMO" and "ORBIT", so meshes and materials stay shared with the originals.
A missing scene is built first with omo_build.py / orbit_build.py, which must
sit in the same folder. Re-running replaces only "FAMILY".
"""
import math
import os
import runpy

import bpy
from mathutils import Quaternion, Vector

ORBIT_SCALE = 1.5
ORBIT_CENTER_Z = 2.02
SATELLITE_SCALE = 0.62
# name: (x, y, turn towards the centre in degrees, start of its sway in frames)
SATELLITES = {
    "Oppo": (-1.34, -0.1, 16, 0),
    "Obsio": (0.0, -0.45, 0, 48),
    "Outo": (1.34, -0.1, -16, 96),
}
SWAY_DEG = 2.5
LOOP = 576                       # same 24 s loop as ORBIT
LOOK_AT = Vector((0, 0, 1.3))


def folder():
    try:
        return os.path.dirname(os.path.abspath(__file__))
    except NameError:
        return ""


def ensure_sources(here):
    for scene, script in (("OMO", "omo_build.py"), ("ORBIT", "orbit_build.py")):
        if scene not in bpy.data.scenes:
            runpy.run_path(os.path.join(here, script), run_name="source")["build"]()


def fresh_scene():
    old = bpy.data.scenes.get("FAMILY")
    if old:
        old.name = "FAMILY_old"
    scene = bpy.data.scenes.new("FAMILY")
    bpy.context.window.scene = scene
    if old:
        for obj in list(old.collection.all_objects):
            bpy.data.objects.remove(obj)
        bpy.data.scenes.remove(old)
        for blocks in (bpy.data.collections, bpy.data.lights, bpy.data.cameras,
                       bpy.data.actions):
            for block in list(blocks):
                if block.name.startswith("FAMILY_") and (
                        block.users == 0 or blocks == bpy.data.collections):
                    blocks.remove(block)
    return scene


def copy_tree(source, collection, parent=None):
    """Linked copy of an object and its children; returns {original name: copy}."""
    obj = source.copy()
    obj.name = "FAMILY_" + source.name
    collection.objects.link(obj)
    obj.parent = parent
    copies = {source.name: obj}
    for child in source.children:
        copies.update(copy_tree(child, collection, obj))
    return copies


def build(here=None):
    ensure_sources(folder() if here is None else here)
    scene = fresh_scene()
    orbit_scene, omo_scene = bpy.data.scenes["ORBIT"], bpy.data.scenes["OMO"]

    def empty(name, collection, location):
        obj = bpy.data.objects.new("FAMILY_" + name, None)
        obj.empty_display_size = 0.2
        obj.location = location
        collection.objects.link(obj)
        return obj

    def group(name):
        collection = bpy.data.collections.new("FAMILY_" + name)
        scene.collection.children.link(collection)
        return collection

    # Studio: the same backdrop and softboxes as ORBIT's own scene.
    studio = group("Studio")
    for name in ("ORBIT_Backdrop", "ORBIT_Key", "ORBIT_StripRight", "ORBIT_StripLeft"):
        copy_tree(orbit_scene.objects[name], studio)
    backdrop = scene.objects["FAMILY_ORBIT_Backdrop"]

    # ORBIT keeps its own idle animation; a stand lifts and enlarges it.
    cast = group("ORBIT")
    core = orbit_scene.objects["ORBIT_Core"]
    base_z = 0.8                                  # CENTER_Z in orbit_build.py
    stand = empty("OrbitStand", cast, (0, 0, ORBIT_CENTER_Z - base_z * ORBIT_SCALE))
    stand.scale = (ORBIT_SCALE,) * 3
    copy_tree(core, cast, stand)

    bright = bpy.data.collections.new("FAMILY_Fill_Lit")
    for key, (x, y, turn, delay) in SATELLITES.items():
        cast = group(key)
        stand = empty(key + "Stand", cast, (x, y, 0))
        stand.scale = (SATELLITE_SCALE,) * 3
        stand.rotation_euler.z = math.radians(turn)
        copies = copy_tree(omo_scene.objects[key], cast, stand)
        root = copies[key]
        root.location = (0, 0, 0)
        # Gentle rocking on the base. Starting a cycle early keeps the loop seamless.
        for i in range(-1, 9):
            root.rotation_euler.y = math.radians(SWAY_DEG if i % 2 else -SWAY_DEG)
            root.keyframe_insert("rotation_euler", index=1, frame=1 + delay + i * LOOP // 6)
        root.animation_data.action.name = "FAMILY_%s_Sway" % key
        # Its neon light reaches only itself and the floor.
        lit = bpy.data.collections.new("FAMILY_%s_Lit" % key)
        for obj in list(copies.values()) + [backdrop]:
            lit.objects.link(obj)
        for obj in copies.values():
            bright.objects.link(obj)
        copies[key + "_Glow"].light_linking.receiver_collection = lit

    fill = bpy.data.lights.new("FAMILY_Fill", "AREA")
    fill.shape, fill.size, fill.size_y, fill.energy = "RECTANGLE", 7, 3, 620
    fill_obj = bpy.data.objects.new("FAMILY_Fill", fill)
    studio.objects.link(fill_obj)
    fill_obj.location = (-2.5, -8, 4.5)
    fill_obj.visible_glossy = False              # no extra box on the visors
    fill_obj.light_linking.receiver_collection = bright   # keeps the backdrop dark

    cam = bpy.data.cameras.new("FAMILY_Camera")
    cam.sensor_fit = "VERTICAL"
    cam.angle = math.radians(24)
    camera = bpy.data.objects.new("FAMILY_Camera", cam)
    studio.objects.link(camera)
    lift = math.radians(8)
    camera.location = LOOK_AT + Vector((0, -math.cos(lift), math.sin(lift))) * 8.6
    for obj in (fill_obj, camera):
        obj.rotation_euler = (LOOK_AT - obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera

    scene.world = orbit_scene.world
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 128
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1920, 1440
    scene.render.fps = 24
    scene.frame_start, scene.frame_end = 1, LOOP
    scene.frame_set(1)
    scene.view_settings.view_transform = "Standard"
    return scene


def show():
    """Frame the family from the front in the open 3D viewports."""
    for area in bpy.context.window.screen.areas:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            view = space.region_3d
            view.view_perspective = "PERSP"
            view.view_location = LOOK_AT
            view.view_rotation = Quaternion((1, 0, 0), math.radians(82))
            view.view_distance = 4.6
            space.shading.type = "MATERIAL"
            space.shading.use_scene_lights = space.shading.use_scene_world = True


if __name__ == "__main__":
    build()
    show()
