import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { BRAND } from "./shared/brand";

export default defineConfig({
  root: "web",
  base: "./", // Electron이 file://로 불러온다
  plugins: [react()],
  server: { host: "127.0.0.1", port: BRAND.webPort, strictPort: true, fs: { allow: [".."] } },
  build: { outDir: "../dist/web", emptyOutDir: true },
});
