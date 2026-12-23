// Describes and signs an installer: node scripts/release-sign.mjs <installer.exe> <key file> [notes]
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [installer, keyFile, notes = ""] = process.argv.slice(2);
const desktop = join(import.meta.dirname, "../apps/desktop"), read = (name) => JSON.parse(readFileSync(join(desktop, name), "utf8"));
const key = createPrivateKey(readFileSync(keyFile)), data = readFileSync(installer);
if (createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64") !== read("update.json").publicKey) throw new Error("this is not the key that the program trusts");
const text = Buffer.from(JSON.stringify({ v: 1, version: read("package.json").version, notes, file: basename(installer), size: data.length, sha256: createHash("sha256").update(data).digest("hex") }));
const to = join(dirname(installer), "latest.json");
writeFileSync(to, text);
writeFileSync(`${to}.sig`, sign(null, text, key).toString("base64"));
console.log(`Publish together: ${basename(installer)}, latest.json, latest.json.sig`);
