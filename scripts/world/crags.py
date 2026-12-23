# /// script
# dependencies = ["numpy", "scipy", "pillow>=11.3", "fast-simplification"]
# ///
"""Turns CC0 rock scans from Poly Haven into the crags that stand out of the walls.

    uv run scripts/world/crags.py <cache folder>

Writes public/world/crags.bin (three levels of detail per shape) and crag0..3.avif
(rg = normal in the shape's frame, b = brightness and hollows around one half).
"""
import gzip, json, os, struct, sys, urllib.request as web
import numpy as np
from PIL import Image
from scipy import ndimage as nd
import fast_simplification
from pictures import save

C = os.path.abspath(sys.argv[1]); OUT = os.path.join(os.path.dirname(__file__), "../../public/world")
UA = {"User-Agent": "skyfall-build"}
TEX = 768
TRIS = (5000, 1200, 240)
RIM = 0.13  # how far the ragged edge is bent back, in widths
Q = 16000  # position units per width
# (model, part of its length): the long cliff makes two shapes
SHAPES = [("rock_face_01", 0, 1), ("rock_face_02", 0, 1), ("namaqualand_cliff_02", 0, .52), ("namaqualand_cliff_02", .48, 1)]


def get(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = web.urlopen(web.Request(url, headers=UA), timeout=120).read()
        open(path, "wb").write(data)
    return path


def load(name):
    d = f"{C}/{name}"
    g = json.load(open(get(f"https://api.polyhaven.com/files/{name}", f"{C}/{name}.json")))["gltf"]["1k"]["gltf"]
    j = json.load(open(get(g["url"], f"{d}/{name}.gltf")))
    for k, v in g["include"].items():
        if "_arm_" not in k:
            assert not k.startswith("/") and ".." not in k
            get(v["url"], f"{d}/{k}")
    buf = open(f"{d}/{name}.bin", "rb").read()

    def acc(i):
        a = j["accessors"][i]; v = j["bufferViews"][a["bufferView"]]
        t = {5126: "<f4", 5125: "<u4", 5123: "<u2"}[a["componentType"]]
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        assert v.get("byteStride", 0) in (0, n * np.dtype(t).itemsize)
        return np.frombuffer(buf, t, a["count"] * n, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, n)

    p = j["meshes"][0]["primitives"][0]
    at = p["attributes"]
    mat = j["materials"][p["material"]]
    pic = lambda ref: np.asarray(Image.open(f"{d}/{j['images'][j['textures'][ref['index']]['source']]['uri']}").convert("RGB"), np.float32) / 255
    return (acc(at["POSITION"]).astype(np.float64), acc(at["NORMAL"]).astype(np.float64), acc(at["TEXCOORD_0"]).astype(np.float64),
            acc(p["indices"]).astype(np.int64).reshape(-1, 3), pic(mat["pbrMetallicRoughness"]["baseColorTexture"]), pic(mat["normalTexture"]))


unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def facing(P, F):
    """Rotation that turns the scan's mean face to +z and keeps its up as y."""
    n = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]).sum(0)
    z = unit(n); x = unit(np.cross([0, 1, 0], z)); y = np.cross(z, x)
    return np.stack([x, y, z])


def cut(name, a, b):
    P, N, UV, F, diff, nor = load(name)
    R = facing(P, F); P = P @ R.T; N = N @ R.T
    lo, hi = np.percentile(P[:, 0], [1, 99]); x0, x1 = lo + (hi - lo) * a, lo + (hi - lo) * b
    ylo, yhi = np.percentile(P[:, 1], [3, 97])
    mid = np.array([(x0 + x1) / 2, (ylo + yhi) / 2, 0])
    half = np.array([(x1 - x0) / 2, (yhi - ylo) / 2])
    scale = 1 / (2 * half.max())
    P = (P - mid) * scale; half = half * scale
    c = P[F].mean(1)
    r = ((np.abs(c[:, :2] / half) ** 4).sum(1)) ** .25
    F = F[r < 1.0]
    used = np.unique(F); back = np.full(len(P), -1); back[used] = np.arange(len(used))
    P, N, UV, F = P[used], N[used], UV[used], back[F]
    r = ((np.abs(P[:, :2] / half) ** 4).sum(1)) ** .25
    inner = r < .7
    # the wall will run through here: most of the front stands out of it, hollows merge into it
    P[:, 2] -= np.percentile(P[inner, 2], 30)
    P[:, 2] = np.clip(P[:, 2], -.3, None)
    w = np.clip((r - .62) / .38, 0, 1); w = w * w * (3 - 2 * w)
    P[:, 2] = P[:, 2] * (1 - .6 * w) - RIM * w
    return P, N, UV, F, diff, nor, half


def sample(img, u, v):
    h, w = img.shape[:2]
    return img[(np.mod(v, 1) * h).astype(int) % h, (np.mod(u, 1) * w).astype(int) % w]


def bake(P, N, UV, F, diff, nor, half):
    """Front view of the whole scan: normal (with its normal map), height and brightness per texel."""
    X = (P[:, 0] / half[0] * .5 + .5) * TEX; Y = (P[:, 1] / half[1] * .5 + .5) * TEX
    A, B, Cc = F[:, 0], F[:, 1], F[:, 2]
    area = np.abs((X[B] - X[A]) * (Y[Cc] - Y[A]) - (X[Cc] - X[A]) * (Y[B] - Y[A])) / 2
    n = np.clip((area * 6).astype(int) + 4, 4, 4000)
    t = np.repeat(np.arange(len(F)), n)
    rng = np.random.default_rng(1)
    r1 = np.sqrt(rng.random(len(t))); r2 = rng.random(len(t))
    w = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], 1)
    at = lambda V: (V[F[t]] * w[..., None]).sum(1)
    pos = at(P); px = ((pos[:, 0] / half[0] * .5 + .5) * TEX).astype(int); py = ((pos[:, 1] / half[1] * .5 + .5) * TEX).astype(int)
    keep = (px >= 0) & (px < TEX) & (py >= 0) & (py < TEX)
    order = np.argsort(pos[:, 2], kind="stable"); order = order[keep[order]]
    cell = py[order] * TEX + px[order]
    # the last write wins: the sample nearest the viewer
    best = np.full(TEX * TEX, -1); best[cell] = order
    have = best >= 0
    s = best[have]; tri = F[t[s]]; bw = w[s]
    uv = (UV[tri] * bw[..., None]).sum(1); vn = unit((N[tri] * bw[..., None]).sum(1))
    e1 = P[tri[:, 1]] - P[tri[:, 0]]; e2 = P[tri[:, 2]] - P[tri[:, 0]]
    d1 = UV[tri[:, 1]] - UV[tri[:, 0]]; d2 = UV[tri[:, 2]] - UV[tri[:, 0]]
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]; det = np.where(np.abs(det) < 1e-12, 1e-12, det)
    T = unit((e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det[:, None])
    Bt = -unit((e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det[:, None])  # glTF's v runs down
    T = unit(T - vn * (vn * T).sum(1, keepdims=True)); Bt = unit(Bt - vn * (vn * Bt).sum(1, keepdims=True))
    m = sample(nor, uv[:, 0], uv[:, 1]) * 2 - 1
    full = unit(T * m[:, 0:1] + Bt * m[:, 1:2] + vn * m[:, 2:3])
    lum = (sample(diff, uv[:, 0], uv[:, 1]) ** 2.2) @ np.array([.2126, .7152, .0722])

    def grid(v):
        g = np.zeros(TEX * TEX); g[have] = v; g = g.reshape(TEX, TEX)
        i = nd.distance_transform_edt(~have.reshape(TEX, TEX), return_distances=False, return_indices=True)
        return g[i[0], i[1]]

    nx, ny, z, l = grid(full[:, 0]), grid(full[:, 1]), grid(pos[s, 2]), grid(lum)
    grain = l / np.maximum(nd.gaussian_filter(l, 40), .005)  # no moss patches or sun blotches
    hollow = np.clip(1 + 18 * (z - nd.gaussian_filter(z, 9)) + 3 * np.minimum(0, z - nd.gaussian_filter(z, 40)), .35, 1.15)
    bright = np.clip((.5 + .5 * grain) * hollow * .5, 0, 1)
    out = np.dstack([nx * .5 + .5, ny * .5 + .5, bright])
    return Image.fromarray((out * 255 + .5).astype(np.uint8))


blob = struct.pack("<I", len(SHAPES))
for i, (name, a, b) in enumerate(SHAPES):
    P, N, UV, F, diff, nor, half = cut(name, a, b)
    save(bake(P, N, UV, F, diff, nor, half), f"{OUT}/crag{i}.avif", 75)
    # weld the seams of the texture atlas, so the decimator sees one surface
    key, first, same = np.unique(np.round(P * 1e5).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    P2 = P[first].astype(np.float32); F2 = same.reshape(-1)[F].astype(np.int32)
    F2 = F2[(F2[:, 0] != F2[:, 1]) & (F2[:, 1] != F2[:, 2]) & (F2[:, 0] != F2[:, 2])]
    lods = []
    for want in TRIS:
        V, T = P2, F2
        for _ in range(4):
            if len(T) > want * 1.05:
                V, T = fast_simplification.simplify(V, T, target_reduction=1 - want / len(T), agg=5)
        used = np.unique(T); back = np.full(len(V), -1); back[used] = np.arange(len(used))
        lods.append((V[used], back[T]))
    lo, hi = lods[0][0].min(0), lods[0][0].max(0)
    blob += struct.pack("<8f", half[0], half[1], lo[0], lo[1], lo[2], hi[0], hi[1], hi[2])
    for V, T in lods:
        assert len(V) < 65536
        blob += struct.pack("<II", len(V), len(T))
        blob += np.round(V * Q).astype("<i2").tobytes()
        if len(V) % 2: blob += b"\0\0"
        blob += T.astype("<u2").tobytes()
        if len(T) % 2: blob += b"\0\0"
    print(name, "half", half.round(2), "depth", lo[2].round(2), hi[2].round(2), "tris", [len(t) for _, t in lods])

with open(f"{OUT}/crags.bin", "wb") as f:
    f.write(gzip.compress(blob, 9, mtime=0))
print("added", sum(os.path.getsize(f"{OUT}/{n}") for n in ["crags.bin"] + [f"crag{i}.avif" for i in range(len(SHAPES))]) // 1024, "KB")
