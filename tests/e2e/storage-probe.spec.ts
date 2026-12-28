import { expect, test } from "@playwright/test";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { hashPassword } from "../../server/src/owner/password";
import { engines, isolatedDatabase } from "../isolated";

test("private synthetic uploads survive restart, release replacement and separate restore", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  const temp = await mkdtemp(join(tmpdir(), "oscar-probe-"));
  const root = join(temp, "private_storage", "oscaros.store");
  const live = join(root, "oscar13-probe");
  const restore = join(root, "oscar13-restore");
  const backup = join(temp, "backup");
  const release = join(temp, "release");
  const password = randomBytes(24).toString("hex");
  const hash = await hashPassword(password);
  let child: ChildProcess | undefined;
  async function stop() {
    if (child?.connected) {
      const done = once(child, "exit");
      child.disconnect();
      await done;
    }
  }
  async function install() {
    await cp("dist/server", join(release, "server"), { recursive: true });
    await cp("dist/shared", join(release, "shared"), { recursive: true });
    await copyFile("tests/storage-probe-host.mjs", join(release, "host.mjs"));
  }
  async function boot(enabled = true) {
    child = fork(join(release, "host.mjs"), [], {
      cwd: release,
      env: {
        DATABASE_URL: isolated.url,
        OWNER_PASSWORD_HASH: hash,
        STORAGE_ROOT: root,
        ...(enabled ? { OSCAR_STORAGE_PROBE: "1" } : {}),
      },
    });
    const [origin] = await once(child, "message");
    return String(origin);
  }
  const path = "/api/storage-probe";
  const request = page.request;
  try {
    await isolated.bootstrap();
    await mkdir(root, { recursive: true, mode: 0o700 });
    await symlink(resolve("node_modules"), join(temp, "node_modules"));
    await install();
    expect((await request.get((await boot(false)) + path)).status()).toBe(404);
    await stop();
    const origin = await boot();
    const url = origin + path;
    const headers = { origin, "x-oscar": "1" };
    expect((await request.get(url)).status()).toBe(401);
    expect((await request.post(url + "/start", { headers })).status()).toBe(
      401,
    );
    expect(
      (
        await request.post(origin + "/api/login", {
          headers,
          data: { password },
        })
      ).status(),
    ).toBe(200);
    expect(
      (
        await request.post(url + "/start", {
          headers: { ...headers, origin: "https://other.invalid" },
        })
      ).status(),
    ).toBe(403);
    await chmod(root, 0o755);
    expect((await request.post(url + "/start", { headers })).status()).toBe(
      500,
    );
    await chmod(root, 0o700);
    expect((await request.get(url + "/verify")).status()).toBe(404);
    expect(await readdir(root)).toEqual([]);
    await page.goto(url);
    const click = async (action: string) => {
      const response = page.waitForResponse(url + "/" + action);
      await page.locator('[data-action="' + action + '"]').click();
      const r = await response;
      expect(r.status()).toBe(200);
      return r;
    };
    const first = await (await click("start")).json();
    expect((await request.post(url + "/start", { headers })).status()).toBe(
      409,
    );
    const binary = { ...headers, "content-type": "application/octet-stream" };
    expect(
      (
        await request.post(url + "/upload/51", {
          headers: binary,
          data: Buffer.alloc(1),
        })
      ).status(),
    ).toBe(413);
    expect(
      (
        await request.post(url + "/upload/6", {
          headers: binary,
          data: Buffer.alloc(1),
        })
      ).status(),
    ).toBe(413);
    const bad = Buffer.alloc(6_000_000, 6);
    bad[bad.length - 1] = 7;
    expect(
      (
        await request.post(url + "/upload/6", { headers: binary, data: bad })
      ).status(),
    ).toBe(422);
    const files = [];
    for (const size of [6, 30, 50]) {
      // Large uploads can evict the response body from Chromium's inspector.
      // Check the actual rendered report, including the server's read-back hash.
      await click("upload/" + size);
      const report = page.locator("section p").first();
      await expect(report.locator("code")).toHaveCount(2);
      const bytes = size * 1_000_000;
      const name = "sample-" + size + ".bin";
      const content = await report.innerText();
      expect(content).toContain(name + " · " + bytes + " B");
      const rss = Number(/RSS أثناء الرفع ([0-9.]+)/.exec(content)?.[1]);
      expect(rss).toBeLessThan(128);
      console.info(size + " MB", rss + " MB RSS increase");
      files.push({
        name,
        bytes,
        sha256: await report.locator("code").last().innerText(),
      });
    }
    expect(
      (
        await request.post(url + "/upload/6", {
          headers: binary,
          data: Buffer.alloc(6_000_000, 6),
        })
      ).status(),
    ).toBe(409);
    const expected = { identity: first.identity, files };
    expect(await (await click("verify")).json()).toMatchObject(expected);
    expect(await readdir(live)).toHaveLength(4);
    await cp(live, backup, { recursive: true });
    await stop();
    const restarted = await boot();
    const verify = async (origin: string, op = "verify") => {
      const r = await request.get(origin + path + "/" + op);
      expect(r.status()).toBe(200);
      const data = await r.json();
      expect(data).toMatchObject(expected);
      return data.instance;
    };
    const instance = await verify(restarted);
    expect(instance).not.toBe(first.instance);
    await stop();
    await rm(release, { recursive: true });
    await install();
    const deployed = await boot();
    expect(await verify(deployed)).not.toBe(instance);
    expect((await request.get(deployed + path + "/restore")).status()).toBe(
      404,
    );
    await symlink(live, restore);
    expect((await request.get(deployed + path + "/restore")).status()).toBe(
      500,
    );
    await rm(restore);
    await cp(backup, restore, { recursive: true });
    await verify(deployed, "restore");
    await verify(deployed);
  } finally {
    await stop();
    await isolated.close();
    await rm(temp, { recursive: true, force: true });
  }
});
