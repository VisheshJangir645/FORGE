import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

function renameDesktopHtml(): Plugin {
  return {
    name: "rename-desktop-html",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === "/" || req.url === "/index.html") {
          req.url = "/desktop.html";
        }
        next();
      });
    },
    closeBundle() {
      const outDir = path.resolve(process.cwd(), "dist-desktop");
      const src = path.join(outDir, "desktop.html");
      const dest = path.join(outDir, "index.html");
      if (fs.existsSync(src)) {
        fs.renameSync(src, dest);
      }
    },
  };
}

export default defineConfig({
  base: "./",
  build: {
    outDir: "dist-desktop",
    emptyOutDir: true,
    rollupOptions: {
      input: "desktop.html",
    },
  },
  server: {
    port: 1420,
    strictPort: true,
  },
  plugins: [react(), tailwindcss(), tsconfigPaths(), renameDesktopHtml()],
});
