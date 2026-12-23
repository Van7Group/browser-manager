// Child process for the crash test: writes rows one by one and reports each finished one.
import { openStore } from "../src/store.ts";
const store = openStore(process.argv[2]!);
const add = store.db.prepare("INSERT INTO settings(key, value) VALUES (?, ?)");
for (let i = 1; ; i++) {
  add.run(`k${i}`, "x".repeat(2000));
  process.stdout.write(`${i}\n`);
}
