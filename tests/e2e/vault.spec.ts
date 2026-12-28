import { test, expect, type Page } from "@playwright/test";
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
import { recordBytes, storyLimit, type Stored } from "../../shared/vault";

type Fixture = {
  origin: string;
  api: string;
  password: string;
  root: string;
  isolated: Awaited<ReturnType<typeof isolatedDatabase>>;
};
async function withVault(page: Page, work: (f: Fixture) => Promise<void>) {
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
    await page.clock.install();
    page.setDefaultTimeout(13000);
    await page.goto(origin + "/#settings");
    await page.locator("#password").fill(password);
    await page.locator("#password").press("Enter");
    await page.locator("nav").waitFor();
    expect(await migrateAtStartup(isolated.db, plan)).toBe(plan.length - 11);
    await page.locator("nav a[href='#vault']").click();
    await work({ origin, api, password, root, isolated });
  } finally {
    await closeBrowserServer(server);
    await isolated.close();
    await rm(root, { recursive: true, force: true });
  }
}
test("vault upgrade, private books, standalone collections and browser-only secrets", async ({
  page,
  request,
}) => {
  await withVault(page, async ({ api, root, origin, isolated }) => {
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
    const ciphertext = await (
      await page.request.get(api + "/security/keys")
    ).body();
    expect((await page.request.get(api + "/security")).status()).toBe(412);
    for (const value of [pass, code, secret, filename, next])
      expect(Buffer.concat([...sent, ciphertext]).includes(value)).toBe(false);
    expect(errors).toEqual([]);
    await unlink(path);
    await symlink(join(root, "vault-v1", story.photos[0]!.preview), path);
    expect((await page.request.get(file)).ok()).toBe(false);
    expect(await isolated.bootstrap()).toBe(0);
  });
});

test("vault safeguards: damaged entries, old devices, sealed files and UTF-8 autosave", async ({
  page,
  browser,
}) => {
  await withVault(page, async ({ origin, api, password, isolated }) => {
    const btn = (p: Page, name: string) =>
      p.getByRole("button", { name, exact: true });
    const story = page.getByLabel("قصة الشهر");
    const saved = () =>
      expect(page.locator(".v-meta [role=status]")).toHaveText("تم الحفظ");
    await story.waitFor();
    const png = await page.evaluate(
      () => document.createElement("canvas").toDataURL().split(",")[1]!,
    );
    await page.locator(".v-collage input[type=file]").setInputFiles({
      name: "تجربة.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    await expect(page.locator(".v-layer img")).toBeVisible();
    await saved();
    const data = async (): Promise<Stored> =>
      (await (await page.request.get(api + "/moments")).json()).rows[0];
    const { doc } = await data();
    if (doc.kind !== "story") throw Error();
    const room = storyLimit - recordBytes(doc);
    const paragraph = "نص عربي ".repeat(12) + "\n";
    const width = Buffer.byteLength(JSON.stringify(paragraph)) - 2;
    const full =
      paragraph.repeat(Math.floor(room / width)) + "x".repeat(room % width);
    expect(recordBytes({ ...doc, story: full })).toBe(storyLimit);
    await story.fill(full);
    await saved();
    expect((await data()).doc).toEqual({ ...doc, story: full });
    const extra = full + "ض";
    await story.fill(extra);
    await expect(page.locator(".v-meta [role=status]")).toHaveText(
      "لم يتم الحفظ",
    );
    await expect(page.getByText(/لم تُحفظ قصة الشهر/)).toBeVisible();
    expect((await story.inputValue()) === extra).toBe(true);
    const headers = { origin, "X-Oscar": "1" };
    expect(
      (
        await page.request.post(api, {
          headers,
          data: {
            revision: (await data()).revision,
            request: randomUUID(),
            doc: { ...doc, story: extra },
          },
        })
      ).status(),
    ).toBe(413);
    expect((await data()).doc).toEqual({ ...doc, story: full });
    await story.fill(full.slice(0, 70000));
    await saved();
    expect((await data()).doc).toEqual({ ...doc, story: full.slice(0, 70000) });
    await btn(page, "خزنتي الخاصة").click();
    const old = randomUUID(),
      next = randomUUID();
    await page.getByPlaceholder("كلمة مرور الخزنة").fill(old);
    await page.getByPlaceholder("تأكيد كلمة المرور").fill(old);
    await btn(page, "إنشاء مفتاح الاسترجاع").click();
    const code = await page.locator(".v-lock code").innerText();
    const first = page.waitForRequest((r) =>
      r.url().startsWith(api + "/security?"),
    );
    await btn(page, "حفظت المفتاح · تفعيل الخزنة").click();
    const previous = (await (await first).headerValue("authorization"))!;
    expect(!!previous).toBe(true);
    await page.getByPlaceholder("عنوان العنصر").fill("سليم");
    const upload = page.waitForRequest((r) =>
      r.url().startsWith(api + "/files/sealed/"),
    );
    await page.locator(".v-security input[type=file]").setInputFiles({
      name: "test.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("test"),
    });
    const file = api + "/files/" + (await upload).url().split("/").pop();
    await btn(page, "test.bin").waitFor();
    await btn(page, "تشفير وحفظ").click();
    await expect(page.locator(".v-detail [role=status]")).toHaveText(
      "تم الحفظ",
    );
    const broken = [randomUUID(), randomUUID()];
    // One malformed envelope and one valid envelope with a bad GCM tag, on tmpfs only.
    await isolated.db.withSession(async (_, c) => {
      for (const [i, id] of broken.entries()) {
        await c.execute(
          "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES(?,'security',1,?,?)",
          [
            "secret-" + id,
            randomUUID(),
            JSON.stringify({
              kind: "secret",
              id,
              box: i ? "A".repeat(64) : "!",
            }),
          ],
        );
      }
    });
    const snapshot = () =>
      isolated.db.withSession(
        async (_, c) =>
          (
            await c.execute(
              "SELECT record_key,revision,request_key,HEX(payload) FROM vault_records WHERE record_key LIKE 'secret-%' ORDER BY record_key",
            )
          )[0],
      );
    const original = await snapshot();
    const tab = await page.context().newPage(),
      other = await browser.newPage();
    try {
      await other.clock.install();
      for (const p of [tab, other]) {
        await p.goto(origin + "/#vault");
        if (p === other) {
          await p.locator("#password").fill(password);
          await p.locator("#password").press("Enter");
        }
        await btn(p, "خزنتي الخاصة").click();
        await p.getByPlaceholder("كلمة مرور الخزنة").fill(old);
        await btn(p, "فتح الخزنة").click();
        await expect(p.getByPlaceholder("عنوان العنصر")).toHaveValue("سليم");
        for (const id of broken)
          await expect(
            p.getByRole("alert").filter({ hasText: id }),
          ).toBeVisible();
      }
      await btn(page, "قفل الآن").click();
      await btn(page, "استخدام مفتاح الاسترجاع").click();
      await page.getByPlaceholder("مفتاح الاسترجاع").fill(code);
      await page.getByPlaceholder("كلمة مرور جديدة").fill(next);
      await page.getByPlaceholder("تأكيد كلمة المرور").fill(next);
      await btn(page, "استرجاع").click();
      await expect(page.getByPlaceholder("عنوان العنصر")).toHaveValue("سليم");
      await expect(btn(tab, "فتح الخزنة")).toBeVisible();
      await other.clock.fastForward(11000);
      await expect(btn(other, "فتح الخزنة")).toBeVisible();
      await expect(other.getByPlaceholder("عنوان العنصر")).toHaveCount(0);
      await other.getByPlaceholder("كلمة مرور الخزنة").fill(old);
      await btn(other, "فتح الخزنة").click();
      await expect(other.getByRole("alert")).toBeVisible();
      for (const Authorization of [
        previous,
        previous.replace("Vault 1.", "Vault 2."),
      ]) {
        const h = { ...headers, Authorization };
        for (const url of [api + "/security", api + "/security/status", file]) {
          expect((await other.request.get(url, { headers: h })).status()).toBe(
            412,
          );
        }
        expect(
          (
            await other.request.post(api, {
              headers: h,
              data: {
                revision: 0,
                request: randomUUID(),
                doc: { kind: "secret", id: randomUUID(), box: "A".repeat(64) },
              },
            })
          ).status(),
        ).toBe(412);
        expect(
          (
            await other.request.put(api + "/files/sealed/" + randomUUID(), {
              headers: h,
              data: Buffer.from("OSV1"),
            })
          ).status(),
        ).toBe(412);
      }
      expect(await snapshot()).toEqual(original);
      await other.getByPlaceholder("كلمة مرور الخزنة").fill(next);
      await btn(other, "فتح الخزنة").click();
      await expect(other.getByPlaceholder("عنوان العنصر")).toHaveValue("سليم");
    } finally {
      await other.close();
      await tab.close();
    }
  });
});
