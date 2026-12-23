// Bundles the program into out/: main.js, preload.cjs (the sandbox needs one CommonJS file) and the interface.
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";

const here = import.meta.dirname, out = join(here, "out");
rmSync(out, { recursive: true, force: true });
const bundle = (entry, file, format) => build({
  configFile: false, logLevel: "warn", root: here,
  ssr: { noExternal: true, external: ["electron", "koffi"] },
  build: { ssr: join(here, "src", entry), outDir: out, emptyOutDir: false, minify: false, target: "node24", rollupOptions: { output: { format, entryFileNames: file } } },
});
await Promise.all([bundle("main.ts", "main.js", "es"), bundle("preload.ts", "preload.cjs", "cjs")]);
cpSync(join(here, "assets", "icon.png"), join(out, "icon.png"));
cpSync(join(here, "extension"), join(out, "extension"), { recursive: true });
const ui = join(here, "../ui/dist");
cpSync(existsSync(ui) ? ui : join(here, "placeholder"), join(out, "ui"), { recursive: true });
