# /// script
# dependencies = ["numpy", "scipy", "pillow>=11.3"]
# ///
"""Packs CC0 scans from Poly Haven into detail maps: rg = normal, b = brightness around one half.

    uv run scripts/world/scans.py <cache folder>
"""
import json, os, sys, urllib.request as web
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from pictures import save
C = os.path.abspath(sys.argv[1]); OUT = os.path.join(os.path.dirname(__file__), "../../public/world")
UA = {"User-Agent": "Mozilla/5.0"}
def get(url, path):
    if not os.path.exists(path): open(path, "wb").write(web.urlopen(web.Request(url, headers=UA), timeout=60).read())
    return path
for i, a in enumerate(["marble_cliff_03", "rock_face_03", "gray_rocks", "aerial_grass_rock", "snow_02"]):
    j = json.load(open(get(f"https://api.polyhaven.com/files/{a}", f"{C}/{a}.json")))
    im = [np.asarray(Image.open(get(j[k]["1k"]["jpg"]["url"], f"{C}/{a}-{k}.jpg")).convert("RGB"), np.float32)/255 for k in ("Diffuse", "nor_gl")]
    l = im[0]**2.2 @ np.array([.2126, .7152, .0722]); l = l/np.maximum(nd.gaussian_filter(l, 90, mode="wrap"), .01)  # no large blotches: they show the tile
    out = np.dstack([im[1][..., 0], im[1][..., 1], np.clip(l*.5, 0, 1)])
    save(Image.fromarray((out*255).astype(np.uint8)), f"{OUT}/scan{i}.avif", 75)
