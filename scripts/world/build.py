# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "pillow", "tifffile", "imagecodecs"]
# ///
"""Turns open geodata into the files in public/world.

    uv run scripts/world/build.py <cache folder>

Heights: swissALTI3D (swisstopo), horizon: Copernicus GLO-30. Imagery: SWISSIMAGE (swisstopo).
Engine axes: x runs west (the way the pilot flies), z runs north, y is altitude minus BASE.
"""
import gzip, json, os, re, sys, urllib.request as web
from concurrent.futures import ThreadPoolExecutor as Pool
import numpy as np, tifffile
from PIL import Image
from scipy import ndimage as nd

CACHE = os.path.abspath(sys.argv[1]); OUT = os.path.join(os.path.dirname(__file__), "../../public/world")
EC, NC, BASE = 2636340, 1154520, 780         # engine origin in LV95
SIZE, FAR = 8192, 49152
HX, HZ, HW, HD = -2620, -400, 3520, 800      # flown strip: corner and size, metres
SUN_AZ, SUN_EL = 152, 50                     # when the photographs were taken, fitted to their shadows
Image.MAX_IMAGE_PIXELS = None
os.makedirs(CACHE, exist_ok=True)

def grab(url, path):
    if not os.path.exists(path):
        data = web.urlopen(url, timeout=120).read()
        open(path, "wb").write(data)
    return path

def to_ll(E, N):  # swisstopo's published approximation, good to a metre
    y, x = (E - 2600000) / 1e6, (N - 1200000) / 1e6
    return ((2.6779094 + 4.728982*y + .791484*y*x + .1306*y*x*x - .0436*y**3) * 100/36,
            (16.9023892 + 3.238272*x - .270978*y*y - .002528*x*x - .0447*y*y*x - .0140*x**3) * 100/36)

def dem(res, x0, x1, y0, y1):
    (a, b), (c, d) = to_ll(x0*1000, y0*1000), to_ll(x1*1000, y1*1000)
    url = f"https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo.swissalti3d/items?bbox={a:.5f},{b:.5f},{c:.5f},{d:.5f}&limit=100"
    best = {}
    while url:
        j = json.load(web.urlopen(url, timeout=60))
        for f in j["features"]:
            m = re.search(r"_(\d{4})_(\d{4})-(\d{4})$", f["id"])
            if not m: continue
            yr, X, Y = map(int, m.groups())
            for k, v in f["assets"].items():
                if x0 <= X < x1 and y0 <= Y < y1 and k.endswith(".tif") and f"_{res}_2056" in k and yr > best.get((X, Y), (0,))[0]: best[X, Y] = (yr, v["href"])
        url = next((l["href"] for l in j["links"] if l["rel"] == "next"), None)
    n = round(1000 / float(res)); H = np.zeros(((y1-y0)*n, (x1-x0)*n), np.float32)
    def one(i):
        (X, Y), (_, h) = i
        r, c = (y1-1-Y)*n, (X-x0)*n
        H[r:r+n, c:c+n] = tifffile.imread(grab(h, f"{CACHE}/dem{res}-{X}-{Y}.tif"))
    with Pool(8) as p: list(p.map(one, best.items()))
    return H, n / 1000, x0*1000, y1*1000

def photo(E0, N0, E1, N1, w, h, name):
    q = f"https://wms.geo.admin.ch/?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=ch.swisstopo.swissimage&STYLES=&CRS=EPSG:2056&BBOX={E0},{N0},{E1},{N1}&WIDTH={w}&HEIGHT={h}&FORMAT=image/jpeg"
    return np.asarray(Image.open(grab(q, f"{CACHE}/{name}-{E0:.0f}-{N0:.0f}-{w}.jpg")).convert("RGB"))[::-1, ::-1]  # west right, north down the rows

def grid(x0, z0, w, d, cell):
    x = x0 + (np.arange(round(w/cell)) + .5)*cell; z = z0 + (np.arange(round(d/cell)) + .5)*cell
    return np.meshgrid(EC - x, NC + z)

def sample(src, E, N, blur=0):
    H, k, E0, N1 = src
    if blur: H = nd.gaussian_filter(H, blur)
    return nd.map_coordinates(H, [(N1 - N)*k - .5, (E - E0)*k - .5], order=1, mode="nearest").astype(np.float32)

def write(name, H):
    q = np.clip(np.round((H - BASE + 200)*16), 0, 65535).astype(np.uint16)
    d = q.copy(); d[:, 1:] -= q[:, :-1]; d[1:, 0] -= q[:-1, 0]       # wraps, undone the same way
    z = ((d.astype(np.int16) << 1) ^ (d.astype(np.int16) >> 15)).astype(np.uint16)
    b = gzip.compress((z >> 8).astype(np.uint8).tobytes() + (z & 255).astype(np.uint8).tobytes(), 9, mtime=0)
    open(f"{OUT}/{name}.bin", "wb").write(b); print(name, H.shape, len(b)//1024, "KB", H.min(), H.max())

def shade(H, cell, wide, wcell, off):
    """Sunlight the camera saw, 0..1, from the known surface."""
    a, e = np.radians(SUN_AZ), np.radians(SUN_EL); sx, sz, sy = -np.sin(a)*np.cos(e), np.cos(a)*np.cos(e), np.sin(e)
    gz, gx = np.gradient(nd.gaussian_filter(H, 1.0/cell if cell < 1 else .7), cell); k = 1/np.sqrt(1 + gx*gx + gz*gz)
    lit = np.clip((-gx*sx - gz*sz + sy)*k, 0, 1); vis = np.ones(H.shape, np.float32)
    r, c = np.mgrid[0:H.shape[0], 0:H.shape[1]].astype(np.float32); s = np.hypot(sx, sz)
    for t in np.geomspace(5, 3200, 46):
        g = nd.map_coordinates(wide, [((r+.5)*cell + off[1] + sz/s*t)/wcell - .5, ((c+.5)*cell + off[0] + sx/s*t)/wcell - .5], order=1, mode="nearest")
        vis = np.minimum(vis, np.clip(.5 + (H + t*sy/s - g)/(t*.03 + 3), 0, 1))
    return lit*vis

def albedo(rgb, sun, strength=1.0):
    lin = (rgb/255.0)**2.2; f = .20 + .80*nd.gaussian_filter(sun, 1)/np.sin(np.radians(SUN_EL))
    f = np.clip(f, .22, 1.35)[..., None]**(.85*strength); sh = np.clip(1.2 - f, 0, 1)
    out = lin/f*np.concatenate([1 + .16*sh, 1 + .02*sh, 1 - .22*sh], -1)
    return (np.clip(out, 0, 1)**(1/2.2)*255).astype(np.uint8)

wide = dem("2", 2631, 2641, 1150, 1160); fine = dem("0.5", 2635, 2639, 1154, 1156)
cop = []
for l in (7, 8):
    n = f"Copernicus_DSM_COG_10_N46_00_E{l:03d}_00_DEM"
    cop.append(tifffile.imread(grab(f"https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif", f"{CACHE}/cop{l:03d}.tif")))
cop = np.hstack(cop)
E, N = grid(-SIZE/2, -SIZE/2, SIZE, SIZE, 4); H = sample(wide, E, N, .8); write("base", H)
E, N = grid(HX, HZ, HW, HD, 1); hi = sample(fine, E, N, .7); write("strip", hi)
E, N = grid(-FAR/2, -FAR/2, FAR, FAR, 32); lon, lat = to_ll(E, N)
write("far", nd.map_coordinates(nd.gaussian_filter(cop, .6), [(47-lat)*3600, (lon-7)*3600], order=1, mode="nearest").astype(np.float32))

E, N = grid(-SIZE/2, -SIZE/2, SIZE, SIZE, 2); H2 = sample(wide, E, N)
img = photo(EC-SIZE/2, NC-SIZE/2, EC+SIZE/2, NC+SIZE/2, 4096, 4096, "photo-base")
Image.fromarray(albedo(img, shade(H2, 2, H, 4, (0, 0)))).save(f"{OUT}/base.jpg", quality=84, optimize=True, subsampling=0)
E, N = grid(HX, HZ, HW, HD, .5); h5 = sample(fine, E, N)
img = photo(EC-HX-HW, NC+HZ, EC-HX, NC+HZ+HD, HW*2, HD*2, "photo-strip")
Image.fromarray(albedo(img, shade(h5, .5, H, 4, (HX+SIZE/2, HZ+SIZE/2)))).save(f"{OUT}/strip.jpg", quality=86, optimize=True, subsampling=0)
img = photo(EC-FAR/2, NC-FAR/2, EC+FAR/2, NC+FAR/2, 2048, 2048, "photo-far")
Image.fromarray(img).save(f"{OUT}/far.jpg", quality=82, optimize=True)
