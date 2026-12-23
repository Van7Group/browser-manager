// Windows does not draw hidden windows. For pictures the window is shown far outside of the screen, without taking the focus.
import { app } from "electron";

app.on("browser-window-created", (_, win) => win.once("ready-to-show", () => {
  win.setSkipTaskbar(true);
  win.setPosition(-6000, 0);
  win.showInactive();
}));
await import("../out/main.js");
