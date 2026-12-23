"""How heights are packed: sixteenths of a metre, each told as its distance from what its eleven neighbours already
known would make it (weights fitted to every map, for the least spread), then gzip. src/world/terrain.ts undoes it."""
import gzip
import numpy as np

SEEN = [(-2, i) for i in range(-2, 3)] + [(-1, i) for i in range(-2, 3)] + [(0, -2)]  # row, column; the left neighbour is what they are counted from

def pack(q):
    q = q.astype(np.int64); h, w = q.shape
    at = lambda j, i: q[2+j:h+j, 2+i:w-2+i]
    left = at(0, -1); A = np.stack([(at(j, i) - left).ravel() for j, i in SEEN], 1); y = (at(0, 0) - left).ravel()
    k = np.ones(len(y)); F = A.astype(np.float64)
    for _ in range(6):  # towards the least sum of distances, not of squares
        W = F*k[:, None]; c = np.linalg.solve(W.T@F, W.T@y); k = 1/np.maximum(1, np.abs(y - F@c))
    taps = np.round(c*4096).astype(np.int64); assert np.abs(taps).sum() < 32768
    e = np.zeros((h, w), np.int64)
    e[:, 1:] = q[:, 1:] - q[:, :-1]; e[1:, 0] = q[1:, 0] - q[:-1, 0]; e[0, 0] = q[0, 0]  # along the edges: from the left one, or the one above
    e[2:, 2:w-2] = (y - ((A@taps + 2048) >> 12)).reshape(h-2, w-4)
    e = ((e + 32768) & 65535) - 32768; z = ((e << 1) ^ (e >> 63)).astype(np.uint16)
    return gzip.compress(taps.astype("<i2").tobytes() + (z >> 8).astype(np.uint8).tobytes() + (z & 255).astype(np.uint8).tobytes(), 9, mtime=0)

def unpack(b, h, w):
    raw = np.frombuffer(gzip.decompress(b), np.uint8); n = h*w
    taps = raw[:22].view("<i2").tolist(); z = (raw[22:22+n].astype(np.int64) << 8) | raw[22+n:]
    e = ((z >> 1) ^ -(z & 1)).reshape(h, w).tolist(); q = []
    for j in range(h):
        row = []; q.append(row)
        for i in range(w):
            left = row[i-1] if i else q[j-1][0] if j else 0; v = left + e[j][i]
            if j > 1 and 1 < i < w-2: v += (sum(k*((q[j+a] if a else row)[i+c] - left) for k, (a, c) in zip(taps, SEEN)) + 2048) >> 12
            row.append(v & 65535)
    return np.array(q, np.uint16)
