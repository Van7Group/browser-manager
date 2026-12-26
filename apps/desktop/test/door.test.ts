import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, test } from "vitest";
import { openDoor } from "../src/chrome/door.ts";

/** Stands in for Chrome: reads commands from 3, answers into 4 and ends when nobody holds the other end. */
const CHROME = `const fs = require("fs"); let text = "";
fs.createReadStream(null, { fd: 3 }).on("data", (d) => { text += d; let i; while ((i = text.indexOf("\\0")) >= 0) {
  const { id, params } = JSON.parse(text.slice(0, i)); text = text.slice(i + 1);
  if (params.path === "silent") continue;
  if (params.path === "leave") process.exit(3);
  const answer = Buffer.from(JSON.stringify(params.path === "bad" ? { id, error: { message: "no manifest" } } : { id, result: { id: "x".repeat(200_000) } }) + "\\0");
  fs.writeSync(4, '{"method":"news"}\\0'); let at = 0; while (at < answer.length) at += fs.writeSync(4, answer, at);
} }).on("end", () => process.exit(9));`;

function begin() {
  const door = openDoor();
  const child = spawn(process.execPath, ["-e", CHROME], { stdio: door.stdio });
  door.started();
  return { door, child, end: once(child, "exit") };
}

test("gives extensions through a private way, and Chrome lives on when the program lets go", async () => {
  const { door, child, end } = begin();
  await door.load(["one", "two"]);
  await new Promise((r) => setTimeout(r, 700));
  expect(child.exitCode).toBeNull();
  child.kill();
  await end;
});

test("tells when an extension is refused, when Chrome is silent and when it has ended", async () => {
  const bad = begin(), silent = begin(), gone = begin();
  await Promise.all([
    expect(bad.door.load(["one", "bad"])).rejects.toThrow("no manifest"),
    expect(silent.door.load(["silent"], 1000)).rejects.toThrow("did not answer"),
    expect(gone.door.load(["leave"])).rejects.toThrow("has ended"),
  ]);
  bad.child.kill();
  silent.child.kill();
  await Promise.all([bad.end, silent.end, gone.end]);
});
