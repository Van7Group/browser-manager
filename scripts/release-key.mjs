// Makes the key that signs releases. Once in the life of the project: node scripts/release-key.mjs <file outside the project>
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const file = resolve(process.argv[2] ?? "");
const inside = relative(join(import.meta.dirname, ".."), file);
if (!process.argv[2] || (!inside.startsWith("..") && !isAbsolute(inside))) throw new Error("give a file outside the project: this key must never be published");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 });
console.log(`Keep ${file} in two safe places. Without it nobody can update the program.\nPut this into apps/desktop/update.json as publicKey:\n${publicKey.export({ type: "spki", format: "der" }).toString("base64")}`);
