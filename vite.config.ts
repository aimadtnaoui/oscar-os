import manifest from "./package.json" with { type: "json" };
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { createApi } from "./server/src/api.js";

export default defineConfig({
  root: "client",
  define: { __APP_VERSION__: JSON.stringify(manifest.version) },
  plugins: [
    react(),
    {
      name: "oscar-dev-api",
      configureServer(server) {
        server.middlewares.use("/api", createApi());
      },
    },
  ],
  server: { port: 5173, strictPort: true },
  build: { outDir: "../dist/client", emptyOutDir: true },
});
