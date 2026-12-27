import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { hashPassword } from "./password.js";

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error();
  const prompt = createInterface({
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
    process.stdout.write("New owner passphrase (15–256 characters, hidden): ");
    const value = await prompt.question("");
    process.stdout.write("\nRepeat passphrase: ");
    if (value !== (await prompt.question(""))) throw new Error();
    process.stdout.write(
      "\nOWNER_PASSWORD_HASH=" + (await hashPassword(value)) + "\n",
    );
  } finally {
    prompt.close();
  }
}

main().catch(() => {
  console.error(
    "\nUse an interactive terminal and two matching, long passphrases.",
  );
  process.exitCode = 1;
});
