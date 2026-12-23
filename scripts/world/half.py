# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "pillow>=11.3"]
# ///
"""Writes public/world/base-half.avif, the 8 km photograph for the level "low", which leaves out its finest pixels anyway.

    uv run scripts/world/half.py [base picture] && pnpm exec tsx scripts/world/files.ts

Four pixels become one by their light, as the graphics card does it.
"""
import os, sys
import numpy as np
from PIL import Image
from pictures import save

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/world")
c = np.asarray(Image.open(sys.argv[1] if len(sys.argv) > 1 else f"{OUT}/base.avif").convert("RGB"), np.float32)/255
c = np.where(c <= .04045, c/12.92, ((c+.055)/1.055)**2.4)
c = (c[::2, ::2]+c[1::2, ::2]+c[::2, 1::2]+c[1::2, 1::2])/4
c = np.where(c <= .0031308, c*12.92, 1.055*c**(1/2.4)-.055)
save(Image.fromarray((c*255+.5).astype(np.uint8)), f"{OUT}/base-half.avif", 65)
