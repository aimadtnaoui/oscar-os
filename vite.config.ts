import { ownerAccess } from "./server/src/owner/routes.js";
import manifest from "./package.json" with { type: "json" };
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { runtimeDatabase } from "./server/src/database/database.js";
import {
  readMigrations,
  schemaReadiness,
} from "./server/src/database/migrations.js";
import { createApi } from "./server/src/api.js";

export default defineConfig({
  root: "client",
  define: { __APP_VERSION__: JSON.stringify(manifest.version) },
  plugins: [
    react(),
    {
      name: "oscar-dev-api",
      async configureServer(server) {
        const database = runtimeDatabase();
        server.middlewares.use(
          "/api",
          createApi(
            "withSession" in database
              ? schemaReadiness(
                  database,
                  await readMigrations("database/migrations"),
                )
              : database.ready,
            ownerAccess(database, "http://localhost:5173"),
          ),
        );
        server.httpServer?.once("close", () => {
          void database
            .close()
            .catch(() => console.error("Database shutdown failed"));
        });
      },
    },
  ],
  server: { port: 5173, strictPort: true },
  build: { assetsInlineLimit: 0, outDir: "../dist/client", emptyOutDir: true },
});
