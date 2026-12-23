import { createRoot } from "react-dom/client";
import { App } from "./app/App.tsx";
import { Boundary } from "./app/Boundary.tsx";
import type { Bridge } from "./app/state.tsx";
import "./app/base.css";
import "./themes/themes.css";
import "./app/app.css";

declare global {
  interface Window {
    bm: Bridge;
  }
}

createRoot(document.getElementById("root")!).render(<Boundary close={window.bm.window.close}><App bm={window.bm} /></Boundary>);
