import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, readFile, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../../server/src/app";
import { hashPassword } from "../../server/src/owner/password";
import {
  readMigrations,
  migrateAtStartup,
} from "../../server/src/database/migrations";
import { isolatedDatabase, engines, closeBrowserServer } from "../isolated";
import type { Stored } from "../../shared/vault";

test("vault upgrade, private books, standalone collections and browser-only secrets", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  const root = await mkdtemp(join(tmpdir(), "oscar-vault-"));
  const password = randomUUID(),
    access = {
      database: isolated.db,
      hash: await hashPassword(password),
      origin: "",
    };
  const prev = process.env.STORAGE_ROOT;
  process.env.STORAGE_ROOT = root;
  const server = createApp("dist/client", isolated.db.ready, access).listen(
    0,
    "127.0.0.1",
  );
  if (prev === undefined) delete process.env.STORAGE_ROOT;
  else process.env.STORAGE_ROOT = prev;
  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const origin = (access.origin = "http://127.0.0.1:" + addr.port),
      api = origin + "/api/vault";
    const plan = await readMigrations("database/migrations");
    await migrateAtStartup(isolated.db, plan.slice(0, 11));
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400 && r.url().startsWith(api))
        errors.push(
          String(r.status()) + " " + r.url().slice(api.length, api.length + 12),
        );
    });
    const btn = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const saved = () =>
      expect(page.locator(".v-meta [role=status]")).toHaveText("تم الحفظ");
    const capture = async (name: string, width: number) => {
      await page.setViewportSize({ width, height: 910 });
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      if (process.env.OSCAR_PREVIEWS)
        await page.screenshot({
          path: join(process.env.OSCAR_PREVIEWS, name + ".png"),
          animations: "disabled",
          fullPage: true,
        });
    };
    await page.clock.install();
    page.setDefaultTimeout(13000);
    await page.goto(origin + "/#settings");
    await page.locator("#password").fill(password);
    await page.locator("#password").press("Enter");
    await page.locator("nav").waitFor();
    expect(await migrateAtStartup(isolated.db, plan)).toBe(plan.length - 11);
    await page.locator("nav a[href='#vault']").click();
    await btn("2024").click();
    await page.locator(".v-months button").first().click();
    const text = "قصة الشهر · January";
    await page.getByLabel("قصة الشهر").fill(text);
    const png = await page.locator(".v-books").screenshot();
    await page
      .locator(".v-collage input[type=file]")
      .setInputFiles({ name: "test.png", mimeType: "image/png", buffer: png });
    await expect(page.locator(".v-layer img")).toBeVisible();
    await saved();
    const stories: Stored[] = (
      await (await page.request.get(api + "/moments")).json()
    ).rows;
    const story = stories[0]!.doc;
    if (story.kind !== "story") throw Error();
    expect(story.story).toBe(text);
    const id = story.photos[0]!.id,
      path = join(root, "vault-v1", id);
    expect(await readFile(path)).toEqual(png);
    const file = api + "/files/" + id;
    expect((await request.get(file)).status()).toBe(401);
    const original = await page.request.get(file);
    expect(original.headers()["cache-control"]).toContain("no-store");
    expect(await original.body()).toEqual(png);
    const headers = { origin, "X-Oscar": "1" };
    const data = { revision: 0, request: randomUUID(), doc: story };
    expect((await page.request.post(api, { data })).status()).toBe(403);
    expect((await page.request.post(api, { headers, data })).status()).toBe(
      409,
    );
    expect(
      (
        await page.request.put(api + "/files/pdf/" + randomUUID(), {
          headers,
          data: png,
        })
      ).status(),
    ).toBe(422);
    expect(
      (
        await page.request.put(api + "/files/png/" + id, { headers, data: png })
      ).status(),
    ).toBe(409);
    const pdf = await page.pdf();
    await page.locator(".v-files input[type=file]").setInputFiles({
      name: "book.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await btn("قراءة book.pdf").click();
    await expect(page.locator(".v-reader canvas")).toHaveAttribute(
      "height",
      /^[1-9]/,
    );
    await btn("تكبير").click();
    await btn("إغلاق").click();
    await saved();
    await page.evaluate(() => {
      window.print = () =>
        (document.body.dataset.printed = String(
          document.querySelectorAll(".v-print article img").length,
        ));
    });
    await btn("تصدير PDF").click();
    await expect(page.locator("body")).toHaveAttribute("data-printed", "1");
    await capture("moments", 1366);
    await capture("moments-mobile", 360);
    await btn("لوحة رؤيتي").click();
    await btn("صفحة جديدة").click();
    await btn("نص").click();
    await page.getByLabel("نص اللوحة").fill("رؤية");
    await saved();
    await capture("vision-mobile", 320);
    await btn("بنك أفكاري").click();
    await page.getByPlaceholder("فكرة جديدة…").fill("مشروع");
    await btn("إضافة").click();
    await btn("أرشفة").click();
    await saved();
    await page.getByLabel("حسب الحالة").selectOption({ label: "المؤرشفة" });
    await expect(page.getByLabel("العنوان")).toHaveValue("مشروع");
    await btn("مستقبلي").click();
    await page.getByPlaceholder("أريد أن أجرّب…").fill("تجربة");
    await btn("إضافة").click();
    await btn("تحديد كمحقق").click();
    await saved();
    await page.reload();
    await btn("2024").click();
    await page.locator(".v-months button").first().click();
    await expect(page.getByLabel("قصة الشهر")).toHaveValue(text);
    await btn("خزنتي الخاصة").click();
    const pass = randomUUID(),
      secret = randomUUID(),
      filename = "private-" + randomUUID();
    const sent: Buffer[] = [];
    page.on("request", (r) => {
      if (r.postDataBuffer()) sent.push(r.postDataBuffer()!);
    });
    await page.getByPlaceholder("كلمة مرور الخزنة").fill(pass);
    await page.getByPlaceholder("تأكيد كلمة المرور").fill(pass);
    await btn("إنشاء مفتاح الاسترجاع").click();
    const code = await page
      .locator(".v-lock code")
      .innerText({ timeout: 10000 });
    await btn("حفظت المفتاح · تفعيل الخزنة").click();
    await page.getByPlaceholder("عنوان العنصر").fill(secret);
    await page.getByPlaceholder("القيمة").fill(secret);
    await page.locator(".v-security input[type=file]").setInputFiles({
      name: filename,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(secret),
    });
    await btn(filename).waitFor();
    await btn("تشفير وحفظ").click();
    await expect(page.locator(".v-detail [role=status]")).toHaveText(
      "تم الحفظ",
    );
    await page.clock.fastForward(301000);
    await expect(btn("فتح الخزنة")).toBeVisible();
    await expect(page.getByText(secret)).toHaveCount(0);
    await btn("استخدام مفتاح الاسترجاع").click();
    await page.getByPlaceholder("مفتاح الاسترجاع").fill(code);
    const next = randomUUID();
    await page.getByPlaceholder("كلمة مرور جديدة").fill(next);
    await page.getByPlaceholder("تأكيد كلمة المرور").fill(next);
    await btn("استرجاع").click();
    await expect(page.getByPlaceholder("القيمة")).toHaveValue(secret);
    const download = page.waitForEvent("download");
    await btn(filename).click();
    expect(await readFile(await (await download).path(), "utf8")).toBe(secret);
    await btn("قفل الآن").click();
    await page.reload();
    await btn("خزنتي الخاصة").click();
    await page.getByPlaceholder("كلمة مرور الخزنة").fill(next);
    await btn("فتح الخزنة").click();
    await expect(page.getByPlaceholder("القيمة")).toHaveValue(secret);
    const ciphertext = await (await page.request.get(api + "/security")).body();
    for (const value of [pass, code, secret, filename, next])
      expect(Buffer.concat([...sent, ciphertext]).includes(value)).toBe(false);
    expect(errors).toEqual([]);
    await unlink(path);
    await symlink(join(root, "vault-v1", story.photos[0]!.preview), path);
    expect((await page.request.get(file)).ok()).toBe(false);
    expect(await isolated.bootstrap()).toBe(0);
  } finally {
    await closeBrowserServer(server);
    await isolated.close();
    await rm(root, { recursive: true, force: true });
  }
});
