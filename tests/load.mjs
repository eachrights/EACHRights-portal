// Loads a source file from src/ for a test. The app's files import each other without ".js" (a Vite habit), which plain
// Node cannot resolve, so esbuild (already installed with Vite) bundles the file first.
import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export async function loadSrc(path) {
  const { outputFiles } = buildSync({ entryPoints: [join(root, "src", path)], bundle: true, format: "esm", write: false, platform: "node", logLevel: "silent" });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
}
