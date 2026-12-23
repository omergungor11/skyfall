// Heights on the graphics card, sixteen bits each, read back as exactly the number the simulation has.
// The measured ground comes in sixteenths of a metre above -200 and never reaches 3400 m. The codes above that are free, and carry the few
// samples round the jump that were smoothed by hand and lie between the steps.
const TOP = 57600;
const LOW = 2420.5; // lowest smoothed sample, rounded down
const FINE = 55; // steps in a metre there: under a centimetre off

export const packHeights = (h: Float32Array): Uint16Array => {
  const out = new Uint16Array(h.length);
  for (let i = 0; i < h.length; i++) {
    const v = h[i]!, q = (v + 200) * 16;
    out[i] = q === Math.trunc(q) ? q : TOP + Math.round((v - LOW) * FINE);
  }
  return out;
};
export const unpackHeight = (q: number) => (q < TOP ? q / 16 - 200 : LOW + (q - TOP) / FINE);

export const RAWH = `float rawH(highp usampler2D t, ivec2 i){ uint q = texelFetch(t,i,0).r; return q < ${TOP}u ? float(q)/16.-200. : ${LOW}+float(q-${TOP}u)/${FINE}.; }`;
