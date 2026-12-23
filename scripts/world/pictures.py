# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=11.3"]
# ///
"""How every picture in public/world is written: as AVIF with colour at full resolution, because in the scans the colours are slopes."""

def save(image, path, quality):
    image.save(path, quality=quality, subsampling="4:4:4", speed=4)
