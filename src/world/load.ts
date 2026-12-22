import { assemble, SIZE, STRIP } from "./terrain";
import type { Terrain } from "./terrain";

export interface World {
  terrain: Terrain;
  photo: { base: ImageBitmap; strip: ImageBitmap; far: ImageBitmap };
  scans: ImageBitmap[];
  /** scanned rock for the walls: packed shapes and their detail maps */
  crags: { mesh: Uint8Array; pics: ImageBitmap[] };
  /** linear colour of the ground photograph */
  colour: (x: number, z: number) => [number, number, number];
}

const HEIGHTS = ["base.bin", "strip.bin", "far.bin", "crags.bin"];
const PICTURES = ["base.jpg", "strip.jpg", "far.jpg", "scan0.jpg", "scan1.jpg", "scan2.jpg", "scan3.jpg", "scan4.jpg", "crag0.jpg", "crag1.jpg", "crag2.jpg", "crag3.jpg"];

/** `ground` hears of the heights as soon as they are in, long before the pictures are. */
export const loadWorld = async (progress: (p: number) => void, ground: (t: Terrain, crags: Uint8Array) => void): Promise<World> => {
  let done = 0;
  const get = async (name: string) => {
    const r = await fetch(`${import.meta.env.BASE_URL}world/${name}`);
    if (!r.ok) throw new Error(`Could not load ${name} (${r.status}).`);
    const b = await r.blob();
    progress(++done / (HEIGHTS.length + PICTURES.length));
    return b;
  };
  const bin = async (name: string) => {
    const b = await get(name);
    // some servers already undo gzip on the way
    const head = new Uint8Array(await b.slice(0, 2).arrayBuffer());
    const s = head[0] === 0x1f && head[1] === 0x8b ? b.stream().pipeThrough(new DecompressionStream("gzip")) : b.stream();
    return new Uint8Array(await new Response(s).arrayBuffer());
  };
  const pic = async (name: string) => createImageBitmap(await get(name), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const heights = Promise.all(HEIGHTS.map(bin)).then((h) => {
    const terrain = assemble(h[0]!, h[1]!, h[2]!);
    ground(terrain, h[3]!);
    return { terrain, rocks: h[3]! };
  });
  const [{ terrain, rocks }, p] = await Promise.all([heights, Promise.all(PICTURES.map(pic))]);
  const read = (b: ImageBitmap) => {
    const c = new OffscreenCanvas(b.width, b.height).getContext("2d", { willReadFrequently: true })!;
    c.drawImage(b, 0, 0);
    return c.getImageData(0, 0, b.width, b.height);
  };
  const [base, strip] = [read(p[0]!), read(p[1]!)];
  const at = (d: ImageData, u: number, v: number): [number, number, number] => {
    const k = (Math.min(d.height - 1, Math.max(0, Math.floor(v * d.height))) * d.width + Math.min(d.width - 1, Math.max(0, Math.floor(u * d.width)))) * 4;
    return [(d.data[k]! / 255) ** 2.2, (d.data[k + 1]! / 255) ** 2.2, (d.data[k + 2]! / 255) ** 2.2];
  };
  return {
    terrain,
    photo: { base: p[0]!, strip: p[1]!, far: p[2]! },
    scans: p.slice(3, 8),
    crags: { mesh: rocks, pics: p.slice(8) },
    colour: (x, z) => {
      const u = (x - STRIP.x) / STRIP.w;
      const v = (z - STRIP.z) / STRIP.d;
      return u > 0.01 && u < 0.99 && v > 0.03 && v < 0.97 ? at(strip, u, v) : at(base, x / SIZE + 0.5, z / SIZE + 0.5);
    },
  };
};
