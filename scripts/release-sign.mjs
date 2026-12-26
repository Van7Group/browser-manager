// Describes and signs an installer: node scripts/release-sign.mjs <installer.exe> <key file> [notes]
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [installer, keyFile, notes = ""] = process.argv.slice(2);
const desktop = join(import.meta.dirname, "../apps/desktop"), read = (name) => JSON.parse(readFileSync(join(desktop, name), "utf8"));
const key = createPrivateKey(readFileSync(keyFile)), data = readFileSync(installer);
if (createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64") !== read("update.json").publicKey) throw new Error("this is not the key that the program trusts");
const { version } = read("package.json"), sum = (bytes) => createHash("sha256").update(bytes).digest("hex");
const portable = join(dirname(installer), `BrowserManager-Portable-${version}.exe`);
if (!existsSync(portable)) throw new Error(`${basename(portable)} is not beside the installer`);
const text = Buffer.from(JSON.stringify({ v: 1, version, notes, file: basename(installer), size: data.length, sha256: sum(data) }));
const to = join(dirname(installer), "latest.json");
writeFileSync(to, text);
writeFileSync(`${to}.sig`, sign(null, text, key).toString("base64"));
// For people: the program itself trusts only the signed description.
const sums = [[basename(portable), sum(readFileSync(portable))], [basename(installer), sum(data)]];
writeFileSync(join(dirname(installer), "SHA256SUMS.txt"), sums.map(([name, value]) => `${value}  ${name}\n`).join(""));
console.log(`Publish together: ${basename(installer)}, ${basename(portable)}, latest.json, latest.json.sig, SHA256SUMS.txt`);
