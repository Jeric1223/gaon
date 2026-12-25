import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { BRAND } from "./shared/brand";

export default defineConfig({
  root: "web",
  base: "./", // Electron이 file://로 불러온다
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./web/src", import.meta.url)) } },
  server: { host: "127.0.0.1", port: Number(process.env.GAON_WEB_PORT ?? BRAND.webPort), strictPort: true, fs: { allow: [".."] } },
  build: { outDir: "../dist/web", emptyOutDir: true },
});
