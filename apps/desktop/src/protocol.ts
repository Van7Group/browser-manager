import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

export const ORIGIN = "app://ui";

const CSP = [
  "default-src 'self'", "img-src 'self' data:", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png",
};

/** Serves the interface from its folder and nothing outside it. */
export function serveUi(folder: string) {
  const root = resolve(folder);
  return async (address: string): Promise<Response> => {
    try {
      const url = new URL(address);
      const file = resolve(root, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
      const type = TYPES[extname(file)];
      if (url.host !== "ui" || !type || !file.startsWith(root + sep)) throw new Error("not ours");
      return new Response(new Uint8Array(await readFile(file)), {
        headers: { "content-type": type, "content-security-policy": CSP, "x-content-type-options": "nosniff" },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  };
}
