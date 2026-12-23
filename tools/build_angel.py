# God's Eye: the weeping-angel statue, built from scratch in Blender.
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P tools/build_angel.py
# Writes public/assets/models/angel.glb (game model) and docs/angel-preview.png
# (white + red variants, torch-lit). Everything is procedural: no scans, no
# downloaded meshes. Blender axes: +Z up, the angel faces -Y; after glTF export
# that is +Y up, facing +Z, origin at the feet, 2.3 m to the hood peak.
import bpy, bmesh, math, os, random
from mathutils import Vector, Matrix, Quaternion
random.seed(17)
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GLB = os.path.join(ROOT, 'public', 'assets', 'models', 'angel.glb')
PNG = os.path.join(ROOT, 'docs', 'angel-preview.png')
os.makedirs(os.path.dirname(GLB), exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
TAU = math.tau

# ---------------------------------------------------------------- helpers
def clamp(x, a=0., b=1.): return max(a, min(b, x))
def lerp(a, b, t): return a + (b - a) * t
def sstep(a, b, x):
    t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t)
def fold(n, th, ph):
    # hanging-cloth fold: sharp valleys, round ridges, zero mean
    return abs(math.sin(n * th / 2 + ph)) - 0.6366
def curve(keys, x):
    # piecewise cubic Hermite through (x, v0, v1, ...) keys
    if x <= keys[0][0]: return keys[0][1:]
    if x >= keys[-1][0]: return keys[-1][1:]
    for i in range(len(keys) - 1):
        if keys[i][0] <= x <= keys[i + 1][0]: break
    k0, k1 = keys[i], keys[i + 1]
    h = k1[0] - k0[0]; t = (x - k0[0]) / h
    def slope(j):
        a = keys[max(j - 1, 0)]; b = keys[min(j + 1, len(keys) - 1)]
        return [(b[c] - a[c]) / (b[0] - a[0]) for c in range(1, len(k0))]
    m0, m1 = slope(i), slope(i + 1)
    h00 = 2*t**3 - 3*t*t + 1; h10 = t**3 - 2*t*t + t; h01 = -2*t**3 + 3*t*t; h11 = t**3 - t*t
    return [h00*k0[c+1] + h10*h*m0[c] + h01*k1[c+1] + h11*h*m1[c] for c in range(len(k0) - 1)]
def spline(pts, n):
    # Catmull-Rom through points, n samples
    out = []
    P = [pts[0] * 2 - pts[1]] + list(pts) + [pts[-1] * 2 - pts[-2]]
    segs = len(pts) - 1
    for k in range(n):
        g = k / (n - 1) * segs; i = min(int(g), segs - 1); t = g - i
        p0, p1, p2, p3 = P[i], P[i + 1], P[i + 2], P[i + 3]
        out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2*p0 - 5*p1 + 4*p2 - p3) * t*t + (-p0 + 3*p1 - 3*p2 + p3) * t**3))
    return out
def grid(rows, cols, wrap, base=0):
    f = []
    for i in range(rows - 1):
        for j in range(cols if wrap else cols - 1):
            a = base + i*cols + j; b = base + i*cols + (j + 1) % cols
            f.append((a, b, b + cols, a + cols))
    return f
def fan(ring_idx, centre, reverse=False):
    f = []
    for j in range(len(ring_idx)):
        a, b = ring_idx[j], ring_idx[(j + 1) % len(ring_idx)]
        f.append((b, a, centre) if reverse else (a, b, centre))
    return f
def make(name, verts, faces, smooth=True):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], faces); me.validate(); me.update()
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    if smooth: me.shade_smooth()
    return o
def apply_mods(o):
    with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
        for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)
def solidify(o, t, offset=-1.):
    m = o.modifiers.new('thick', 'SOLIDIFY'); m.thickness = t; m.offset = offset; m.use_rim = True; m.use_even_offset = True
    apply_mods(o); return o
def join(objs, name):
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs, object=objs[0]):
        bpy.ops.object.join()
    o = objs[0]; o.name = name; o.data.name = name; return o
def merge_close(o, d=1e-4):
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=d); bm.to_mesh(o.data); bm.free(); o.data.update()
def smooth_by_angle(o, deg):
    with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o], selected_editable_objects=[o]):
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(deg))
def frame_from(t, hint=Vector((0, 0, 1))):
    t = t.normalized(); u = hint - t * hint.dot(t)
    if u.length < 1e-4: u = Vector((1, 0, 0)) - t * t.x
    u.normalize(); return u, t.cross(u)
def tube(path, radii, sides, ry=None, caps=(True, True), hint=Vector((0, 0, 1)), drape=None, start_angle=0.):
    """Rings along path with parallel-transported frames. ry: per-ring second radius
    (ellipse). drape(i, p, radial)-> offset. Returns verts, faces."""
    n = len(path); verts = []; faces = []
    tangents = [(path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized() for i in range(n)]
    u, v = frame_from(tangents[0], hint)
    for i in range(n):
        if i:
            # parallel transport
            r = tangents[i - 1].rotation_difference(tangents[i]); u = (r @ u).normalized(); v = tangents[i].cross(u)
        for k in range(sides):
            a = start_angle + TAU * k / sides
            radial = u * math.cos(a) + v * math.sin(a)
            p = path[i] + u * (math.cos(a) * radii[i]) + v * (math.sin(a) * (ry[i] if ry else radii[i]))
            if drape: p = p + drape(i, p, radial)
            verts.append(p)
    faces += grid(n, sides, True)
    if caps[0]:
        verts.append(path[0] - tangents[0] * radii[0] * 0.3); faces += fan(list(range(sides)), len(verts) - 1, reverse=True)
    if caps[1]:
        base = (n - 1) * sides
        verts.append(path[-1] + tangents[-1] * radii[-1] * 0.3); faces += fan(list(range(base, base + sides)), len(verts) - 1)
    return verts, faces
def mirror_x(verts, faces):
    return [Vector((-v.x, v.y, v.z)) for v in verts], [tuple(reversed(f)) for f in faces]
class Builder:
    def __init__(s): s.v = []; s.f = []
    def add(s, verts, faces):
        b = len(s.v); s.v += list(verts); s.f += [tuple(i + b for i in f) for f in faces]; return s

# ---------------------------------------------------------------- materials
def material(name, color, rough, emission=None, strength=1.):
    m = bpy.data.materials.new(name); m.use_nodes = True; m.diffuse_color = (*color, 1)
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1); p.inputs['Roughness'].default_value = rough
    if emission:
        p.inputs['Emission Color'].default_value = (*emission, 1); p.inputs['Emission Strength'].default_value = strength
    return m
STONE = material('angel_stone', (0.60, 0.58, 0.54), 0.86)          # robe, hood, hands: tint per variant
WING = material('angel_wing', (0.57, 0.555, 0.52), 0.9)             # feathers: tint per variant (double-sided)
SHADOW = material('angel_shadow', (0.006, 0.0055, 0.0055), 0.95)      # the dark head inside the hood
EYES = material('angel_eyes', (0.05, 0.0, 0.0), 0.4, (1.0, 0.09, 0.04), 6.)   # emissive, recolour per variant
HALO = material('angel_halo', (0.9, 0.8, 0.55), 0.5, (1.0, 0.82, 0.5), 0.9)
for m in (STONE, SHADOW, EYES, HALO): m.use_backface_culling = True

# ---------------------------------------------------------------- robe
# Floor-length robe: superellipse rings, deep hanging folds below a cord belt,
# a knee pushing the cloth forward, and a pooled scalloped hem.
BELT = 1.18
ROBE_KEYS = [  # z, half-width x, half-depth y, superellipse n, y offset (train)
    (0.00, .47, .43, 2.0, .045), (0.05, .455, .415, 2.0, .04), (0.30, .39, .345, 2.0, .025), (0.70, .330, .272, 2.1, .01),
    (1.00, .292, .232, 2.2, 0), (BELT, .255, .196, 2.3, 0), (1.35, .282, .202, 2.5, 0), (1.50, .318, .205, 2.7, .005),
    (1.60, .330, .200, 2.8, .01), (1.68, .272, .172, 2.6, .01), (1.75, .13, .11, 2.2, .01), (1.80, .07, .07, 2.0, .01)]
PH = [random.uniform(0, TAU) for _ in range(8)]
def se(th, n):
    s, c = math.sin(th), math.cos(th)
    return math.copysign(abs(s) ** (2 / n), s), math.copysign(abs(c) ** (2 / n), c)
def robe_disp(th, z):
    below = sstep(BELT - 0.05, 0.05, z)
    d = below * (0.062 * fold(7, th, PH[0] + 0.9 * z) + 0.028 * fold(12, th, PH[1] - 1.3 * z) + 0.008 * fold(23, th, PH[2] + 2 * z))
    # gathered pleats either side of the belt
    d += 0.009 * math.exp(-((z - BELT) / 0.09) ** 2) * fold(28, th, PH[3])
    # soft diagonal bodice folds running down to the belt
    up = sstep(BELT + 0.02, BELT + 0.12, z) * sstep(1.66, 1.5, z)
    d += up * 0.009 * math.sin(11 * th + 9 * (z - BELT) * math.copysign(1, math.sin(th)) + PH[4])
    # left knee forward (contrapposto), drapery breaking over it
    d += 0.034 * math.exp(-((th + 0.42) / 0.38) ** 2 - ((z - 0.62) / 0.23) ** 2)
    # pooled hem
    d += 0.03 * sstep(0.09, 0.0, z) + 0.012 * sstep(0.06, 0, z) * math.sin(5 * th + PH[5])
    return d
def robe_point(th, z):
    a, b, n, yo = curve(ROBE_KEYS, z)
    sx, sy = se(th, n)
    d = robe_disp(th, z)
    return Vector((a * sx + d * math.sin(th), -b * sy + yo - d * math.cos(th), z))
def build_robe():
    N = 80
    zs = [0, .012, .03, .06, .1, .16, .23, .31, .40, .49, .58, .67, .76, .85, .94, 1.02, 1.09, 1.14, 1.18, 1.22, 1.27,
          1.33, 1.40, 1.47, 1.54, 1.60, 1.65, 1.70, 1.75, 1.78]
    verts = [robe_point(TAU * j / N, z) for z in zs for j in range(N)]
    faces = grid(len(zs), N, True)
    verts.append(Vector((0, .03, 0))); faces += fan(list(range(N)), len(verts) - 1, reverse=True)
    verts.append(Vector((0, .01, 1.80))); faces += fan(list(range((len(zs) - 1) * N, len(zs) * N)), len(verts) - 1)
    B = Builder().add(verts, faces)
    # cord belt, knotted off-centre, two weighted ends hanging down the front
    knot_th = 0.28
    ring = [robe_point(TAU * j / 44, BELT - 0.018 * max(0, math.cos(TAU * j / 44)) ** 3) for j in range(44)]
    ring = [p + Vector((p.x, p.y - 0.0, 0)).normalized() * 0.013 for p in ring]
    ring.append(ring[0]); ring.append(ring[1])
    v, f = tube(ring, [0.016] * len(ring), 7, caps=(False, False)); B.add(v, f)
    knot = robe_point(knot_th, BELT - 0.02); kn = Vector((math.sin(knot_th), -math.cos(knot_th), 0))
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.034)
    kv = [Vector(x.co) * Vector((1, .75, .9)) + knot + kn * 0.03 for x in bm.verts]; kf = [tuple(x.index for x in face.verts) for face in bm.faces]; bm.free()
    B.add(kv, kf)
    for k, (dth, bottom, sway) in enumerate([(-0.05, 0.70, 0.02), (0.06, 0.80, -0.015)]):
        pts = []
        for i in range(12):
            t = i / 11; z = lerp(BELT - 0.04, bottom, t); th = knot_th + dth * t + sway * math.sin(t * 3)
            p = robe_point(th, z); pts.append(p + Vector((math.sin(th), -math.cos(th), 0)) * (0.024 + 0.01 * (1 - t)))
        v, f = tube(pts, [0.012] * 12, 6, caps=(True, False)); B.add(v, f)
        # tassel
        tip = pts[-1]; tv = []
        for i, (dz, r) in enumerate([(0, .014), (-.02, .022), (-.07, .026), (-.085, .02)]):
            for j in range(8):
                a = TAU * j / 8; tv.append(tip + Vector((r * math.cos(a), r * math.sin(a), dz)))
        tf = grid(4, 8, True); tv.append(tip + Vector((0, 0, -0.09))); tf += fan(list(range(24, 32)), len(tv) - 1)
        B.add(tv, tf)
    return make('robe', B.v, B.f)

# ---------------------------------------------------------------- hood + mantle
HEAD_C = Vector((0, 0.03, 1.95))      # inner head centre (face at y = 1.95 m)
HEAD_R = Vector((0.105, 0.12, 0.14))
HOOD_C = Vector((0, 0.03, 1.965))
def hood_radius(e, ph):
    back = (1 - math.cos(ph)) / 2
    r = 0.212 + 0.085 * back * max(0, math.cos(e)) ** 1.5 + 0.24 * max(0, -e) ** 1.6
    r += 0.09 * sstep(0.35, 1.45, e)              # tall, smooth crown
    r += 0.012 * math.sin(5 * ph + 2 * e + PH[6]) * sstep(1.4, 0.2, e) * back
    return r
def OPEN(e): return 0.86 * sstep(1.06, 0.42, e) ** 0.6
def build_hood():
    E = [lerp(-0.78, 1.5, i / 19) for i in range(20)]
    C = 38
    verts = []
    for e in E:
        ph0 = OPEN(e)
        for j in range(C):
            ph = lerp(ph0, TAU - ph0, j / (C - 1))
            r = hood_radius(e, ph)
            d = Vector((math.sin(ph) * math.cos(e), -math.cos(ph) * math.cos(e), math.sin(e)))
            p = HOOD_C + d * r
            edge = max(sstep(6, 0, j), sstep(C - 7, C - 1, j)) ** 1.5 * sstep(1.1, 0.5, e)
            p += Vector((0, -0.04, -0.01)) * edge + Vector((-p.x * 0.08, 0, 0)) * edge   # cowl lip pulled forward
            verts.append(p)
    faces = grid(len(E), C, False)
    top = len(E) - 1
    ring = verts[top * C:top * C + C - 1]
    verts.append(sum(ring, Vector()) / len(ring) + Vector((0, 0, 0.012)))
    faces += [(top * C + j, top * C + j + 1, len(verts) - 1) for j in range(C - 1)]
    hood = make('hood_shell', verts, faces); merge_close(hood); hood.modifiers.new('t', 'SOLIDIFY'); hood.modifiers['t'].thickness = 0.018; hood.modifiers['t'].offset = -1; hood.modifiers['t'].use_rim = True; apply_mods(hood)
    # rolled lip around the face opening
    keep = [i for i in range(len(E)) if OPEN(E[i]) > 0.12 and E[i] > -0.45]
    left = [Vector(verts[i * C]) for i in keep]; right = [Vector(verts[i * C + C - 1]) for i in keep]
    lip = spline(left + list(reversed(right)), 40)
    lip = [p + (HOOD_C - p).normalized() * 0.009 for p in lip]
    lr = [0.014 * (0.55 + 0.45 * math.sin(math.pi * k / 39)) for k in range(40)]
    v, f = tube(lip, lr, 7, hint=Vector((0, -1, 0)))
    rim = make('hood_lip', v, f)
    # mantle: a short cape over the shoulders with heavy radial folds
    N = 60
    MK = [(0, 0, .12, .11), (.12, .10, .245, .185), (.28, .27, .375, .255), (.45, .47, .435, .295), (.7, .73, .465, .322), (1, 1, .485, .338)]
    vs = [0, .07, .15, .25, .35, .45, .56, .68, .8, .91, 1]
    mv = []
    for v_ in vs:
        zf, rx, ry = curve(MK, v_)
        for j in range(N):
            th = TAU * j / N
            front = max(0, math.cos(th)) ** 2
            hem = 1.38 - 0.03 * math.cos(th) ** 2 + 0.17 * front    # short in front (a yoke), long over the shoulders
            ry_ = ry * (1 - 0.16 * front * sstep(0.1, 0.5, v_))
            z = 1.80 - zf * (1.80 - hem)
            sx, sy = se(th, 2.5)
            d = v_ ** 1.4 * (0.034 * fold(9, th, PH[7] + 0.5 * v_) + 0.012 * fold(17, th, PH[2] - v_)) + 0.004 * fold(20, th, 0) * (1 - v_)
            mv.append(Vector((rx * sx + d * math.sin(th), -ry_ * sy + 0.012 - d * math.cos(th), z - 0.02 * v_ ** 2 * fold(9, th, PH[7]))))
    mantle = make('mantle', mv, grid(len(vs), N, True)); solidify(mantle, 0.017)
    return join([hood, rim, mantle], 'hood')

# ---------------------------------------------------------------- head + eyes
def build_head():
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=22, v_segments=14, radius=1.0)
    verts = []
    for x in bm.verts:
        p = Vector(x.co); q = Vector((p.x * HEAD_R.x, p.y * HEAD_R.y, p.z * HEAD_R.z))
        for s in (-1, 1):   # eye sockets
            dd = ((p.x - s * 0.40) / 0.26) ** 2 + ((p.z - 0.10) / 0.2) ** 2
            if p.y < 0: q.y += 0.02 * math.exp(-dd * 2)
        q.y -= 0.012 * math.exp(-((p.z + 0.05) / 0.25) ** 2 - (p.x / 0.15) ** 2) * (p.y < 0)   # nose ridge
        verts.append(HEAD_C + q)
    faces = [tuple(v.index for v in f.verts) for f in bm.faces]; bm.free()
    B = Builder().add(verts, faces)
    v, f = tube([Vector((0, 0.05, 1.66)), Vector((0, 0.04, 1.86))], [0.065, 0.06], 12); B.add(v, f)
    head = make('head', B.v, B.f)
    ev = []; ef = []
    for s in (-1, 1):
        bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=1.0)
        R = Matrix.Rotation(-s * 0.2, 3, 'Y')
        base = len(ev)
        for x in bm.verts:
            p = Vector(x.co); p = Vector((p.x * 0.024, p.y * 0.008, p.z * 0.0095)); p = R @ p
            ev.append(p + Vector((s * 0.043, HEAD_C.y - HEAD_R.y + 0.016, HEAD_C.z + 0.016)))
        ef += [tuple(base + v.index for v in f.verts) for f in bm.faces]; bm.free()
    eyes = make('eyes', ev, ef)
    return head, eyes

# ---------------------------------------------------------------- arms (sleeves + hands), three poses
L_UP, L_FORE = 0.38, 0.35
SH = Vector((0.285, 0.02, 1.60))
def ik(S, W, pole):
    d = (W - S); dist = min(d.length, L_UP + L_FORE - 1e-3); n = d.normalized()
    a = (L_UP ** 2 - L_FORE ** 2 + dist ** 2) / (2 * dist); h = math.sqrt(max(0, L_UP ** 2 - a * a))
    pp = (pole - n * pole.dot(n)).normalized()
    return S + n * a + pp * h
def face_point(x, z, gap):
    # point just in front of the inner head surface, and the face normal there
    ex = x / HEAD_R.x; ez = (z - HEAD_C.z) / HEAD_R.z
    ey = -math.sqrt(max(0.02, 1 - ex * ex - ez * ez))
    p = HEAD_C + Vector((ex * HEAD_R.x, ey * HEAD_R.y, ez * HEAD_R.z))
    nrm = Vector((ex / HEAD_R.x, ey / HEAD_R.y, ez / HEAD_R.z)).normalized()
    return p + nrm * gap, nrm
FINGERS = [  # across, length, radius
    (0.037, 0.090, 0.0158), (0.0125, 0.099, 0.0165), (-0.0125, 0.093, 0.0158), (-0.037, 0.075, 0.0143)]
def hand_geo(W, f, p, curl, spread, thumb_open):
    """Canonical hand: a toward the thumb, b along the fingers, c out of the palm."""
    f = f.normalized(); p = (p - f * p.dot(f)).normalized(); t = p.cross(f)
    HS = 1.12
    X = lambda a, b, c: W + (t * a + f * b + p * c) * HS
    B = Builder()
    # wrist stub + palm: rounded-rectangle rings
    rings = [(-0.09, .030, .028), (-0.04, .034, .022), (0, .036, .018), (0.03, .043, .0175), (0.065, .053, .0185), (0.095, .055, .018), (0.112, .053, .016)]
    S = 14; verts = []
    for b, hw, ht in rings:
        for k in range(S):
            a = TAU * k / S; ca, sa = math.cos(a), math.sin(a)
            ua = math.copysign(abs(ca) ** 0.55, ca); uc = math.copysign(abs(sa) ** 0.8, sa)
            arch = -0.006 * (1 - ua * ua) if uc < 0 else 0.003 * (1 - ua * ua)   # domed back, cupped palm
            verts.append(X(ua * hw - (0.004 if b > 0.06 else 0) * ua, b, uc * ht + arch))
    faces = grid(len(rings), S, True)
    verts.append(X(0, -0.095, 0)); faces += fan(list(range(S)), len(verts) - 1, reverse=True)
    verts.append(X(0, 0.117, 0)); faces += fan(list(range((len(rings) - 1) * S, len(rings) * S)), len(verts) - 1)
    B.add(verts, faces)
    def finger(base, d0, length, r, bends, segs=(3, 2, 2)):
        length *= HS; r *= HS
        pts = [base]; rad = [r * 1.05]; d = d0.normalized(); pos = base
        lens = (0.45, 0.30, 0.25)
        for ph_i in range(3):
            axis = d.cross(p).normalized() if abs(d.dot(p)) < 0.99 else t
            d = (Quaternion(axis, bends[ph_i]) @ d).normalized()
            for s_i in range(segs[ph_i]):
                pos = pos + d * (length * lens[ph_i] / segs[ph_i]); pts.append(pos)
                rad.append(r * lerp(1.0, 0.82, len(pts) / 8))
        # rounded tip
        pts.append(pos + d * r * 0.55); rad.append(r * 0.75)
        v_, f_ = tube(pts, rad, 8, hint=p, caps=(True, True)); B.add(v_, f_)
    for i, (a, L, r) in enumerate(FINGERS):
        sp = spread * (i - 1.5) / 1.5
        d0 = (f * math.cos(sp) + t * math.sin(sp))
        finger(X(a, 0.104, -0.002), d0, L, r, [c * (1 + 0.15 * abs(i - 1.5)) for c in curl])
    # thumb from the heel of the palm, angled across
    td = (t * 0.62 + f * 0.62 + p * (0.35 + thumb_open)).normalized()
    finger(X(0.038, 0.018, 0.008), td, 0.095, 0.0155, [curl[0] * 0.5 + 0.15, curl[1] * 0.6, curl[2] * 0.5], segs=(3, 2, 2))
    return B
def arm_geo(W, pole, f, p, curl, spread=0.05, thumb_open=0.):
    E = ik(SH, W, pole)
    up = (E - SH).normalized(); fore = (W - E).normalized()
    # sleeve centreline: shoulder (inside the mantle) -> soft elbow -> bell cuff
    S0 = SH - up * 0.05
    A = SH + (E - SH) * 0.62; Bp = E + (W - E) * 0.28
    path = [S0, SH, SH + (E - SH) * 0.3]
    for k in range(1, 6):
        t = k / 6; path.append((1 - t) ** 2 * A + 2 * (1 - t) * t * E + t * t * Bp)
    cuff = E + (W - E) * 0.76
    for k in range(1, 7): path.append(Bp.lerp(cuff, k / 6))
    n = len(path)
    rad = [0.058, 0.072] + [lerp(0.071, 0.064, i / 6) for i in range(1, 7)] + [lerp(0.066, 0.104, (k / 6) ** 1.5) for k in range(1, 7)]
    rad = rad[:n]
    gdown = Vector((0, 0, -1))
    def drape(i, pt, radial):
        w = clamp((i - 8) / (n - 9)) ** 1.5
        hang = max(0., -radial.z) ** 1.3
        return gdown * (0.085 * w * hang) + radial * (0.006 * math.sin(i * 1.7 + radial.x * 9))
    # outer surface, lip, then inner surface back toward the elbow
    tang = (path[-1] - path[-2]).normalized()
    full = path + [path[-1] + tang * 0.004, path[-1] - tang * 0.02, path[-2] - tang * 0.01, path[-4]]
    frad = rad + [rad[-1] * 0.96, rad[-1] * 0.9, rad[-2] * 0.85, rad[-4] * 0.75]
    S = 18
    # build rings manually so inner rings keep the outer frames
    tangents = [(path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized() for i in range(n)]
    u, v = frame_from(tangents[0], Vector((0, 1, 0))); frames = []
    for i in range(n):
        if i: r = tangents[i - 1].rotation_difference(tangents[i]); u = (r @ u).normalized(); v = tangents[i].cross(u)
        frames.append((u, v))
    fr = frames + [frames[-1], frames[-1], frames[-2], frames[-4]]
    verts = []
    for i, c in enumerate(full):
        u, v = fr[i]
        for k in range(S):
            a = TAU * k / S; radial = u * math.cos(a) + v * math.sin(a)
            di0 = i if i < n else (n - 1 if i < n + 2 else n - 2)
            fw = 0.25 + 0.75 * clamp(di0 / (n - 1))
            pt = c + radial * frad[i] * (1 + fw * (0.055 * math.sin(5 * a + 0.7 * di0) + 0.03 * math.sin(9 * a - 1.3 * di0)))
            di = i if i < n else (n - 1 if i < n + 2 else n - 2)
            pt += drape(di, pt, radial) * (1 if i < n + 2 else 0.85)
            verts.append(pt)
    faces = grid(len(full), S, True)
    verts.append(S0 - up * 0.02); faces += fan(list(range(S)), len(verts) - 1, reverse=True)
    last = (len(full) - 1) * S; verts.append(full[-1]); faces += fan(list(range(last, last + S)), len(verts) - 1)
    B = Builder().add(verts, faces)
    # forearm inside the sleeve so the cuff never shows a hole
    fv, ff = tube([E + (W - E) * 0.35, W - fore * 0.05], [0.04, 0.032], 10)
    B.add(fv, ff)
    hb = hand_geo(W, f, p, curl, spread, thumb_open); B.add(hb.v, hb.f)
    return B
def poses():
    # weep: palms laid over the face, fingertips at the brow, elbows dropped out front
    pc = Vector((0.058, -0.112, 1.93))
    f_w = Vector((-0.12, 0.2, 1)).normalized()
    p_w = Vector((-0.38, 1, -0.1)).normalized(); W_w = pc - f_w * 0.07
    return {
        'rest': arm_geo(Vector((0.385, -0.07, 0.935)), Vector((0.2, 1, 0)), Vector((0.05, -0.12, -1)), Vector((-1, 0, 0.05)), (0.28, 0.4, 0.3), 0.04),
        'weep': arm_geo(W_w, Vector((0.45, -0.45, -1.2)), f_w, p_w, (0.12, 0.2, 0.16), 0.02, -0.15),
        'lower': arm_geo(Vector((0.43, -0.2, 0.99)), Vector((0.6, 1, 0.1)), Vector((0.22, -0.42, -1)), Vector((-0.65, 0.55, 0.05)), (0.5, 0.72, 0.55), 0.16, 0.1),
    }
def build_arms():
    P = poses()
    sets = {}
    for k, B in P.items():
        vr = [Vector(x) for x in B.v]; vl, fl = mirror_x(vr, B.f)
        sets[k] = (vr + vl, B.f + [tuple(i + len(vr) for i in f) for f in fl])
    v0, f0 = sets['rest']
    o = make('hands', v0, f0)
    o.shape_key_add(name='Basis', from_mix=False)
    for k in ('weep', 'lower'):
        sk = o.shape_key_add(name=k, from_mix=False)
        for i, co in enumerate(sets[k][0]): sk.data[i].co = co
    return o

# ---------------------------------------------------------------- wings
# Tall raised wings swept behind the shoulders: a rounded wing arm, then three
# layers of feather cards (flight feathers, greater coverts, small marginals).
WROOT = Vector((0.11, 0.17, 1.60))
def wing_basis():
    out = Vector((math.cos(0.6), math.sin(0.6), 0)); up = Vector((0, math.sin(0.2), math.cos(0.2)))
    n = out.cross(up).normalized(); up = n.cross(out).normalized()
    return out, up, n
def feather(L, W, segs, asym=0.7, ridge=0.006, camber=0.012, curl=0.05, tip=4.0):
    """Feather card in local coords: x across, y along, z out of the front face."""
    verts = []; across = [-1, -0.55, 0, 0.55, 1]
    for i in range(segs + 1):
        s = math.sin(i / segs * math.pi / 2) ** 1.25
        w = W * (0.18 + 0.82 * min(1, 2.6 * s) ** 0.55) * math.sqrt(max(0, 1 - s ** tip))
        for k in across:
            x = k * w * (asym if k < 0 else 1)
            z = ridge * (1 - abs(k)) * (1 - 0.5 * s) - camber * k * k * math.sin(math.pi * min(s, 0.9)) - curl * s * s
            verts.append(Vector((x, s * L, z)))
    return verts, grid(segs + 1, 5, False)
def place_feather(B, uv, ang, L, W, segs, w_off, **kw):
    out, up, n = wing_basis()
    ang += random.uniform(-0.025, 0.025); L *= random.uniform(0.97, 1.03)
    v, f = feather(L, W, segs, **kw)
    d = out * math.cos(ang) + up * math.sin(ang); across = d.cross(n)
    o = WROOT + out * uv[0] + up * uv[1]
    res = []
    for p in v:
        q = o + across * p.x + d * p.y + n * (p.z + w_off)
        uu = (q - WROOT).dot(out)
        q += n * (0.16 * (uu / 1.2) ** 2)          # outer wing cups forward around the figure
        res.append(q)
    B.add(res, f)
def build_wing():
    out, up, n = wing_basis()
    edge = spline([Vector((0, 0)), Vector((0.08, 0.26)), Vector((0.2, 0.56)), Vector((0.34, 0.77)), Vector((0.5, 0.85)),
                   Vector((0.66, 0.78)), Vector((0.77, 0.63))], 80)
    def at(t):
        i = clamp(t) * (len(edge) - 1); a = int(min(i, len(edge) - 2)); return edge[a].lerp(edge[a + 1], i - a)
    def nrm_at(t):
        d = at(min(1, t + 0.01)) - at(max(0, t - 0.01)); return Vector((d.y, -d.x)).normalized()   # away from the leading edge
    fl = Builder(); cv = Builder()
    # row 1: flight feathers, secondaries down the arm, primaries off the hand
    for i in range(12):
        s = i / 11; t = lerp(0.12, 1.0, s ** 0.85)
        ang = math.radians(lerp(-101, -60, s ** 1.3))
        L = 0.80 + 0.56 * sstep(0.1, 0.85, s) - (0.07 if i == 11 else 0)
        place_feather(fl, at(t) + nrm_at(t) * 0.06, ang, L, 0.15 if i < 8 else 0.135, 10, -0.0045 * i,
                      asym=0.62 if i > 7 else 0.85, camber=0.016, curl=0.06, tip=9.0 if i < 8 else 6.0)
    # row 2: greater coverts over the quills
    for i in range(13):
        s = i / 12; t = lerp(0.08, 0.98, s)
        ang = math.radians(lerp(-98, -62, s ** 1.2))
        place_feather(cv, at(t) + nrm_at(t) * 0.02, ang, 0.38 + 0.15 * math.sin(s * math.pi * 0.85), 0.118, 6, 0.018 - 0.0018 * i,
                      asym=0.85, camber=0.013, curl=0.035, tip=9.0)
    # row 3: small marginal coverts shingled along the leading edge
    for i in range(20):
        s = i / 19; t = lerp(0.03, 0.99, s)
        ang = math.radians(lerp(-95, -72, s))
        place_feather(cv, at(t) - nrm_at(t) * 0.014, ang, 0.17 + 0.05 * math.sin(s * math.pi), 0.075, 4, 0.034 - 0.0011 * i,
                      asym=1, camber=0.009, curl=0.02, tip=10.0)
    fo = make('wing_flight', fl.v, fl.f); solidify(fo, 0.01, 0)
    co = make('wing_coverts', cv.v, cv.f)
    # the wing arm: a rounded leading edge
    path = [WROOT + out * p.x + up * p.y + n * (0.16 * (p.x / 1.2) ** 2 + 0.004) for p in spline([at(t) for t in (0, .18, .36, .54, .72, .9)], 22)]
    rad = [lerp(0.085, 0.014, (i / 21) ** 1.2) for i in range(22)]
    v, f = tube(path, rad, 10, ry=[r * 0.62 for r in rad], hint=n)
    arm = make('wing_arm', v, f)
    return join([fo, co, arm], 'wing_R')

# ---------------------------------------------------------------- halo
def build_halo():
    path = [Vector((0.26 * math.cos(TAU * k / 56), 0.26 * math.sin(TAU * k / 56), 0)) for k in range(56)]
    path += path[:2]
    v, f = tube(path, [0.0085] * len(path), 6, caps=(False, False))
    R = Matrix.Rotation(-0.25, 3, 'X')
    v = [R @ p + Vector((0, 0.09, 2.42)) for p in v]
    return make('halo', v, f)

# ---------------------------------------------------------------- assemble
robe = build_robe()
hood = build_hood()
head, eyes = build_head()
hands = build_arms()
wing_r = build_wing()
wv = [Vector(x.co) for x in wing_r.data.vertices]
wl_v, wl_f = mirror_x(wv, [tuple(p.vertices) for p in wing_r.data.polygons])
wing_l = make('wing_L', wl_v, wl_f)
halo = build_halo()
for o, m in [(robe, STONE), (hood, STONE), (hands, STONE), (head, SHADOW), (eyes, EYES), (wing_r, WING), (wing_l, WING), (halo, HALO)]:
    o.data.materials.clear(); o.data.materials.append(m)
for o in (robe, head, eyes, halo): smooth_by_angle(o, 80)
for o in (hood, hands): smooth_by_angle(o, 70)
for o in (wing_r, wing_l): smooth_by_angle(o, 55)

# wings pivot at their roots so the flap is a plain rotation
for o, root in [(wing_r, WROOT), (wing_l, Vector((-WROOT.x, WROOT.y, WROOT.z)))]:
    o.data.transform(Matrix.Translation(-root)); o.location = root

# ---------------------------------------------------------------- AO baked into vertex colours
scene.render.engine = 'CYCLES'; scene.cycles.device = 'CPU'; scene.cycles.samples = 160
world = bpy.data.worlds.new('w'); scene.world = world; world.color = (1, 1, 1)
parts = [robe, hood, hands, head, eyes, wing_r, wing_l]
floor_ao = make('ao_floor', [(-6, -6, 0), (6, -6, 0), (6, 6, 0), (-6, 6, 0)], [(0, 1, 2, 3)])
for o in parts:
    ca = o.data.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER'); o.data.color_attributes.active_color = ca
    o.data.color_attributes.render_color_index = o.data.color_attributes.active_color_index
scene.render.bake.target = 'VERTEX_COLORS'; scene.world.light_settings.distance = 0.6
# the arms move (shape keys), so the body is baked without them; then the arms against everything
for group, hide in [([o for o in parts if o is not hands], hands), ([hands], None)]:
    if hide: hide.hide_render = True
    bpy.ops.object.select_all(action='DESELECT')
    for o in group: o.select_set(True)
    bpy.context.view_layer.objects.active = group[0]
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    if hide: hide.hide_render = False
bpy.data.objects.remove(floor_ao)
for o in parts:
    col = o.data.color_attributes['Col']
    for d in col.data:
        a = d.color[0]; a = lerp(0.34, 1.0, a ** 0.9)   # keep crevices dark, never black
        d.color = (a, a, a, 1)
tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in parts + [halo]}

# ---------------------------------------------------------------- hierarchy + idle flap
root = bpy.data.objects.new('angel', None); scene.collection.objects.link(root)
for o in parts + [halo]: o.parent = root
scene.render.fps = 24; scene.frame_start = 0; scene.frame_end = 48
out_, up_, n_ = wing_basis()
act = bpy.data.actions.new('wing_flap')
for o, sgn in [(wing_r, 1), (wing_l, -1)]:
    o.rotation_mode = 'QUATERNION'; o.animation_data_create(); o.animation_data.action = act
    if o.animation_data.action_slot is None or (sgn < 0 and o.animation_data.action_slot == wing_r.animation_data.action_slot):
        slot = act.slots.new(id_type='OBJECT', name=o.name); o.animation_data.action_slot = slot
    for k in range(13):
        fr = k * 4; ph = TAU * fr / 48
        q = Quaternion(n_, 0.075 * math.sin(ph)) @ Quaternion(up_, -0.045 * math.sin(ph - 0.9))
        if sgn < 0: q = Quaternion((q.w, q.x, -q.y, -q.z))
        o.rotation_quaternion = q; o.keyframe_insert('rotation_quaternion', frame=fr)
    o.rotation_quaternion = (1, 0, 0, 0)
scene.frame_set(0)

# ---------------------------------------------------------------- export
bpy.ops.object.select_all(action='DESELECT')
root.select_set(True)
for o in root.children: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=GLB, export_format='GLB', use_selection=True, export_apply=False, export_yup=True,
    export_texcoords=False, export_normals=True, export_tangents=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
    export_draco_mesh_compression_enable=False, export_morph=True, export_morph_normal=True, export_animations=True,
    export_animation_mode='ACTIONS', export_merge_animation='ACTION', export_materials='EXPORT', export_extras=False)
print('ANGEL_GLB', GLB, os.path.getsize(GLB), 'bytes; tris', tris, 'total', sum(tris.values()))

# ---------------------------------------------------------------- preview: white (weeping) and red (staring), torch-lit
def variant(tag, body, wing, eye, weep, lower, loc, rot):
    group = bpy.data.objects.new('angel_' + tag, None); scene.collection.objects.link(group)
    for o in root.children:
        c = o.copy(); c.data = o.data.copy(); c.animation_data_clear(); scene.collection.objects.link(c); c.parent = group
        c.rotation_quaternion = (1, 0, 0, 0)
        m = {STONE: body, WING: wing, EYES: eye}.get(o.data.materials[0], o.data.materials[0]); c.data.materials[0] = m
        if c.data.shape_keys:
            c.data.shape_keys.key_blocks['weep'].value = weep; c.data.shape_keys.key_blocks['lower'].value = lower
    group.location = loc; group.rotation_euler = (0, 0, rot)
    return group
def preview_mat(name, color, rough, sheen=0., emission=None, strength=0.):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; p = nt.nodes.get('Principled BSDF')
    p.inputs['Roughness'].default_value = rough; p.inputs['Specular IOR Level'].default_value = 0.3
    ca = nt.nodes.new('ShaderNodeVertexColor'); ca.layer_name = 'Col'
    mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 1
    noise = nt.nodes.new('ShaderNodeTexNoise'); noise.inputs['Scale'].default_value = 38; noise.inputs['Detail'].default_value = 8
    ramp = nt.nodes.new('ShaderNodeMapRange'); ramp.inputs['From Min'].default_value = .3; ramp.inputs['From Max'].default_value = .7
    ramp.inputs['To Min'].default_value = .9; ramp.inputs['To Max'].default_value = 1.06
    mul = nt.nodes.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs['Factor'].default_value = 1
    mul.inputs[6].default_value = (*color, 1)
    nt.links.new(noise.outputs['Fac'], ramp.inputs['Value']); nt.links.new(ramp.outputs['Result'], mul.inputs[7])
    nt.links.new(mul.outputs[2], mix.inputs[6]); nt.links.new(ca.outputs['Color'], mix.inputs[7]); nt.links.new(mix.outputs[2], p.inputs['Base Color'])
    bump = nt.nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.12; bump.inputs['Distance'].default_value = 0.002
    nt.links.new(noise.outputs['Fac'], bump.inputs['Height']); nt.links.new(bump.outputs['Normal'], p.inputs['Normal'])
    if sheen: p.inputs['Coat Weight'].default_value = sheen; p.inputs['Coat Roughness'].default_value = 0.35
    if emission: p.inputs['Emission Color'].default_value = (*emission, 1); p.inputs['Emission Strength'].default_value = strength
    return m
white_body = preview_mat('pv_white', (0.50, 0.49, 0.46), 0.82)
white_wing = preview_mat('pv_white_wing', (0.47, 0.46, 0.43), 0.86)
red_body = preview_mat('pv_red', (0.24, 0.006, 0.01), 0.74)
red_wing = preview_mat('pv_red_wing', (0.15, 0.004, 0.007), 0.78)
white_eye = material('pv_white_eye', (0.02, 0.02, 0.02), 0.5, (1.0, 0.85, 0.55), 0.6)
red_eye = material('pv_red_eye', (0.1, 0.0, 0.0), 0.4, (1.0, 0.07, 0.03), 40.)
white_g = variant('white', white_body, white_wing, white_eye, 1, 0, (-1.62, 0, 0), math.radians(-17))
red_g = variant('red', red_body, red_wing, red_eye, 0, 1, (1.62, 0, 0), math.radians(15))
root.hide_render = True
for o in root.children: o.hide_render = True
# dungeon floor and back wall
def stone_surface(name, verts, scale, col):
    o = make(name, verts, [(0, 1, 2, 3)], smooth=False)
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; p = nt.nodes.get('Principled BSDF')
    vor = nt.nodes.new('ShaderNodeTexVoronoi'); vor.feature = 'DISTANCE_TO_EDGE'; vor.inputs['Scale'].default_value = scale
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 12
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['From Max'].default_value = 0.05
    bump = nt.nodes.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 0.35
    nt.links.new(vor.outputs['Distance'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], bump.inputs['Height'])
    cr = nt.nodes.new('ShaderNodeMix'); cr.data_type = 'RGBA'; cr.inputs[6].default_value = (col[0] * .35, col[1] * .35, col[2] * .35, 1); cr.inputs[7].default_value = (*col, 1)
    nt.links.new(mr.outputs['Result'], cr.inputs['Factor']); nt.links.new(cr.outputs[2], p.inputs['Base Color'])
    nt.links.new(bump.outputs['Normal'], p.inputs['Normal']); p.inputs['Roughness'].default_value = 0.78
    o.data.materials.append(m); return o
stone_surface('floor', [(-30, -20, 0), (30, -20, 0), (30, 10, 0), (-30, 10, 0)], 1.4, (0.035, 0.031, 0.028))
wall = stone_surface('wall', [(-30, 4.2, 0), (30, 4.2, 0), (30, 4.2, 12), (-30, 4.2, 12)], 1.0, (0.04, 0.036, 0.032))
if os.environ.get('ANGEL_SHOT') == 'back': wall.hide_render = True
def light(kind, loc, energy, color, size=0.1, target=Vector((0, 0, 1.3)), cone=60):
    bpy.ops.object.light_add(type=kind, location=loc); o = bpy.context.object; o.data.energy = energy; o.data.color = color
    if kind == 'AREA': o.data.size = size
    else: o.data.shadow_soft_size = size
    if kind == 'SPOT': o.data.spot_size = math.radians(cone); o.data.spot_blend = 0.7
    o.visible_camera = False
    o.rotation_euler = (target - o.location).to_track_quat('-Z', 'Y').to_euler(); return o
XW, XR = -1.62, 1.62
light('SPOT', (-4.0, -2.0, 3.1), 1900, (1.0, 0.72, 0.5), 0.12, Vector((-0.4, 0, 1.4)), 75)   # torch, front left
light('SPOT', (3.9, -1.5, 2.0), 650, (1.0, 0.62, 0.36), 0.10, Vector((1.3, 0, 1.4)), 70)     # second torch, right, low
light('SPOT', (XW - 0.6, 2.7, 2.45), 3200, (0.55, 0.68, 1.0), 0.3, Vector((XW, 0, 2.2)), 34)  # cold rim behind each statue
light('SPOT', (XR + 0.6, 2.7, 2.45), 2800, (0.55, 0.68, 1.0), 0.3, Vector((XR, 0, 2.2)), 34)
light('POINT', (XR - 0.12, -0.7, 1.98), 2.5, (1.0, 0.1, 0.05), 0.05)   # the red stare spilling onto its sleeves
world.color = (0.0015, 0.0018, 0.0025)
SHOT = os.environ.get('ANGEL_SHOT', '')
s = scene; s.cycles.use_denoising = True
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences; prefs.compute_device_type = 'METAL'; prefs.get_devices()
    for d in prefs.devices: d.use = True
    s.cycles.device = 'GPU'
except Exception as e:
    print('GPU unavailable, CPU render', e)
try:
    s.view_settings.view_transform = 'Khronos PBR Neutral'   # same curve as three.js NeutralToneMapping
except TypeError:
    s.view_settings.view_transform = 'AgX'
s.render.image_settings.file_format = 'PNG'
bpy.ops.object.camera_add(); cam = bpy.context.object; scene.camera = cam
def shoot(path, loc, tgt, lens, w, h, samples, only=None):
    for g in (white_g, red_g):
        for c in g.children: c.hide_render = only is not None and g is not only
    cam.location = loc; cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); cam.data.lens = lens
    s.render.resolution_x = w; s.render.resolution_y = h; s.render.resolution_percentage = 100; s.cycles.samples = samples
    s.render.filepath = path; bpy.ops.render.render(write_still=True)
def three_quarter(g, turn):
    front = Vector((math.sin(g.rotation_euler.z + turn), -math.cos(g.rotation_euler.z + turn), 0))
    return g.location + front * 5.2 + Vector((0, 0, 1.55)), g.location + Vector((0, 0, 1.27))
if SHOT:
    debug = {'white': ((-1.0, -3.4, 2.0), (-1.62, 0, 1.75), 50), 'red': ((1.0, -3.4, 2.0), (1.62, 0, 1.65), 50), 'back': ((0.0, 7.0, 2.4), (0, 0, 1.3), 40)}
    loc, tgt, lens = debug[SHOT]
    shoot(os.environ.get('ANGEL_OUT', '/tmp/angel_debug.png'), loc, tgt, lens, 960, 600, 48)
else:
    import numpy as np, tempfile
    tmp = tempfile.mkdtemp(prefix='angel_')
    N = int(os.environ.get('ANGEL_SAMPLES', 192)); k = int(os.environ.get('ANGEL_PCT', 100)) / 100
    W, H, PW = int(1600 * k), int(1000 * k), int(560 * k)
    shoot(os.path.join(tmp, 'main.png'), (0, -6.4, 1.25), (0, 0, 1.33), 35, W, H, N)
    l, t = three_quarter(white_g, math.radians(-48)); shoot(os.path.join(tmp, 'w34.png'), l, t, 40, PW, H, N, only=white_g)
    l, t = three_quarter(red_g, math.radians(48)); shoot(os.path.join(tmp, 'r34.png'), l, t, 40, PW, H, N, only=red_g)
    def px(name):
        img = bpy.data.images.load(os.path.join(tmp, name)); a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
        img.pixels.foreach_get(a); return a.reshape(img.size[1], img.size[0], 4)
    canvas = np.concatenate([px('main.png'), px('w34.png'), px('r34.png')], axis=1)
    canvas[:, W:W + 2, :3] = 0.0; canvas[:, W + PW:W + PW + 2, :3] = 0.0       # hairline gutters
    out = bpy.data.images.new('angel_preview', canvas.shape[1], canvas.shape[0])
    out.pixels.foreach_set(canvas.ravel()); out.filepath_raw = PNG; out.file_format = 'PNG'; out.save()
    print('ANGEL_PREVIEW', PNG, canvas.shape[1], 'x', canvas.shape[0])
