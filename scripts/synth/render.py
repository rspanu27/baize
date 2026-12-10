"""
Renders Baize's synthetic scenes (scenes.ts -> JSON) with Blender's path tracer, as a phone
would photograph them, and writes the exact label of every ball.

Usage (Blender 4.x):
  blender -b -P scripts/synth/render.py -- <scenes.json> <out-dir> [--samples N] [--only ID]

For each scene it writes <id>.jpg (the photo), <id>.json (every ball: kind, table position,
its box in the picture and how much of it is visible; the table's four nose corners in the
picture) and <id>-boxes.png (the photo with the boxes drawn, for checking).

Everything is built from the scene file; nothing is downloaded. The room lighting uses one of
the HDR images that ship with Blender (studiolights/world), which are CC0.
"""

import glob
import json
import math
import os
import random
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector
from bpy_extras.object_utils import world_to_camera_view


# --------------------------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------------------------


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h, scale=1.0):
    h = h.lstrip("#")
    return tuple(srgb_to_linear(int(h[i : i + 2], 16) / 255.0) * scale for i in (0, 2, 4)) + (1.0,)


def kelvin_rgb(k):
    """Approximate colour of a black body (Tanner Helland's fit), linear RGB."""
    t = k / 100.0
    r = 255.0 if t <= 66 else 329.698727446 * ((t - 60) ** -0.1332047592)
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * ((t - 60) ** -0.0755148492)
    b = 255.0 if t >= 66 else (0.0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307)
    clamp = lambda v: max(0.0, min(255.0, v)) / 255.0
    return (srgb_to_linear(clamp(r)), srgb_to_linear(clamp(g)), srgb_to_linear(clamp(b)))


def new_object(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def box(name, x0, y0, z0, x1, y1, z1, mat=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x = x0 if v.co.x < 0 else x1
        v.co.y = y0 if v.co.y < 0 else y1
        v.co.z = z0 if v.co.z < 0 else z1
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    return obj


def prism(name, points, z0, z_top, mat=None):
    """A vertical prism over a 2D polygon; z_top is a number or one height per point."""
    bm = bmesh.new()
    tops = z_top if isinstance(z_top, (list, tuple)) else [z_top] * len(points)
    bottom = [bm.verts.new((x, y, z0)) for x, y in points]
    top = [bm.verts.new((x, y, z)) for (x, y), z in zip(points, tops)]
    n = len(points)
    bm.faces.new(list(reversed(bottom)))
    bm.faces.new(top)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([bottom[i], bottom[j], top[j], top[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh)
    if mat:
        obj.data.materials.append(mat)
    return obj


def cylinder(name, x, y, r, z0, z1, mat=None, segments=48):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=r, radius2=r, depth=z1 - z0)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = new_object(name, mesh)
    obj.location = (x, y, (z0 + z1) / 2)
    if mat:
        obj.data.materials.append(mat)
    return obj


def subtract(target, cutters):
    for c in cutters:
        mod = target.modifiers.new("cut", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        mod.object = c
        c.hide_render = True
        c.hide_viewport = True


# --------------------------------------------------------------------------------------------
# Materials
# --------------------------------------------------------------------------------------------


def principled(name, colour, roughness=0.5, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = colour
    bsdf.inputs["Roughness"].default_value = roughness
    for k, v in inputs.items():
        bsdf.inputs[k].default_value = v
    return mat


def cloth_material(hex_colour, wear, rnd):
    mat = principled("cloth", hex_rgb(hex_colour), 0.85)
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Sheen Weight"].default_value = 0.35
    bsdf.inputs["Sheen Roughness"].default_value = 0.5
    bsdf.inputs["Sheen Tint"].default_value = hex_rgb(hex_colour, 1.2)
    # Worn cloth: large blotches a little lighter, a fine fibre texture for the bump.
    coord = nt.nodes.new("ShaderNodeTexCoord")
    blotch = nt.nodes.new("ShaderNodeTexNoise")
    blotch.inputs["Scale"].default_value = 3.0
    blotch.inputs["Detail"].default_value = 4.0
    nt.links.new(coord.outputs["Object"], blotch.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = hex_rgb(hex_colour)
    mix.inputs["B"].default_value = hex_rgb(hex_colour, 1.0 + 0.5 * wear)
    ramp = nt.nodes.new("ShaderNodeMapRange")
    ramp.inputs["From Min"].default_value = 0.45
    ramp.inputs["From Max"].default_value = 0.75
    nt.links.new(blotch.outputs["Fac"], ramp.inputs["Value"])
    nt.links.new(ramp.outputs["Result"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    fibre = nt.nodes.new("ShaderNodeTexNoise")
    fibre.inputs["Scale"].default_value = 1500.0
    nt.links.new(coord.outputs["Object"], fibre.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.08
    nt.links.new(fibre.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def wood_material(hex_colour, finish):
    # A satin finish: a glossier coat mirrors a bright venue as white on the table's sides.
    mat = principled("wood", hex_rgb(hex_colour), 0.45, **{"Coat Weight": 0.12, "Coat Roughness": 0.25})
    if finish in ("black", "grey"):
        # Painted wood or a laminate pub-table rail: no grain.
        mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
        return mat
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    coord = nt.nodes.new("ShaderNodeTexCoord")
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.bands_direction = "Y"
    wave.inputs["Scale"].default_value = 3.0
    wave.inputs["Distortion"].default_value = 2.5
    wave.inputs["Detail"].default_value = 3.0
    nt.links.new(coord.outputs["Object"], wave.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = hex_rgb(hex_colour, 0.82)
    mix.inputs["B"].default_value = hex_rgb(hex_colour, 1.05)
    nt.links.new(wave.outputs["Fac"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


def ball_material(ball, rnd):
    """Solid or striped, with the white number circles at the ball's local +x and -x."""
    r = ball["radiusM"]
    colour = hex_rgb(ball["colour"])
    white = hex_rgb("#f4f1e6")
    mat = principled(
        f"ball-{ball['kind']}",
        colour,
        rnd.uniform(0.08, 0.22),
        **{"Coat Weight": rnd.uniform(0.3, 0.8), "Coat Roughness": rnd.uniform(0.02, 0.1)},
    )
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    if ball["kind"] == "cue":
        bsdf.inputs["Base Color"].default_value = hex_rgb("#f6f3e8")
        if rnd.random() < 0.5:
            # Many league and pub cue balls carry a red spot (or several) to show spin.
            coord = nt.nodes.new("ShaderNodeTexCoord")
            sep = nt.nodes.new("ShaderNodeSeparateXYZ")
            nt.links.new(coord.outputs["Object"], sep.inputs["Vector"])
            a = nt.nodes.new("ShaderNodeMath")
            a.operation = "ABSOLUTE"
            nt.links.new(sep.outputs["X"], a.inputs[0])
            c = nt.nodes.new("ShaderNodeMath")
            c.operation = "GREATER_THAN"
            nt.links.new(a.outputs[0], c.inputs[0])
            c.inputs[1].default_value = 0.97 * r
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.inputs["A"].default_value = hex_rgb("#f6f3e8")
            mix.inputs["B"].default_value = hex_rgb("#c0141c")
            nt.links.new(c.outputs[0], mix.inputs["Factor"])
            nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        return mat
    if "number" not in ball:
        return mat
    coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(coord.outputs["Object"], sep.inputs["Vector"])

    def abs_over(axis, threshold, greater):
        a = nt.nodes.new("ShaderNodeMath")
        a.operation = "ABSOLUTE"
        nt.links.new(sep.outputs[axis], a.inputs[0])
        c = nt.nodes.new("ShaderNodeMath")
        c.operation = "GREATER_THAN" if greater else "LESS_THAN"
        nt.links.new(a.outputs[0], c.inputs[0])
        c.inputs[1].default_value = threshold * r
        return c.outputs[0]

    circle = abs_over("X", 0.9, True)
    if ball["striped"]:
        band = abs_over("Z", 0.56, False)
        base = nt.nodes.new("ShaderNodeMix")
        base.data_type = "RGBA"
        base.inputs["A"].default_value = white
        base.inputs["B"].default_value = colour
        nt.links.new(band, base.inputs["Factor"])
        base_out = base.outputs["Result"]
    else:
        rgb = nt.nodes.new("ShaderNodeRGB")
        rgb.outputs[0].default_value = colour
        base_out = rgb.outputs[0]
    top = nt.nodes.new("ShaderNodeMix")
    top.data_type = "RGBA"
    nt.links.new(circle, top.inputs["Factor"])
    nt.links.new(base_out, top.inputs["A"])
    top.inputs["B"].default_value = white
    nt.links.new(top.outputs["Result"], bsdf.inputs["Base Color"])
    return mat


# --------------------------------------------------------------------------------------------
# Scene
# --------------------------------------------------------------------------------------------


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_render(scene_spec, samples):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    device = "CPU"
    for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == kind
                device = "GPU"
                break
        except TypeError:
            continue
    sc.cycles.device = device
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    portrait = scene_spec["camera"]["portrait"]
    sc.render.resolution_x = 756 if portrait else 1008
    sc.render.resolution_y = 1008 if portrait else 756
    sc.render.resolution_percentage = 100
    # Phones render saturated colour and let specular highlights clip, which is closer to
    # Blender's "Standard" transform than to its film-like ones (they wash colours out).
    # Phones differ in how they treat highlights: some clip them (Standard), others roll
    # them off and keep their colour (AgX). Vary it, seeded by the scene.
    if random.Random(scene_spec["room"]["seed"] + 1).random() < 0.6:
        sc.view_settings.view_transform = "Standard"
        look = "None"
    else:
        sc.view_settings.view_transform = "AgX"
        look = "AgX - Punchy"
    try:
        sc.view_settings.look = look
    except TypeError:
        pass
    sc.view_settings.exposure = scene_spec["camera"]["exposure"]
    sc.render.image_settings.file_format = "PNG"
    # Lamps and bright highlights bloom a little on a phone's small lens.
    sc.use_nodes = True
    tree = sc.node_tree
    for n in list(tree.nodes):
        tree.nodes.remove(n)
    layers = tree.nodes.new("CompositorNodeRLayers")
    glare = tree.nodes.new("CompositorNodeGlare")
    glare.glare_type = "FOG_GLOW"
    glare.quality = "HIGH"
    glare.threshold = 1.6
    glare.mix = -0.85
    glare.size = 8
    out = tree.nodes.new("CompositorNodeComposite")
    tree.links.new(layers.outputs["Image"], glare.inputs["Image"])
    tree.links.new(glare.outputs["Image"], out.inputs["Image"])
    return device


def build_world(spec, rnd):
    world = bpy.data.worlds.new("world")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes["Background"]
    hdr = os.path.join(bpy.utils.system_resource("DATAFILES"), "studiolights", "world", "interior.exr")
    if os.path.exists(hdr):
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(hdr)
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = rnd.uniform(0.04, 0.12)


def build_table(spec, rnd):
    t = spec["table"]
    w, l = t["widthM"], t["lengthM"]
    d, rw = t["cushionDepthM"], t["railWoodM"]
    nose = t["noseHeightM"]
    top = nose + 0.006
    cloth = cloth_material(spec["cloth"]["colour"], spec["cloth"]["wear"], rnd)
    wood = wood_material(spec["rail"]["wood"], spec["rail"]["finish"])
    dark = principled("pocket", (0.01, 0.01, 0.01, 1), 0.9)
    leather = principled("liner", hex_rgb("#0b0a09"), 0.7)
    chalk = principled("chalk-line", hex_rgb(spec["cloth"]["colour"], 2.6), 0.9)
    pearl = principled("pearl", hex_rgb("#eae6da"), 0.25, **{"Coat Weight": 1.0})

    # Bed (slate under the cloth) with the pocket holes.
    bed = box("bed", -d, -d, -0.035, w + d, l + d, 0.0, cloth)
    holes = [cylinder(f"hole-{i}", p["x"], p["y"], p["radiusM"], -0.2, 0.2) for i, p in enumerate(t["pockets"])]
    subtract(bed, holes)

    # Cushions: the nose line and jaws exactly as the physics has them.
    for i, c in enumerate(t["cushions"]):
        pts = [tuple(p) for p in c["points"]]
        heights = [nose] * c["noseCount"] + [top, top]
        prism(f"cushion-{i}", pts, 0.0, heights, cloth)

    # Blue chalk: smudges on the cloth, mostly near the cushions and pockets, and a cube on
    # the rail.
    # Chalk on cloth is a pale, powdery blue, never a dark spot.
    chalk_blue = principled("chalk-smudge", hex_rgb(rnd.choice(["#8db4e6", "#9cc0ee", "#7aa3dc"])), 0.95)
    chalk_blue.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = rnd.uniform(0.12, 0.3)
    for k in range(rnd.randint(2, 14)):
        if rnd.random() < 0.6:
            p = rnd.choice(t["pockets"])
            cx, cy = p["x"] + rnd.uniform(-0.15, 0.15), p["y"] + rnd.uniform(-0.15, 0.15)
        else:
            cx, cy = rnd.uniform(0.05, w - 0.05), rnd.uniform(0.05, l - 0.05)
        if 0.01 < cx < w - 0.01 and 0.01 < cy < l - 0.01:
            smudge = cylinder(f"chalk-{k}", cx, cy, rnd.uniform(0.004, 0.015), 0.0, 0.0002, chalk_blue, segments=12)
            smudge.scale = (rnd.uniform(1.0, 2.5), 1.0, 1.0)
            smudge.rotation_euler = (0, 0, rnd.uniform(0, math.pi))
    if rnd.random() < 0.6:
        cube = principled("chalk-cube", hex_rgb("#2f62b5"), 0.9)
        along = rnd.uniform(0.1, 0.9)
        side = rnd.choice(["l", "r", "n", "f"])
        mid = d + rw / 2
        cx, cy = {"l": (-mid, along * l), "r": (w + mid, along * l), "n": (along * w, -mid), "f": (along * w, l + mid)}[side]
        c = box("chalk-cube", cx - 0.011, cy - 0.011, top, cx + 0.011, cy + 0.011, top + 0.022, cube)
        c.rotation_euler = (0, 0, rnd.uniform(0, math.pi))

    # Wooden rail around the cushions, cut away at the pockets.
    rail = box("rail", -d - rw, -d - rw, -0.06, w + d + rw, l + d + rw, top, wood)
    inner = box("rail-inner", -d, -d, -0.2, w + d, l + d, 0.3)
    cuts = [inner] + [
        cylinder(f"rail-cut-{i}", p["x"], p["y"], p["radiusM"] * 1.06, -0.2, 0.3) for i, p in enumerate(t["pockets"])
    ]
    subtract(rail, cuts)
    bevel = rail.modifiers.new("bevel", "BEVEL")
    bevel.width = 0.008
    bevel.segments = 3

    # Pockets: a dark lined well filling each hole up to just under the rail top, so from
    # any height a pocket reads as a black opening.
    for i, p in enumerate(t["pockets"]):
        cylinder(f"pocket-{i}", p["x"], p["y"], p["radiusM"] * 1.06, -0.18, -0.025, dark)
        liner = cylinder(f"liner-{i}", p["x"], p["y"], p["radiusM"] * 1.06, -0.18, -0.002, leather)
        subtract(liner, [cylinder(f"liner-cut-{i}", p["x"], p["y"], p["radiusM"] * 0.99, -0.17, 0.2)])

    floor_z = -t["bedHeightM"]
    if spec.get("cabinet") == "pub":
        # A coin-op pub table: a black cabinet down to the floor, a little narrower at the
        # bottom, on a plinth.
        black = principled("cabinet", hex_rgb("#101010"), 0.35, **{"Coat Weight": 0.3})
        box("cabinet-top", -d - rw + 0.01, -d - rw + 0.01, -0.2, w + d + rw - 0.01, l + d + rw - 0.01, -0.06, black)
        box("cabinet", -d - rw + 0.06, -d - rw + 0.06, floor_z + 0.12, w + d + rw - 0.06, l + d + rw - 0.06, -0.2, black)
        box("plinth", -d - rw + 0.16, -d - rw + 0.16, floor_z, w + d + rw - 0.16, l + d + rw - 0.16, floor_z + 0.12, black)
    else:
        build_legs(t, d, rw, l, w, floor_z, wood)
    build_markings(t, w, top, pearl, chalk)
    return floor_z


def build_legs(t, d, rw, l, w, floor_z, wood):
    # Apron and legs (pool) or a solid-looking frame (snooker) down to the floor.
    box("apron", -d - rw + 0.01, -d - rw + 0.01, -0.22, w + d + rw - 0.01, l + d + rw - 0.01, -0.06, wood)
    leg = 0.09 if t["game"] == "pool" else 0.14
    inset = 0.12
    for lx in (-d - rw + inset, w + d + rw - inset - leg):
        for ly in (-d - rw + inset, l / 2 - leg / 2, l + d + rw - inset - leg):
            if t["game"] == "pool" and abs(ly - (l / 2 - leg / 2)) < 1e-6:
                continue
            box("leg", lx, ly, floor_z, lx + leg, ly + leg, -0.22, wood)


def build_markings(t, w, top, pearl, chalk):
    # Sights inlaid on the rail (pool), and the chalk-white lines and spots (snooker, blackball).
    for i, (sx, sy) in enumerate(t["sights"]):
        s = cylinder(f"sight-{i}", sx, sy, 0.006, top - 0.001, top + 0.0006, pearl, segments=4)
        s.rotation_euler = (0, 0, math.pi / 4 if abs(sx - w / 2) > w / 2 else 0)
    if t["game"] != "pool":
        for i, ln in enumerate(t["lines"]):
            (x0, y0), (x1, y1) = ln["from"], ln["to"]
            box(f"line-{i}", min(x0, x1) - 0.0008, min(y0, y1) - 0.0008, 0.0, max(x0, x1) + 0.0008, max(y0, y1) + 0.0008, 0.0004, chalk)
        for i, a in enumerate(t["arcs"]):
            steps = 48
            cx, cy = a["centre"]
            for k in range(steps):
                a0 = a["startRad"] + (a["endRad"] - a["startRad"]) * k / steps
                a1 = a["startRad"] + (a["endRad"] - a["startRad"]) * (k + 1) / steps
                p0 = (cx + a["radiusM"] * math.cos(a0), cy + a["radiusM"] * math.sin(a0))
                p1 = (cx + a["radiusM"] * math.cos(a1), cy + a["radiusM"] * math.sin(a1))
                dx, dy = p1[0] - p0[0], p1[1] - p0[1]
                ln = math.hypot(dx, dy) or 1
                nx, ny = -dy / ln * 0.0008, dx / ln * 0.0008
                prism(f"arc-{i}-{k}", [(p0[0] + nx, p0[1] + ny), (p1[0] + nx, p1[1] + ny), (p1[0] - nx, p1[1] - ny), (p0[0] - nx, p0[1] - ny)], 0.0, 0.0004, chalk)
        for i, (sx, sy) in enumerate(t["spots"]):
            cylinder(f"spot-{i}", sx, sy, 0.0035, 0.0, 0.0004, chalk, segments=16)


def build_balls(spec, rnd):
    balls = []
    for i, b in enumerate(spec["balls"]):
        r = b["radiusM"]
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=r)
        mesh = bpy.data.meshes.new(f"ball-{i}")
        bm.to_mesh(mesh)
        bm.free()
        for poly in mesh.polygons:
            poly.use_smooth = True
        obj = new_object(f"ball-{i}", mesh)
        obj.location = (b["x"], b["y"], r)
        obj.rotation_euler = Euler((rnd.uniform(0, 2 * math.pi), rnd.uniform(0, 2 * math.pi), rnd.uniform(0, 2 * math.pi)))
        obj.data.materials.append(ball_material(b, rnd))
        if "number" in b:
            for side in (1, -1):
                curve = bpy.data.curves.new(f"num-{i}-{side}", "FONT")
                curve.body = str(b["number"])
                curve.size = r * 0.62
                curve.align_x = "CENTER"
                curve.align_y = "CENTER"
                txt = bpy.data.objects.new(f"num-{i}-{side}", curve)
                bpy.context.scene.collection.objects.link(txt)
                txt.data.materials.append(principled("ink", (0.01, 0.01, 0.01, 1), 0.3))
                txt.parent = obj
                txt.location = (side * r * 1.001, 0, 0)
                txt.rotation_euler = (math.pi / 2, 0, side * math.pi / 2)
                sw = txt.modifiers.new("wrap", "SHRINKWRAP")
                sw.target = obj
                sw.wrap_method = "NEAREST_SURFACEPOINT"
                sw.offset = 0.00015
        balls.append(obj)
    return balls


# --------------------------------------------------------------------------------------------
# Rooms from real assets (all CC0; see docs/DATASETS.md): a 360-degree photograph of a real
# venue as background and light, a textured floor, furniture and people.
# --------------------------------------------------------------------------------------------

HDRIS = {
    "hall": ["billiard_hall", "basement_boxing_ring", "school_hall", "events_hall_interior", "empty_play_room", "garage"],
    "canopy": ["billiard_hall", "school_hall", "events_hall_interior", "basement_boxing_ring"],
    "bar": ["warm_bar", "cowboy_town_saloon", "colorful_studio", "warm_restaurant_night", "boma", "comfy_cafe"],
    "bright": ["billiard_hall", "events_hall_interior", "school_hall", "empty_play_room", "warm_restaurant", "comfy_cafe", "boma"],
    "home": ["lythwood_lounge", "wooden_lounge", "fireplace", "anniversary_lounge", "small_empty_house", "garage"],
}
FLOORS = {
    "hall": ["dirty_carpet", "rubber_tiles", "old_linoleum_flooring_01", "laminate_floor"],
    "canopy": ["dirty_carpet", "old_wood_floor", "herringbone_parquet"],
    "bar": ["dirty_carpet", "old_wood_floor", "floor_tiles_06", "wood_floor_worn"],
    "bright": ["dirty_carpet", "rubber_tiles", "old_linoleum_flooring_01", "laminate_floor"],
    "home": ["laminate_floor", "herringbone_parquet", "old_wood_floor", "wood_floor_worn", "dirty_carpet"],
}
FURNITURE = {
    "bar": ["bar_chair_round_01", "folding_wooden_stool", "WoodenTable_01", "WoodenChair_01", "dining_chair_02"],
    "home": ["WoodenChair_01", "dining_chair_02", "WoodenTable_01"],
}
# People who would not be at a pool or snooker table.
PEOPLE_LEFT_OUT = {"female-hiker", "hiker-with-backpack", "female-runner-in-sports-hijab", "wheelchair-basketball-player"}


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    return [o for o in new if o.parent is None or o.parent not in new]


def textured_floor(assets, name, floor_z, rnd):
    folder = os.path.join(assets, "textures", name)
    mat = bpy.data.materials.new("floor")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    # Poly Haven's floor textures cover about 2 m.
    scale = 1 / rnd.uniform(1.5, 2.5)
    mapping.inputs["Scale"].default_value = (scale, scale, scale)
    mapping.inputs["Rotation"].default_value = (0, 0, rnd.choice([0, math.pi / 2]))
    nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])

    def tex(file, colour):
        path = os.path.join(folder, file)
        if not os.path.exists(path):
            return None
        node = nt.nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(path)
        if not colour:
            node.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        return node

    diff = tex("diff.jpg", True)
    if diff:
        nt.links.new(diff.outputs["Color"], bsdf.inputs["Base Color"])
    rough = tex("rough.jpg", False)
    if rough:
        nt.links.new(rough.outputs["Color"], bsdf.inputs["Roughness"])
    nor = tex("nor_gl.jpg", False)
    if nor:
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(nor.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    floor = box("floor", -25, -25, floor_z - 0.05, 25, 25, floor_z, mat)
    return floor


def clear_of_view(px, py, spec, margin):
    """False if (px, py) is near the photographer or between them and the table."""
    t = spec["table"]
    cx, cy, _ = spec["camera"]["position"]
    if math.hypot(px - cx, py - cy) < 1.0:
        return False
    tx, ty = t["widthM"] / 2, t["lengthM"] / 2
    vx, vy = tx - cx, ty - cy
    along = ((px - cx) * vx + (py - cy) * vy) / (vx * vx + vy * vy)
    if 0 < along < 1:
        dx, dy = cx + along * vx - px, cy + along * vy - py
        if math.hypot(dx, dy) < margin:
            return False
    return True


def build_room_assets(spec, floor_z, rnd, assets):
    t = spec["table"]
    room = spec["room"]
    w, l = t["widthM"], t["lengthM"]
    edge = t["cushionDepthM"] + t["railWoodM"]
    lighting = room["lighting"]

    # The venue: a real 360-degree photograph, turned at random, lights the scene too.
    sc = bpy.context.scene
    nt = sc.world.node_tree
    for n in list(nt.nodes):
        if n.type == "TEX_ENVIRONMENT":
            nt.nodes.remove(n)
    hdri = rnd.choice(HDRIS[lighting])
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(os.path.join(assets, "hdri", f"{hdri}_2k.hdr"))
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0, 0, rnd.uniform(0, 2 * math.pi))
    # The projected floor is soft close up (the photographs are 2k), so a sharp textured floor
    # is used for some pictures too.
    ground = rnd.random() < 0.6
    eye = spec["camera"]["position"][2] - floor_z
    if ground:
        # Ground projection: a view direction d below the horizon meets the floor at
        # p = t d (t = eye / -d.z, from the camera). The photograph was taken from about
        # `capture` above the floor, so look the floor point up from there instead:
        # d' = normalise(t d + (0, 0, eye - capture)). Above the horizon d is kept.
        capture = rnd.uniform(1.5, 1.8)
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(coord.outputs["Generated"], sep.inputs["Vector"])
        neg = nt.nodes.new("ShaderNodeMath")
        neg.operation = "MULTIPLY"
        neg.inputs[1].default_value = -1.0
        nt.links.new(sep.outputs["Z"], neg.inputs[0])
        floor_dz = nt.nodes.new("ShaderNodeMath")
        floor_dz.operation = "MAXIMUM"
        floor_dz.inputs[1].default_value = 0.01
        nt.links.new(neg.outputs[0], floor_dz.inputs[0])
        tdist = nt.nodes.new("ShaderNodeMath")
        tdist.operation = "DIVIDE"
        tdist.inputs[0].default_value = eye
        nt.links.new(floor_dz.outputs[0], tdist.inputs[1])
        scaled = nt.nodes.new("ShaderNodeVectorMath")
        scaled.operation = "SCALE"
        nt.links.new(coord.outputs["Generated"], scaled.inputs[0])
        nt.links.new(tdist.outputs[0], scaled.inputs["Scale"])
        lifted = nt.nodes.new("ShaderNodeVectorMath")
        lifted.operation = "ADD"
        lifted.inputs[1].default_value = (0.0, 0.0, eye - capture)
        nt.links.new(scaled.outputs[0], lifted.inputs[0])
        norm = nt.nodes.new("ShaderNodeVectorMath")
        norm.operation = "NORMALIZE"
        nt.links.new(lifted.outputs[0], norm.inputs[0])
        below = nt.nodes.new("ShaderNodeMath")
        below.operation = "LESS_THAN"
        below.inputs[1].default_value = 0.0
        nt.links.new(sep.outputs["Z"], below.inputs[0])
        pick_dir = nt.nodes.new("ShaderNodeMix")
        pick_dir.data_type = "VECTOR"
        nt.links.new(below.outputs[0], pick_dir.inputs["Factor"])
        nt.links.new(coord.outputs["Generated"], pick_dir.inputs[4])
        nt.links.new(norm.outputs[0], pick_dir.inputs[5])
        nt.links.new(pick_dir.outputs[1], mapping.inputs["Vector"])
    else:
        nt.links.new(coord.outputs["Generated"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], env.inputs["Vector"])
    nt.links.new(env.outputs["Color"], nt.nodes["Background"].inputs["Color"])
    lamp_lit = lighting in ("hall", "canopy", "bar")
    nt.nodes["Background"].inputs["Strength"].default_value = rnd.uniform(0.3, 0.7) if lamp_lit else rnd.uniform(0.45, 0.95)

    if ground:
        # The photograph is the floor; an invisible floor catches the shadows of the table,
        # furniture and people on it.
        catcher = box("shadow-floor", -25, -25, floor_z - 0.05, 25, 25, floor_z)
        catcher.is_shadow_catcher = True
        floor_name = "projected"
    else:
        floor_name = rnd.choice(FLOORS[lighting])
        textured_floor(assets, floor_name, floor_z, rnd)
    used = {"hdri": hdri, "floor": floor_name, "furniture": [], "people": []}

    # Other tables further back in clubs, halls and bars.
    if room.get("busy"):
        cabinet = principled("other-table", hex_rgb(rnd.choice(["#141414", "#3a2416", "#5e2a1a"])), 0.4)
        cloth = principled("other-cloth", hex_rgb(spec["cloth"]["colour"]), 0.85)
        for k in range(rnd.randint(1, 4)):
            ox = rnd.choice([-1, 1]) * rnd.uniform(2.2, 4.5) + w / 2
            oy = rnd.uniform(-1.0, l + 5.0)
            if not clear_of_view(ox, oy, spec, 1.5) or (-edge - 1.2 < ox < w + edge + 1.2 and oy < l + edge + 1.0):
                continue
            box("other-table", ox - 0.6, oy, floor_z, ox + 0.6, oy + 2.1, -0.01, cabinet)
            box("other-bed", ox - 0.5, oy + 0.1, -0.01, ox + 0.5, oy + 2.0, 0.0, cloth)

    # Furniture round the room.
    kinds = FURNITURE["home" if lighting == "home" else "bar"]
    for k in range(rnd.randint(2, 7)):
        name = rnd.choice(kinds)
        path = glob.glob(os.path.join(assets, "models", name, "*.gltf"))
        if not path:
            continue
        for _ in range(20):
            ang = rnd.uniform(0, 2 * math.pi)
            dist = rnd.uniform(0.9, 3.5)
            px = w / 2 + (w / 2 + edge + dist) * math.cos(ang)
            py = l / 2 + (l / 2 + edge + dist) * math.sin(ang)
            if clear_of_view(px, py, spec, 1.0):
                break
        else:
            continue
        for o in import_glb(path[0]):
            o.location = (px, py, floor_z)
            o.rotation_euler = (o.rotation_euler.x, o.rotation_euler.y, rnd.uniform(0, 2 * math.pi))
        used["furniture"].append(name)

    # People standing around the table, some holding a cue.
    people = [p for p in glob.glob(os.path.join(assets, "people", "*.glb")) if os.path.basename(p)[:-4] not in PEOPLE_LEFT_OUT]
    count = rnd.randint(1, 5) if room.get("busy") else rnd.randint(0, 2)
    for k in range(count):
        if not people:
            break
        path = rnd.choice(people)
        for _ in range(30):
            side = rnd.choice(["l", "r", "f"])
            gap = rnd.uniform(0.35, 2.5)
            if side == "l":
                px, py = -edge - gap, rnd.uniform(-0.5, l + 1.0)
            elif side == "r":
                px, py = w + edge + gap, rnd.uniform(-0.5, l + 1.0)
            else:
                px, py = rnd.uniform(-1.0, w + 1.0), l + edge + gap
            if clear_of_view(px, py, spec, 1.2):
                break
        else:
            continue
        child = "child" in os.path.basename(path)
        height = rnd.uniform(1.15, 1.35) if child else rnd.uniform(1.55, 1.92)
        s = height / 1.9  # every model is 1.90 m tall, centred on its origin
        yaw = math.atan2(l / 2 - py, w / 2 - px) + math.pi / 2 + rnd.uniform(-0.8, 0.8)
        for o in import_glb(path):
            o.scale = [v * s for v in o.scale]
            o.location = (px, py, floor_z + 0.95 * s)
            o.rotation_euler = (o.rotation_euler.x, o.rotation_euler.y, yaw)
        if not child and rnd.random() < 0.6:
            cue = principled("held-cue", hex_rgb(rnd.choice(["#c9a26b", "#3a2416", "#b08850"])), 0.35)
            hx = px + 0.28 * math.cos(yaw)
            hy = py + 0.28 * math.sin(yaw)
            c = cylinder("held-cue", hx, hy, 0.007, floor_z, floor_z + 1.45, cue, 12)
            c.rotation_euler = (rnd.uniform(-0.12, 0.12), rnd.uniform(-0.12, 0.12), 0)
        used["people"].append(os.path.basename(path)[:-4])

    if room["cueOnTable"]:
        cue = principled("cue", hex_rgb("#c9a26b"), 0.3, **{"Coat Weight": 0.5})
        c = cylinder("cue", 0, 0, 0.0065, -0.73, 0.73, cue, segments=16)
        c.rotation_euler = (math.pi / 2, 0, rnd.uniform(-0.5, 0.5))
        c.location = (rnd.uniform(0.25, w - 0.25), rnd.uniform(0.4, l - 0.4), 0.0068)
    return used


def build_room(spec, floor_z, rnd):
    t = spec["table"]
    room = spec["room"]
    w, l = t["widthM"], t["lengthM"]
    edge = t["cushionDepthM"] + t["railWoodM"]
    gl, gr, gn, gf = room["wallGapM"]
    x0, x1 = -edge - gl, w + edge + gr
    y0, y1 = -edge - gn, l + edge + gf
    # Keep the photographer inside the room.
    cx, cy, _ = spec["camera"]["position"]
    x0, y0 = min(x0, cx - 0.6), min(y0, cy - 0.6)
    x1, y1 = max(x1, cx + 0.6), max(y1, cy + 0.6)
    ceiling = floor_z + rnd.uniform(2.5, 3.1)

    floor_mat = principled("floor", hex_rgb(room["floorColour"]), {"wood": 0.4, "carpet": 0.95, "concrete": 0.7, "tiles": 0.25}[room["floor"]])
    if room["floor"] in ("wood", "tiles"):
        nt = floor_mat.node_tree
        brick = nt.nodes.new("ShaderNodeTexBrick")
        brick.inputs["Scale"].default_value = 1.2 if room["floor"] == "wood" else 3.0
        brick.inputs["Color1"].default_value = hex_rgb(room["floorColour"], 0.85)
        brick.inputs["Color2"].default_value = hex_rgb(room["floorColour"], 1.1)
        brick.inputs["Mortar"].default_value = hex_rgb(room["floorColour"], 0.5)
        brick.inputs["Mortar Size"].default_value = 0.004
        if room["floor"] == "wood":
            brick.squash = 0.15
            brick.squash_frequency = 1
        coord = nt.nodes.new("ShaderNodeTexCoord")
        nt.links.new(coord.outputs["Object"], brick.inputs["Vector"])
        nt.links.new(brick.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])
    box("floor", x0, y0, floor_z - 0.05, x1, y1, floor_z, floor_mat)
    wall_mat = principled("wall", hex_rgb(room["wallColour"]), 0.85)
    box("wall-l", x0 - 0.1, y0, floor_z, x0, y1, ceiling, wall_mat)
    box("wall-r", x1, y0, floor_z, x1 + 0.1, y1, ceiling, wall_mat)
    box("wall-n", x0, y0 - 0.1, floor_z, x1, y0, ceiling, wall_mat)
    box("wall-f", x0, y1, floor_z, x1, y1 + 0.1, ceiling, wall_mat)
    box("ceiling", x0, y0, ceiling, x1, y1, ceiling + 0.1, principled("ceiling", hex_rgb("#d8d4cc", 0.6), 0.9))
    # A skirting board, as rooms have.
    skirt = principled("skirt", hex_rgb("#efefe8"), 0.5)
    box("skirt-f", x0, y1 - 0.02, floor_z, x1, y1, floor_z + 0.1, skirt)
    box("skirt-l", x0, y0, floor_z, x0 + 0.02, y1, floor_z + 0.1, skirt)

    # Furniture along the walls: chairs, tables, a cue rack, as plain boxes.
    palette = ["#3b2a20", "#222222", "#4b3424", "#555555", "#3a1a1a", "#1a2230"]
    for k in range(room["props"]):
        side = rnd.choice(["l", "r", "f"])
        sw, sd, sh = rnd.uniform(0.4, 1.2), rnd.uniform(0.35, 0.6), rnd.uniform(0.45, 0.95)
        mat = principled(f"prop-{k}", hex_rgb(rnd.choice(palette)), rnd.uniform(0.3, 0.8))
        if side == "l":
            py = rnd.uniform(y0 + 0.3, y1 - 0.3 - sw)
            box(f"prop-{k}", x0, py, floor_z, x0 + sd, py + sw, floor_z + sh, mat)
        elif side == "r":
            py = rnd.uniform(y0 + 0.3, y1 - 0.3 - sw)
            box(f"prop-{k}", x1 - sd, py, floor_z, x1, py + sw, floor_z + sh, mat)
        else:
            px = rnd.uniform(x0 + 0.3, x1 - 0.3 - sw)
            box(f"prop-{k}", px, y1 - sd, floor_z, px + sw, y1, floor_z + sh, mat)
    # A framed picture or a dartboard on the far wall.
    frame = principled("frame", hex_rgb(rnd.choice(["#202020", "#7a5a2a", "#a02020", "#1d3b6a"])), 0.5)
    fx = rnd.uniform(x0 + 0.5, x1 - 1.0)
    box("frame", fx, y1 - 0.03, floor_z + 1.4, fx + rnd.uniform(0.4, 0.9), y1, floor_z + rnd.uniform(1.8, 2.1), frame)

    if room.get("busy"):
        cloth_hex = spec["cloth"]["colour"]
        # Other tables further into the room, beyond the far end of this one.
        tables = principled("other-table", hex_rgb("#141414"), 0.4)
        other_cloth = principled("other-cloth", hex_rgb(cloth_hex), 0.85)
        ty = l + edge + 1.5
        while ty + 2.0 < y1 - 0.5:
            for tx in (rnd.uniform(-2.2, -1.4), w / 2 + rnd.uniform(-0.3, 0.3), w + rnd.uniform(1.4, 2.2)):
                if x0 + 0.6 < tx - 0.6 and tx + 0.6 < x1 - 0.6:
                    box("other-table", tx - 0.6, ty, floor_z, tx + 0.6, ty + 2.1, -0.01, tables)
                    box("other-bed", tx - 0.5, ty + 0.1, -0.01, tx + 0.5, ty + 2.0, 0.0, other_cloth)
            ty += rnd.uniform(3.0, 4.0)
        # Chairs and stools.
        chair_mat = principled("chair", hex_rgb(rnd.choice(["#2a2420", "#3a3226", "#1d1d1d", "#5a4a2a"])), 0.5)
        for k in range(rnd.randint(4, 10)):
            cx_, cy_ = rnd.uniform(x0 + 0.4, x1 - 0.4), rnd.uniform(l + edge + 0.8, y1 - 0.4)
            box("seat", cx_ - 0.22, cy_ - 0.22, floor_z + 0.42, cx_ + 0.22, cy_ + 0.22, floor_z + 0.47, chair_mat)
            box("back", cx_ - 0.22, cy_ + 0.18, floor_z + 0.47, cx_ + 0.22, cy_ + 0.22, floor_z + 0.95, chair_mat)
            for lx_ in (-0.19, 0.17):
                for ly_ in (-0.19, 0.17):
                    box("chair-leg", cx_ + lx_, cy_ + ly_, floor_z, cx_ + lx_ + 0.03, cy_ + ly_ + 0.03, floor_z + 0.42, chair_mat)
        # Standing people, as plain figures: legs, body, arms, head, sometimes holding a cue.
        skins = ["#e0b89a", "#c68e6a", "#8d5a3b", "#f1d1bb", "#5b3a29"]
        tops = ["#2b2b2b", "#d8d8d0", "#3b5d8a", "#9ac234", "#7a2222", "#56606b", "#a0a0a0"]
        bottoms = ["#1a1a1a", "#2c3440", "#4a4a4a", "#20242c"]
        for k in range(rnd.randint(1, 4)):
            side = rnd.choice([-1, 1])
            px_ = (w + edge + rnd.uniform(0.4, 1.2)) if side > 0 else (-edge - rnd.uniform(0.4, 1.2))
            py_ = rnd.uniform(l * 0.45, l + edge + 2.5)
            if not (x0 + 0.3 < px_ < x1 - 0.3 and y0 + 0.3 < py_ < y1 - 0.3):
                continue
            hgt = rnd.uniform(1.6, 1.88)
            skin = principled("skin", hex_rgb(rnd.choice(skins)), 0.55)
            top_m = principled("top", hex_rgb(rnd.choice(tops)), 0.8)
            bot_m = principled("bottom", hex_rgb(rnd.choice(bottoms)), 0.8)
            leg_h = hgt * 0.47
            for dx in (-0.08, 0.08):
                cylinder("leg", px_ + dx, py_, 0.065, floor_z, floor_z + leg_h, bot_m, 16)
            body = cylinder("body", px_, py_, 0.17, floor_z + leg_h, floor_z + hgt * 0.82, top_m, 24)
            body.scale = (1.0, 0.65, 1.0)
            for dx in (-0.21, 0.21):
                cylinder("arm", px_ + dx, py_, 0.05, floor_z + hgt * 0.5, floor_z + hgt * 0.8, top_m, 12)
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=0.105)
            mesh = bpy.data.meshes.new("head")
            bm.to_mesh(mesh)
            bm.free()
            head = new_object("head", mesh)
            head.location = (px_, py_, floor_z + hgt * 0.89)
            head.data.materials.append(skin)
            if rnd.random() < 0.7:
                cue_m = principled("held-cue", hex_rgb("#c9a26b"), 0.35)
                c = cylinder("held-cue", px_ + 0.25 * -side, py_ - 0.1, 0.008, floor_z, floor_z + 1.45, cue_m, 12)
                c.rotation_euler = (rnd.uniform(-0.1, 0.1), rnd.uniform(-0.1, 0.1), 0)

    if room["cueOnTable"]:
        cue = principled("cue", hex_rgb("#c9a26b"), 0.3, **{"Coat Weight": 0.5})
        c = cylinder("cue", 0, 0, 0.0065, -0.73, 0.73, cue, segments=16)
        c.rotation_euler = (math.pi / 2, 0, rnd.uniform(-0.5, 0.5))
        c.location = (rnd.uniform(0.25, w - 0.25), rnd.uniform(0.4, l - 0.4), 0.0068)


def build_lights(spec, floor_z, rnd, with_assets=False):
    t = spec["table"]
    room = spec["room"]
    w, l = t["widthM"], t["lengthM"]
    colour = kelvin_rgb(room["warmthK"])
    power = room["lampPower"]
    shade_mat = principled("shade", hex_rgb(rnd.choice(["#1b3d25", "#1a1a1a", "#5a1a1a", "#c9b37a"])), 0.5)

    def area(name, x, y, z, size_x, size_y, watts, shape="RECTANGLE"):
        light = bpy.data.lights.new(name, "AREA")
        light.shape = shape
        light.size = size_x
        light.size_y = size_y
        light.energy = watts
        light.color = colour
        light.spread = math.radians(rnd.uniform(70, 120))
        obj = bpy.data.objects.new(name, light)
        bpy.context.scene.collection.objects.link(obj)
        obj.location = (x, y, z)
        return obj

    lighting = room["lighting"]
    if with_assets and lighting in ("bright", "home"):
        # The venue photograph lights the room; add only a soft light over the table, as
        # most rooms have one.
        area("over-table", w / 2, l / 2, rnd.uniform(1.4, 1.9), 1.0, l * 0.5, rnd.uniform(15, 60) * power)
        return
    if lighting == "bright":
        # A club or pub lit evenly from panels in the ceiling, no lamp over the table.
        ceiling = floor_z + 2.45  # under the lowest ceiling build_room makes (2.5 m)
        for gx in np.arange(-2.0, w + 2.5, 1.8):
            for gy in np.arange(-2.0, l + 8.0, 2.0):
                area("panel", float(gx), float(gy), ceiling, 0.6, 0.6, 55 * power)
        bpy.context.scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.35
    elif lighting == "canopy":
        hz = rnd.uniform(0.95, 1.1)
        canopy = principled("canopy", hex_rgb("#141414"), 0.6)
        box("canopy", w / 2 - 0.55, 0.15 * l, hz, w / 2 + 0.55, 0.85 * l, hz + 0.12, canopy)
        for k in range(3):
            area(f"canopy-{k}", w / 2, l * (0.25 + 0.25 * k), hz - 0.01, 0.9, l * 0.22, 70 * power)
    elif lighting in ("hall", "bar"):
        n = 3 if l > 2.2 else 2
        hz = rnd.uniform(0.85, 1.05)
        for k in range(n):
            y = l * (k + 0.5) / n
            shade = cylinder(f"shade-{k}", w / 2, y, 0.2, hz, hz + 0.18, shade_mat)
            area(f"lamp-{k}", w / 2, y, hz - 0.005, 0.32, 0.32, 45 * power, "DISK")
            cylinder(f"cord-{k}", w / 2, y, 0.004, hz + 0.18, hz + 2.0, principled("cord", (0.02, 0.02, 0.02, 1), 0.5), 8)
        if lighting == "bar":
            # Warm room lights away from the table.
            area("room", w + 1.0, l / 2, floor_z + 2.6, 0.6, 0.6, 120 * power)
    else:
        # Home: one ceiling light and a window.
        area("ceiling", w / 2 + rnd.uniform(-0.5, 0.5), l / 2 + rnd.uniform(-0.8, 0.8), floor_z + 2.5, 0.5, 0.5, 70 * power)
        # Just inside the left wall (at least 1 m from the table), facing the table.
        edge = t["cushionDepthM"] + t["railWoodM"]
        win = area("window", -edge - 0.9, l / 2, floor_z + 1.5, 1.2, 1.0, rnd.uniform(15, 50))
        win.data.color = kelvin_rgb(6500)
        win.rotation_euler = (0, math.radians(-90), 0)


def build_camera(spec, rnd):
    c = spec["camera"]
    cam = bpy.data.cameras.new("phone")
    cam.lens = c["focal35mm"]
    # A phone's 4:3 picture with the field of view of a full-frame lens of focal35mm: the
    # equivalent sensor is the 4:3 frame with full frame's diagonal (34.6 by 26 mm).
    cam.sensor_fit = "AUTO"
    cam.sensor_width = 34.6
    cam.clip_start = 0.02
    cam.dof.use_dof = True
    cam.dof.focus_distance = (Vector(c["target"]) - Vector(c["position"])).length * rnd.uniform(0.6, 1.0)
    # A phone's f/1.6 to f/2.2 on its small sensor, as a full-frame f-number.
    cam.dof.aperture_fstop = rnd.uniform(8.0, 14.0)
    obj = bpy.data.objects.new("phone", cam)
    bpy.context.scene.collection.objects.link(obj)
    pos = Vector(c["position"])
    target = Vector(c["target"])
    quat = (target - pos).to_track_quat("-Z", "Y")
    obj.matrix_world = Matrix.Translation(pos) @ quat.to_matrix().to_4x4() @ Matrix.Rotation(math.radians(c["rollDeg"]), 4, "Z")
    bpy.context.scene.camera = obj
    return obj


def phone_look(raw_png, jpg, rnd):
    """
    What a phone's camera does to a picture: a little shake, smoothing by its noise reduction,
    sharpening, sensor noise that grows with brightness (and is worse in the dark), a light
    vignette, then JPEG compression. Strengths vary from photo to photo.
    """
    img = bpy.data.images.load(raw_png)
    W, H = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)
    rgb = px[:, :, :3]

    def blur3(a):
        k = (0.25, 0.5, 0.25)
        a = k[0] * np.roll(a, 1, 0) + k[1] * a + k[2] * np.roll(a, -1, 0)
        return k[0] * np.roll(a, 1, 1) + k[1] * a + k[2] * np.roll(a, -1, 1)

    if rnd.random() < 0.5:
        # Hand shake: a short straight smear.
        length = rnd.uniform(0.5, 3.0)
        ang = rnd.uniform(0, math.pi)
        steps = max(2, int(length * 2))
        acc = np.zeros_like(rgb)
        for k in range(steps):
            f = k / (steps - 1) - 0.5
            dx, dy = int(round(f * length * math.cos(ang))), int(round(f * length * math.sin(ang)))
            acc += np.roll(np.roll(rgb, dy, 0), dx, 1)
        rgb = acc / steps
    smooth = blur3(rgb)
    if rnd.random() < 0.5:
        rgb = 0.5 * rgb + 0.5 * smooth
    rgb = rgb + rnd.uniform(0.3, 1.0) * (rgb - blur3(rgb))  # sharpening
    gen = np.random.default_rng(rnd.randrange(2**31))
    read, shot = rnd.uniform(0.003, 0.012), rnd.uniform(0.004, 0.02)
    sigma = read + shot * np.sqrt(np.clip(rgb.mean(axis=2, keepdims=True), 0, 1))
    luma_noise = gen.normal(0, 1, (H, W, 1)).astype(np.float32)
    chroma_noise = gen.normal(0, 0.5, (H, W, 3)).astype(np.float32)
    rgb = rgb + sigma * (luma_noise + chroma_noise)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    rr = ((xx - W / 2) ** 2 + (yy - H / 2) ** 2) / ((W / 2) ** 2 + (H / 2) ** 2)
    rgb = rgb * (1 - rnd.uniform(0.0, 0.25) * rr)[:, :, None]
    px[:, :, :3] = np.clip(rgb, 0, 1)
    out = bpy.data.images.new("phone", W, H)
    out.pixels = px.ravel()
    sc = bpy.context.scene
    sc.view_settings.exposure = 0.0  # already applied in the render
    sc.render.image_settings.file_format = "JPEG"
    sc.render.image_settings.quality = rnd.randint(70, 92)
    out.save_render(jpg, scene=sc)


# --------------------------------------------------------------------------------------------
# Labels
# --------------------------------------------------------------------------------------------


def fibonacci_sphere(n):
    pts = []
    g = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        z = 1 - 2 * (i + 0.5) / n
        rr = math.sqrt(1 - z * z)
        pts.append(Vector((rr * math.cos(g * i), rr * math.sin(g * i), z)))
    return pts


def labels(spec, balls, cam):
    sc = bpy.context.scene
    deps = bpy.context.evaluated_depsgraph_get()
    W, H = sc.render.resolution_x, sc.render.resolution_y
    origin = cam.matrix_world.translation
    dirs = fibonacci_sphere(400)
    out = []
    for b, obj in zip(spec["balls"], balls):
        centre = obj.matrix_world.translation
        r = b["radiusM"]
        front, seen = [], []
        for u in dirs:
            p = centre + u * r
            to = p - origin
            if u.dot(to) >= 0:
                continue  # faces away from the camera
            ndc = world_to_camera_view(sc, cam, p)
            if ndc.z <= 0:
                continue
            px = (ndc.x * W, (1 - ndc.y) * H)
            front.append(px)
            # A little past the point: the faceted mesh lies up to a fraction of a millimetre
            # inside the true sphere the point is on.
            hit, loc, _n, _i, hit_obj, _m = sc.ray_cast(deps, origin, to.normalized(), distance=to.length + 0.005)
            if hit and (hit_obj.name == obj.name or (hit_obj.parent and hit_obj.parent.name == obj.name)) and (loc - p).length < 0.003:
                seen.append(px)

        if not front:
            continue

        def bbox(ps):
            xs, ys = [p[0] for p in ps], [p[1] for p in ps]
            return [max(0.0, min(xs)), max(0.0, min(ys)), min(W, max(xs)), min(H, max(ys))]

        c = world_to_camera_view(sc, cam, centre)
        out.append(
            {
                "kind": b["kind"],
                "tableXY": [b["x"], b["y"]],
                "centrePx": [c.x * W, (1 - c.y) * H],
                "box": bbox(front),
                "visibleBox": bbox(seen) if seen else None,
                "visible": len(seen) / len(front),
            }
        )
    t = spec["table"]
    corners = []
    for x, y in ((0, 0), (t["widthM"], 0), (t["widthM"], t["lengthM"]), (0, t["lengthM"])):
        c = world_to_camera_view(sc, cam, Vector((x, y, t["noseHeightM"])))
        corners.append([c.x * W, (1 - c.y) * H])
    return {"width": W, "height": H, "balls": out, "noseCorners": corners}


def draw_boxes(jpg, info, png):
    img = bpy.data.images.load(jpg)
    W, H = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)
    for b in info["balls"]:
        if b["visible"] < 0.05 or not b["visibleBox"]:
            continue
        x0, y0, x1, y1 = [int(round(v)) for v in b["visibleBox"]]
        colour = (0.1, 1.0, 0.2, 1.0) if b["visible"] > 0.5 else (1.0, 0.7, 0.1, 1.0)
        for x in range(max(0, x0), min(W, x1 + 1)):
            for y in (y0, y1):
                if 0 <= y < H:
                    px[H - 1 - y, x] = colour
        for y in range(max(0, y0), min(H, y1 + 1)):
            for x in (x0, x1):
                if 0 <= x < W:
                    px[H - 1 - y, x] = colour
    for (ax, ay), (bx, by) in zip(info["noseCorners"], info["noseCorners"][1:] + info["noseCorners"][:1]):
        steps = int(max(abs(bx - ax), abs(by - ay))) + 1
        for k in range(steps):
            x = int(ax + (bx - ax) * k / steps)
            y = int(ay + (by - ay) * k / steps)
            if 0 <= x < W and 0 <= y < H:
                px[H - 1 - y, x] = (0.2, 0.8, 1.0, 1.0)
    out = bpy.data.images.new("boxes", W, H)
    out.pixels = px.ravel()
    out.filepath_raw = png
    out.file_format = "PNG"
    out.save()


# --------------------------------------------------------------------------------------------


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    # Absolute: Blender resolves a relative render path against its own idea of the current
    # directory, not the shell's.
    scenes_path, out_dir = os.path.abspath(argv[0]), os.path.abspath(argv[1])
    samples = int(argv[argv.index("--samples") + 1]) if "--samples" in argv else 96
    only = argv[argv.index("--only") + 1] if "--only" in argv else None
    assets = os.path.abspath(argv[argv.index("--assets") + 1]) if "--assets" in argv else None
    # --batch: a training run. Skips scenes already rendered (so a stopped run resumes),
    # carries on past a scene that fails, writes YOLO labels and no checking pictures.
    batch = "--batch" in argv
    os.makedirs(out_dir, exist_ok=True)
    with open(scenes_path, encoding="utf-8") as f:
        scenes = json.load(f)
    started = time.time()
    done = 0
    for spec in scenes:
        if only and spec["id"] != only:
            continue
        if batch and all(os.path.exists(os.path.join(out_dir, spec["id"] + ext)) for ext in (".jpg", ".json", ".txt")):
            continue
        try:
            render_one(spec, out_dir, samples, assets, batch)
        except Exception as e:  # noqa: BLE001 - one bad scene must not stop a night's run
            print(f"FAILED {spec['id']}: {e!r}", flush=True)
            if not batch:
                raise
            continue
        done += 1
        if batch:
            each = (time.time() - started) / done
            print(f"progress {done} rendered, {each:.1f} s each", flush=True)


def yolo_lines(info, min_visible=0.3, min_px=4.0):
    """One line per ball that can be seen well enough: class 0 ("ball"), centre and size of
    its visible box, as fractions of the picture."""
    W, H = info["width"], info["height"]
    lines = []
    for b in info["balls"]:
        vb = b.get("visibleBox")
        if not vb or b["visible"] < min_visible:
            continue
        x0, y0, x1, y1 = vb
        if x1 - x0 < min_px or y1 - y0 < min_px:
            continue
        lines.append(f"0 {(x0 + x1) / 2 / W:.6f} {(y0 + y1) / 2 / H:.6f} {(x1 - x0) / W:.6f} {(y1 - y0) / H:.6f}")
    return lines


def render_one(spec, out_dir, samples, assets, batch):
    if True:
        rnd = random.Random(spec["room"]["seed"])
        reset()
        device = setup_render(spec, samples)
        build_world(spec, rnd)
        floor_z = build_table(spec, rnd)
        balls = build_balls(spec, rnd)
        used = build_room_assets(spec, floor_z, rnd, assets) if assets else build_room(spec, floor_z, rnd)
        build_lights(spec, floor_z, rnd, with_assets=bool(assets))
        cam = build_camera(spec, rnd)
        jpg = os.path.join(out_dir, spec["id"] + ".jpg")
        raw = os.path.join(out_dir, spec["id"] + "-raw.png")
        bpy.context.scene.render.filepath = raw
        bpy.ops.render.render(write_still=True)
        phone_look(raw, jpg, rnd)
        os.remove(raw)
        info = labels(spec, balls, cam)
        info["about"] = spec["about"]
        if assets:
            info["assets"] = used
        with open(os.path.join(out_dir, spec["id"] + ".json"), "w", encoding="utf-8") as f:
            json.dump(info, f, indent=1)
        with open(os.path.join(out_dir, spec["id"] + ".txt"), "w", encoding="utf-8") as f:
            f.write("\n".join(yolo_lines(info)) + "\n")
        if not batch:
            draw_boxes(jpg, info, os.path.join(out_dir, spec["id"] + "-boxes.png"))
        print(f"rendered {spec['id']} on {device}: {len(info['balls'])} balls labelled", flush=True)


main()
