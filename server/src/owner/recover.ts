// Local console only. No HTTP route, token argument or reset-on-boot switch.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { configuredDatabase } from "../database/database.js";
import { validHash, verifyPassword } from "./password.js";
import { revokeAll } from "./auth.js";

async function recover() {
  const hash = process.env.OWNER_PASSWORD_HASH;
  if (!process.stdin.isTTY || !process.stdout.isTTY || !validHash(hash))
    throw Error();
  const input = createInterface({
    input: process.stdin,
    terminal: true,
    historySize: 0,
    output: new Writable({
      write(_chunk, _encoding, done) {
        done();
      },
    }),
  });
  try {
    process.stdout.write(
      "Owner passphrase matching the deployed OWNER_PASSWORD_HASH (hidden): ",
    );
    if (!(await verifyPassword(await input.question(""), hash))) throw Error();
    process.stdout.write(
      "\nType RESET LOGIN to revoke all sessions and return to password setup: ",
    );
    if ((await input.question("")) !== "RESET LOGIN") throw Error();
  } finally {
    input.close();
  }
  const db = configuredDatabase();
  try {
    await db.withSession((orm, c) =>
      orm.transaction(async () => {
        await c.execute("DELETE FROM owner_auth WHERE id=1");
        await revokeAll(c);
      }),
    );
    console.log("\nSign in with the owner passphrase and configure a new PIN.");
  } finally {
    await db.close();
  }
}
recover().catch(() => {
  console.error(
    "\nRecovery not confirmed. Check the private terminal, configuration and credentials.",
  );
  process.exitCode = 1;
});
