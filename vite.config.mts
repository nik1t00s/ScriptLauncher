import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  root: "frontend",
  base: "./",
  plugins: [react()],
  build: {
    outDir: "../renderer-react",
    emptyOutDir: true,
    target: "chrome128",
  },
  server: { host: "127.0.0.1" },
});
