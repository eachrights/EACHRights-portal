import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// Gives the offline cache in public/sw.js a new name for every release. Without this the name never changes, so the
// service worker never clears the previous release's saved files. Vercel supplies the commit; elsewhere the build time is used.
function swBuildId() {
  let outDir;
  const id = (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 8) || Date.now().toString(36);
  return {
    name: "sw-build-id",
    apply: "build",
    configResolved(config) { outDir = join(config.root, config.build.outDir); },
    closeBundle() {
      const file = join(outDir, "sw.js");
      if (!existsSync(file)) return;
      const src = readFileSync(file, "utf8");
      if (!src.includes("__BUILD_ID__")) { console.warn("sw.js has no __BUILD_ID__ placeholder: the offline cache name will not change between releases."); return; }
      writeFileSync(file, src.replaceAll("__BUILD_ID__", id));
    },
  };
}

// Fixed port: the Supabase Site URL and allowed origins point at http://localhost:5173.
// If 5173 is busy, Vite stops with an error instead of quietly moving to 5174 (which Supabase then rejects).
export default defineConfig({ plugins: [react(), swBuildId()], server: { port: 5173, strictPort: true } });
