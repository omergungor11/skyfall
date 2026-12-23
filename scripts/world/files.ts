// Writes src/world/files.ts, the list of what is in public/world: pnpm exec tsx scripts/world/files.ts
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const dir = new URL("../../public/world/", import.meta.url);
const names = readdirSync(dir).filter((n) => /\.(bin|avif)$/.test(n)).sort();
export const list = () => `// Written by scripts/world/files.ts: bytes and hash of everything in public/world.
export const FILES = {
${names.map((n) => { const b = readFileSync(new URL(n, dir)); return `  ${JSON.stringify(n)}: [${b.length}, "${createHash("sha1").update(b).digest("hex").slice(0, 8)}"],`; }).join("\n")}
} as const;
`;
if (process.argv[1]?.endsWith("files.ts")) writeFileSync(new URL("../../src/world/files.ts", import.meta.url), list());
