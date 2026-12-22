# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pillow"]
# ///
"""Finds the streams in public/world and writes src/world/river.ts.

    uv run scripts/world/river.py [overlay.png]

Where water runs comes from the heights (every cell drains to its lowest neighbour); where it
lies and how wide it is comes from the pale, colourless bed seen in the photograph.
"""
import gzip, heapq, os, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..")
SIZE, N, SEA = 8192, 2048, 780
CELL = SIZE / N

def heights():
    raw = np.frombuffer(gzip.decompress(open(f"{ROOT}/public/world/base.bin", "rb").read()), np.uint8).astype(np.int64)
    z = (raw[:N*N] << 8) | raw[N*N:]
    d = ((z >> 1) ^ -(z & 1)).reshape(N, N)
    d[:, 0] = np.cumsum(d[:, 0])
    return (np.cumsum(d, 1) & 0xffff) / 16 - 200

H = heights()

# priority flood: fill every pit, so that each cell has a way out of the map
flat = H.ravel().tolist()
parent = [-1] * (N*N); seen = bytearray(N*N); order = []; queue = []
for i in range(N):
    for k in (i, N*(N-1)+i, N*i, N*i+N-1):
        if not seen[k]: seen[k] = 1; queue.append((flat[k], k))
heapq.heapify(queue)
STEP = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)]
while queue:
    h, k = heapq.heappop(queue); order.append(k); y, x = divmod(k, N)
    for dx, dy in STEP:
        u, v = x+dx, y+dy
        if 0 <= u < N and 0 <= v < N and not seen[v*N+u]:
            seen[v*N+u] = 1; parent[v*N+u] = k
            heapq.heappush(queue, (max(h, flat[v*N+u]), v*N+u))
area = [CELL*CELL] * (N*N)
for k in reversed(order):
    if parent[k] >= 0: area[parent[k]] += area[k]
area = np.array(area)

wet = (area > 5e5) & (H.ravel() < 1420 - SEA)
fed = np.zeros(N*N, np.int32)
for k in np.flatnonzero(wet):
    if parent[k] >= 0: fed[parent[k]] += int(wet[k])
done = set(); lines = []
for head in sorted(np.flatnonzero(wet & (fed == 0)).tolist(), key=lambda k: area[k]):
    line = []; k = head
    while k >= 0 and wet[k]:
        line.append(k)
        if k in done: break
        done.add(k); k = parent[k]
    lines.append(line)
lines.sort(key=len, reverse=True)

img = np.asarray(Image.open(f"{ROOT}/public/world/base.jpg").convert("RGB"), np.float32) / 255
r, g, b = img[..., 0], img[..., 1], img[..., 2]
lum = .3*r + .55*g + .15*b
# bed: pale and without the green of the meadows
bed = np.clip((lum - .36) / .16, 0, 1) * np.clip(1 - (g - np.maximum(r, b)) / .045, 0, 1)
bed = nd.gaussian_filter(bed, .7)
PX = SIZE / img.shape[0]

def at(a, x, z, order=1):
    return nd.map_coordinates(a, [(np.asarray(z)/SIZE + .5)*a.shape[0] - .5, (np.asarray(x)/SIZE + .5)*a.shape[1] - .5], order=order, mode="nearest")

out = []
OFF = np.arange(-28, 28.1, 1.0)
for line in lines:
    y, x = np.divmod(np.array(line), N)
    P = np.stack([(x + .5)*CELL - SIZE/2, (y + .5)*CELL - SIZE/2], 1)
    if len(P) < 30: continue
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]
    q = np.arange(0, s[-1], 5.0)
    P = np.stack([np.interp(q, s, P[:, 0]), np.interp(q, s, P[:, 1])], 1)
    P = nd.gaussian_filter1d(P, 2.5, axis=0, mode="nearest")
    T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-9
    S = np.stack([-T[:, 1], T[:, 0]], 1)
    C = P[:, None, :] + S[:, None, :]*OFF[None, :, None]
    B = at(bed, C[..., 0], C[..., 1])
    hgt = at(H, C[..., 0], C[..., 1])
    low = hgt - hgt.min(1, keepdims=True)
    score = nd.uniform_filter1d(B, 7, axis=1) * np.exp(-low/4) - .004*np.abs(OFF)
    # the best crossing per point, with neighbours holding each other (Viterbi)
    n, m = score.shape
    cost = score[0].copy(); back = np.zeros((n, m), np.int16)
    jump = -.03*(OFF[:, None] - OFF[None, :])**2/4
    jump[np.abs(OFF[:, None] - OFF[None, :]) > 7] = -1e9
    for i in range(1, n):
        t = cost[None, :] + jump
        back[i] = t.argmax(1); cost = t.max(1) + score[i]
    j = np.zeros(n, int); j[-1] = cost.argmax()
    for i in range(n - 1, 0, -1): j[i-1] = back[i, j[i]]
    off = OFF[j].astype(float); width = np.zeros(n); seen_bed = np.zeros(n)
    for i in range(n):
        row = B[i] > .3; a = c = j[i]
        if row[j[i]]:
            while a > 0 and row[a-1] and j[i]-a < 16: a -= 1
            while c < m-1 and row[c+1] and c-j[i] < 16: c += 1
            off[i] = (OFF[a] + OFF[c]) / 2; width[i] = OFF[c] - OFF[a] + 1; seen_bed[i] = 1
    off = nd.gaussian_filter1d(nd.median_filter(off, 5), 1.0)
    Q = P + S*off[:, None]
    Q = nd.gaussian_filter1d(Q, 1.0, axis=0, mode="nearest")
    A = area[np.array(line)]
    A = np.interp(q, s, A)
    natural = np.clip(1.6 + 2.2*np.sqrt(A/1e6), 2, 9)  # where trees or shade hide the bed
    width = nd.median_filter(np.where(seen_bed > 0, width, natural), 9)
    width = nd.gaussian_filter1d(np.clip(width, natural*.8, 26), 2.0)
    out.append(np.c_[Q, width/2])

with open(f"{ROOT}/src/world/river.ts", "w") as f:
    f.write("// Made by scripts/world/river.py from the heights and the photograph. Do not edit.\n")
    f.write("/** Streams, head to mouth: x, z, half width of the bed, every five metres. */\n")
    f.write("export const STREAMS: readonly (readonly number[])[] = [\n")
    for c in out:
        f.write("  [" + ",".join(f"{v:.1f}".removesuffix(".0") for v in c.ravel()) + "],\n")
    f.write("];\n")
print(len(out), "streams,", sum(map(len, out)), "points")

if len(sys.argv) > 1:
    im = Image.open(f"{ROOT}/public/world/base.jpg").convert("RGB"); d = ImageDraw.Draw(im)
    for c in out:
        for side in (-1, 1):
            T = np.gradient(c[:, :2], axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-9
            E = c[:, :2] + np.stack([-T[:, 1], T[:, 0]], 1)*c[:, 2:]*side
            d.line([tuple((p/SIZE + .5)*im.width) for p in E], fill=(255, 0, 0) if side > 0 else (255, 220, 0), width=1)
    im.save(sys.argv[1])
