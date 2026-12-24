import { defineConfig } from "vite";

// The names of everything the build puts out, workers included: what "Save for offline" has to fetch (src/ui/offline.ts).
export default defineConfig({
  plugins: [
    {
      name: "offline-list",
      apply: "build",
      enforce: "post",
      generateBundle(_, bundle) {
        this.emitFile({ type: "asset", fileName: "offline.json", source: JSON.stringify(Object.keys(bundle).filter((f) => f.startsWith("assets/")).sort()) });
      },
    },
  ],
});
