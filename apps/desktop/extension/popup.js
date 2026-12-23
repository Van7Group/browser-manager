import { PORT, TOKEN } from "./config.js";

const ok = await fetch(`http://127.0.0.1:${PORT}/extension/hello`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } }).then((r) => r.ok, () => false);
document.querySelector("#state").textContent = ok ? "Connected to the program on this computer." : "The program is closed or agents are switched off.";
