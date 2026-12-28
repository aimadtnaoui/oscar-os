import type { Server } from "node:http";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  migrateAtStartup,
  readMigrations,
  runMigrations,
} from "../server/src/database/migrations.js";
import { createDatabase } from "../server/src/database/database.js";

// Never consume DATABASE_URL. All test data lives on a fresh tmpfs volume.
export const engines = [
  {
    version: "8.4",
    image:
      "mysql:8.4@sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea",
  },
  {
    version: "10.11",
    image:
      "mariadb:10.11@sha256:c337adf7a93246ddfda55015e45c8c7a0c7cb04674e4fcde7f8c471dd4f1cf71",
  },
  {
    version: "11.4",
    image:
      "mariadb:11.4@sha256:a106fece95d9c406df814614fb6c7922df0687a04b38810c794223e12758eca0",
  },
  {
    version: "12.3.4",
    image:
      "mariadb:12.3.4@sha256:b34e1f2b9d369e43e98f3345357ad009bbbe05ccba97c83f1ee616b6f614d021",
  },
];

export async function isolatedDatabase(image: string) {
  const maria = image.startsWith("mariadb:");
  let serverKey: string | undefined;
  const password = randomBytes(24).toString("hex");
  const container = execFileSync(
    "docker",
    [
      "run",
      "--rm",
      "-d",
      "--tmpfs",
      "/var/lib/mysql:rw",
      "-p",
      "127.0.0.1::3306",
      "-e",
      "MYSQL_DATABASE=oscar_test",
      "-e",
      "MYSQL_USER=oscar_test",
      "-e",
      "MYSQL_PASSWORD",
      "-e",
      "MYSQL_ROOT_PASSWORD",
      image,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        MYSQL_PASSWORD: password,
        MYSQL_ROOT_PASSWORD: randomBytes(24).toString("hex"),
      },
    },
  ).trim();
  try {
    const address = execFileSync("docker", ["port", container, "3306/tcp"], {
      encoding: "utf8",
    }).trim();
    if (!/^127\.0\.0\.1:\d+$/.test(address))
      throw new Error("Expected loopback test server");
    const url = `mysql://oscar_test:${password}@${address}/oscar_test`;
    // Obtain the disposable server's public key over the local Docker control channel.
    if (!maria)
      serverKey = execFileSync(
        "docker",
        [
          "exec",
          container,
          "sh",
          "-c",
          "until test -s /var/lib/mysql/public_key.pem; do sleep 1; done; cat /var/lib/mysql/public_key.pem",
        ],
        { encoding: "utf8", timeout: 60_000 },
      );
    const db = createDatabase(url, serverKey);
    const deadline = Date.now() + 90_000;
    while (!(await db.ready())) {
      if (Date.now() >= deadline)
        throw new Error("Isolated database did not become ready");
      await sleep(500);
    }

    return {
      db,
      url,
      serverKey,
      async bootstrap() {
        const directory = "database/migrations";
        const plan = await readMigrations(directory);
        if (!plan.some((f) => f.manual)) return migrateAtStartup(db, plan);
        // Only this fresh disposable tmpfs database can use synthetic approvals.
        for (const file of plan) {
          await runMigrations(db, directory, {
            action: "approve",
            name: file.name,
            checksum: file.checksum,
            restoredBackup: "empty-test-fixture",
          });
        }
        return plan.length;
      },
      async close() {
        try {
          await db.close();
        } finally {
          execFileSync("docker", ["stop", container]);
        }
      },
    };
  } catch (error) {
    execFileSync("docker", ["stop", container]);
    throw error;
  }
}

// Chromium can preconnect on reload without sending a request. Node's close()
// stops accepting clients but can wait forever on such a socket. Only the
// disposable browser fixtures may disconnect their clients at teardown.
export async function closeBrowserServer(server: Server) {
  const closed = server[Symbol.asyncDispose]();
  server.closeAllConnections();
  await closed;
}
