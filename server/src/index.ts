import { accessSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createApp } from "./app.js";
import { readPort } from "./config.js";

const port = readPort(process.env.PORT);
const clientDir = fileURLToPath(new URL("../../client/", import.meta.url));
accessSync(join(clientDir, "index.html"));

createApp(clientDir).listen(port, "0.0.0.0", (error) => {
  if (error) throw error;
  console.log(`OSCAR OS listening on port ${port}`);
});
