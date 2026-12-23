import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The page runs under a strict policy: no inline scripts, styles or fonts.
export default defineConfig({ plugins: [react()], build: { target: "chrome140", assetsInlineLimit: 0, modulePreload: false } });
