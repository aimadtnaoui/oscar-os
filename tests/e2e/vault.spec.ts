import { test, expect, type Page } from "@playwright/test";
import { argon2id } from "hash-wasm";
import { encryptItem, protect, setup } from "../../client/src/vault/crypto";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  mkdir,
  writeFile,
  mkdtemp,
  rm,
  readFile,
  rename,
  symlink,
  unlink,
} from "node:fs/promises";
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
async function withVault(
  page: Page,
  work: (f: Fixture) => Promise<void>,
  seed?:
    | "current"
    | ((database: Fixture["isolated"], root: string) => Promise<void>),
  date?: Date,
) {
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
      ...(date ? { clock: () => date } : {}),
    };
  const prev = process.env.STORAGE_ROOT;
  process.env.STORAGE_ROOT = root;
  const priorAuth = process.env.AUTH_PEPPER;
  process.env.AUTH_PEPPER = randomBytes(32).toString("hex");
  const prior = process.env.VAULT_PEPPER;
  process.env.VAULT_PEPPER = randomBytes(32).toString("hex");
  const server = createApp("dist/client", isolated.db.ready, access).listen(
    0,
    "127.0.0.1",
  );
  if (prior === undefined) delete process.env.VAULT_PEPPER;
  else process.env.VAULT_PEPPER = prior;
  if (prev === undefined) delete process.env.STORAGE_ROOT;
  else process.env.STORAGE_ROOT = prev;
  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const origin = (access.origin = "http://127.0.0.1:" + addr.port),
      api = origin + "/api/vault";
    const plan = await readMigrations("database/migrations");
    await migrateAtStartup(
      isolated.db,
      seed === "current" ? plan : plan.slice(0, 11),
    );
    await page.clock.install();
    if (date) await page.clock.setFixedTime(date);
    page.setDefaultTimeout(13000);
    if (typeof seed === "function") {
      await migrateAtStartup(isolated.db, plan.slice(0, 13));
      await seed(isolated, root);
    }
    if (seed !== "current")
      expect(await migrateAtStartup(isolated.db, plan)).toBe(
        plan.length - (seed ? 13 : 11),
      );
    // Settings now reads private storage usage. Finish upgrading the isolated
    // legacy fixture before serving the first authenticated page.
    await page.goto(origin + "/#settings");
    await page.locator("#password").fill(password);
    await page.locator("#password").press("Enter");
    await page.locator("nav").waitFor();
    await expect(page.getByLabel("المساحة المستخدمة")).toBeVisible();
    await page.locator("nav a[href='#vault']").click();
    await work({ origin, api, password, root, isolated });
  } finally {
    if (priorAuth === undefined) delete process.env.AUTH_PEPPER;
    else process.env.AUTH_PEPPER = priorAuth;
    await closeBrowserServer(server);
    await isolated.close();
    await rm(root, { recursive: true, force: true });
  }
}
async function unlockMemories(page: Page, password: string) {
  const pin = String(randomInt(1000, 10000));
  const gate = page.locator(".memory-gate");
  await gate.locator("[name=moments-current]").fill(password);
  await gate.locator("[name=moments-pin]").fill(pin);
  await gate.locator("[name=moments-confirm]").fill(pin);
  await gate.getByText("حفظ رمز الذكريات", { exact: true }).click();
  const headers = { "X-Oscar-Moments": "" };
  async function open() {
    await gate.getByText("فتح الذكريات", { exact: true }).waitFor();
    await gate.locator("[name=moments-pin]").fill(pin);
    const req = page.waitForRequest((r) =>
      r.url().includes("/api/vault/moments?"),
    );
    await gate.getByText("فتح الذكريات", { exact: true }).click();
    headers["X-Oscar-Moments"] = (await (
      await req
    ).headerValue("X-Oscar-Moments"))!;
    await page.getByLabel("قصة الشهر").waitFor();
  }
  await open();
  return { headers, open };
}
test("vault upgrade, private books, standalone collections and browser-only secrets", async ({
  page,
  request,
}) => {
  await withVault(page, async ({ api, root, origin, isolated, password }) => {
    const mem = await unlockMemories(page, password);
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
    await page.getByLabel("السنة", { exact: true }).fill("2041");
    await btn("إضافة السنة").click();
    await saved();
    await btn("2024").click();
    await page.locator(".v-months button").first().click();
    const text = "قصة الشهر · January";
    await page.getByLabel("قصة الشهر").fill(text);
    const png = await page.locator(".v-books").screenshot();
    await page.locator(".ma-pdf summary").click();
    await page
      .locator(".v-collage input[type=file]")
      .setInputFiles({ name: "test.png", mimeType: "image/png", buffer: png });
    await expect(page.locator(".v-layer img")).toBeVisible();
    await saved();
    await btn("صورة بارزة").click();
    const layout = page.getByRole("dialog", { name: "إعادة ترتيب الصور" });
    await expect(layout).toBeVisible();
    await layout.getByText("إلغاء").click();
    await btn("شبكة").click();
    await layout.getByText("تطبيق الترتيب").click();
    await expect(layout).toHaveCount(0);
    await saved();
    const records: Stored[] = (
      await (
        await page.request.get(api + "/moments", { headers: mem.headers })
      ).json()
    ).rows;
    expect(
      records.some(({ doc }) => doc.kind === "volume" && doc.year === 2041),
    ).toBe(true);
    const story = records.find(
      ({ doc }) => doc.kind === "story" && doc.year === 2024,
    )?.doc;
    if (story?.kind !== "story") throw Error("Missing 2024 story");
    expect(story.story).toBe(text);
    const id = story.photos[0]!.id,
      path = join(root, "vault-v1", id);
    expect(await readFile(path)).toEqual(png);
    const file = api + "/files/" + id;
    expect((await request.get(file)).status()).toBe(401);
    const original = await page.request.get(file, { headers: mem.headers });
    expect(original.headers()["cache-control"]).toContain("no-store");
    expect(await original.body()).toEqual(png);
    const headers = { origin, "X-Oscar": "1", ...mem.headers };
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
    await page.getByLabel("خيارات الكتاب").click();
    await btn("تصدير PDF").click();
    // Chromium can spend several seconds encoding a full 3000 × 2000 print page.
    await expect(page.locator("body")).toHaveAttribute("data-printed", "1", {
      timeout: 15000,
    });
    await page.getByLabel("خيارات الكتاب").click();
    await capture("moments", 1366);
    await capture("moments-mobile", 360);
    await expect(page.locator(".v-tabs button")).toHaveCount(4);
    await expect(btn("لوحة رؤيتي")).toHaveCount(0);
    await expect(btn("مستقبلي")).toHaveCount(0);
    // The asynchronous print export must not outlive the open memory session.
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (done, ...args) {
        HTMLCanvasElement.prototype.toBlob = original;
        original.call(
          this,
          (blob) => {
            window.dispatchEvent(new Event("moments-denied"));
            setTimeout(() => {
              done(blob);
              document.body.dataset.released = "true";
            }, 0);
          },
          ...args,
        );
      };
      window.print = () => {
        document.body.dataset.printed = "after-lock";
      };
    });
    await page.getByLabel("خيارات الكتاب").click();
    await btn("تصدير PDF").click();
    await expect(page.locator(".memory-gate")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("body")).toHaveAttribute("data-released", "true");
    await btn("بنك أفكاري").click();
    await expect(page.locator("body")).toHaveAttribute("data-printed", "1");
    await page.getByPlaceholder("فكرة جديدة…").fill("مشروع");
    await btn("إضافة").click();
    await btn("تصنيف جديد").click();
    await page.getByLabel("اسم التصنيف").fill("مشاريع");
    await capture("audit-category", 390);
    await btn("حفظ التصنيف").click();
    await saved();
    await btn("تعديل التصنيف").click();
    await expect(page.getByLabel("اسم التصنيف")).toHaveValue("مشاريع");
    await page.getByLabel("اسم التصنيف").fill("مشاريع السنة");
    await btn("حفظ التصنيف").click();
    await saved();
    await expect(
      page.getByLabel("التصنيف", { exact: true }).locator("option:checked"),
    ).toHaveText("مشاريع السنة");
    await btn("أرشفة").click();
    await saved();
    await btn("المرشحات").click();
    await page.getByLabel("حسب الحالة").selectOption({ label: "المؤرشفة" });
    await expect(page.getByLabel("العنوان")).toHaveValue("مشروع");
    await btn("ذكرياتي").click();
    await page.reload();
    await mem.open();
    await expect(btn("2041")).toBeVisible();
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
    await btn("هل نسيت كلمة المرور؟").click();
    await btn("استخدام مفتاح الاسترجاع").click();
    await page.getByPlaceholder("مفتاح الاسترجاع").fill(code);
    await btn("تحقق").click();
    const next = randomUUID();
    await page.getByPlaceholder("كلمة مرور جديدة").fill(next);
    await page.getByPlaceholder("تأكيد كلمة المرور").fill(next);
    await btn("استرجاع").click();
    await btn(secret).click();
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
    await btn("ذكرياتي").click();
    await mem.open();
    expect((await page.request.get(file, { headers: mem.headers })).ok()).toBe(
      false,
    );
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
    const mem = await unlockMemories(page, password);
    const story = page.getByLabel("قصة الشهر");
    const saved = () =>
      expect(page.locator(".v-meta [role=status]")).toHaveText("تم الحفظ");
    await story.waitFor();
    const png = await page.evaluate(
      () => document.createElement("canvas").toDataURL().split(",")[1]!,
    );
    await page.locator(".ma-pdf summary").click();
    await page.locator(".v-collage input[type=file]").setInputFiles({
      name: "تجربة.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    });
    await expect(page.locator(".v-layer img")).toBeVisible();
    await saved();
    const data = async (): Promise<Stored> =>
      (
        await (
          await page.request.get(api + "/moments", { headers: mem.headers })
        ).json()
      ).rows[0];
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
    const headers = { origin, "X-Oscar": "1", ...mem.headers };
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
      await btn(page, "هل نسيت كلمة المرور؟").click();
      await btn(page, "استخدام مفتاح الاسترجاع").click();
      await page.getByPlaceholder("مفتاح الاسترجاع").fill(code);
      await btn(page, "تحقق").click();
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

function legacyVault(pass: string) {
  return setup(pass, async (password, salt) => {
    const bytes = await argon2id({
      password,
      salt,
      iterations: 3,
      memorySize: 65536,
      parallelism: 1,
      hashLength: 32,
      outputType: "binary",
    });
    return crypto.subtle.importKey(
      "raw",
      new Uint8Array(bytes),
      "AES-GCM",
      false,
      ["encrypt", "decrypt"],
    );
  });
}
test("independent recovery upgrades v2 without rewriting secrets and locks across sessions", async ({
  page,
  browser,
}) => {
  const pass = randomUUID(),
    title = randomUUID();
  const digits = String(randomInt(1e9, 1e10)),
    word = randomUUID(),
    arabic = "اختبار " + randomUUID();
  const month = String(randomInt(1, 13)).padStart(2, "0"),
    year = String(randomInt(1900, 2026));
  const legacy = await legacyVault(pass);
  const item = await encryptItem(legacy.master, randomUUID(), {
    title,
    folder: "",
    category: "",
    fields: [],
    files: [],
  });
  const button = (p: Page, name: string) =>
    p.getByRole("button", { name, exact: true });
  const click = (p: Page, name: string) => button(p, name).click();
  const fill = (p: Page, label: string, value: string) =>
    p.getByPlaceholder(label, { exact: true }).fill(value);
  const pw = async (p: Page, value: string) => {
    await fill(p, "كلمة مرور جديدة", value);
    await fill(p, "تأكيد كلمة المرور", value);
  };
  const date = async (p: Page) => {
    await p.getByLabel("الشهر", { exact: true }).selectOption(month);
    await p.getByLabel("السنة", { exact: true }).fill(year);
  };
  const restored = (p: Page) =>
    expect(p.getByPlaceholder("عنوان العنصر")).toHaveValue(title, {
      timeout: 12000,
    });
  const finish = async (p: Page, password: string) => {
    await click(p, "تحقق");
    await pw(p, password);
    await click(p, "استرجاع");
    await restored(p);
  };
  const edit = async (p: Page, name: string, pass: string) => {
    await p.getByRole("button", { name: new RegExp("^" + name) }).click();
    await fill(p, "كلمة المرور الحالية", pass);
  };
  const save = async (p: Page, label = "حفظ التغييرات") => {
    await click(p, label);
    await expect(p.getByText(/حُفظت التغييرات/)).toBeVisible({ timeout: 12000 });
  };
  await withVault(
    page,
    async ({ origin, api, password, isolated }) => {
      const headers = { Origin: origin, "X-Oscar": "1" };
      const info = async () =>
        (await page.request.get(api + "/security/keys")).json();
      const posted: string[] = [];
      page.on("request", (r) => {
        if (r.url().startsWith(api) && r.postData()) posted.push(r.postData()!);
      });
      await page.setViewportSize({ width: 375, height: 820 });
      await click(page, "خزنتي الخاصة");
      await fill(page, "كلمة مرور الخزنة", pass);
      await click(page, "إظهار كلمة مرور الخزنة");
      await expect(page.getByPlaceholder("كلمة مرور الخزنة")).toHaveAttribute(
        "type",
        "text",
      );
      await click(page, "إخفاء كلمة مرور الخزنة");
      await click(page, "فتح الخزنة");
      await restored(page);
      await click(page, "إعدادات الحماية");
      await edit(page, "كلمة المرور", pass);
      await pw(page, digits.slice(1));
      await click(page, "حفظ التغييرات");
      await expect(page.locator(".v-lock [role=alert]")).toBeVisible();
      await pw(page, digits);
      await save(page);
      const upgraded = await info();
      expect(upgraded.keys.doc.version).toBe(3);
      expect(upgraded.keys.doc.recoveryBox === legacy.keys.recoveryBox).toBe(
        true,
      );
      expect(upgraded.keys.doc.passwordBox).toBeUndefined();
      expect(
        (
          await page.request.post(api, {
            headers,
            data: { revision: 2, request: randomUUID(), doc: legacy.keys },
          })
        ).status(),
      ).toBe(403);
      await edit(page, "كلمة الاسترجاع", digits);
      await fill(page, "كلمة الاسترجاع", word);
      await click(page, "إضافة صيغة");
      await fill(page, "صيغة إضافية 1", arabic);
      await save(page);
      await edit(page, "سؤال الأمان", digits);
      await date(page);
      await save(page);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(375);
      await click(page, "قفل الآن");
      const other = await browser.newPage();
      try {
        await other.goto(origin + "/#vault");
        await other.locator("#password").fill(password);
        await other.locator("#password").press("Enter");
        await click(other, "خزنتي الخاصة");
        const wrong = async (p: Page, method: string, revision: number) => {
          const res = await p.request.post(api + "/security/attempt", {
            headers,
            data: {
              method,
              revision,
              proof: randomBytes(32).toString("base64"),
            },
          });
          expect(res.ok()).toBe(true);
          return (await res.json()).error;
        };
        const { revision } = (await info()).keys;
        const results = await Promise.all(
          [page, other, page, other].map((p) => wrong(p, "question", revision)),
        );
        expect(results.sort()).toEqual([
          "disabled",
          "disabled",
          "invalid",
          "invalid",
        ]);
        await other.reload();
        await click(other, "خزنتي الخاصة");
        await click(other, "هل نسيت كلمة المرور؟");
        await expect(button(other, "استخدام سؤال الأمان")).toBeDisabled();
        await click(other, "استخدام كلمة الاسترجاع");
        await fill(other, "كلمة الاسترجاع", word.toUpperCase());
        const next = randomUUID();
        await finish(other, next);
        expect((await info()).disabled).toBe(true);
        await click(other, "إعدادات الحماية");
        await edit(other, "سؤال الأمان", next);
        await other.getByRole("checkbox", { name: /إعادة تفعيل/ }).check();
        await save(other);
        await click(other, "قفل الآن");
        await click(other, "هل نسيت كلمة المرور؟");
        await click(other, "استخدام سؤال الأمان");
        await date(other);
        await finish(other, digits);
        await click(other, "قفل الآن");
        await click(other, "هل نسيت كلمة المرور؟");
        await click(other, "استخدام كلمة الاسترجاع");
        await fill(other, "كلمة الاسترجاع", arabic);
        await finish(other, next);
        await click(other, "إعدادات الحماية");
        await edit(other, "مفتاح الاسترجاع", next);
        await click(other, "توليد مفتاح جديد");
        const newCode = await other.locator(".v-lock code").innerText();
        await save(other, "حفظت المفتاح · إبطال السابق");
        await click(other, "قفل الآن");
        await click(other, "هل نسيت كلمة المرور؟");
        await click(other, "استخدام مفتاح الاسترجاع");
        await fill(other, "مفتاح الاسترجاع", legacy.code);
        await click(other, "تحقق");
        await expect(other.locator(".v-lock [role=alert]")).toBeVisible();
        await fill(other, "مفتاح الاسترجاع", newCode);
        await finish(other, digits);
        const latest = await info();
        for (let i = 0; i < 5; i++)
          expect(await wrong(other, "word", latest.keys.revision)).toBe(
            i === 4 ? "wait" : "invalid",
          );
        expect(await wrong(page, "word", latest.keys.revision)).toBe("wait");
        const rows = await isolated.db.withSession(
          async (_, c) => (await c.execute("SELECT * FROM vault_methods"))[0],
        );
        const sent = posted.join(""),
          stored = JSON.stringify([rows, latest]);
        for (const secret of [
          pass,
          digits,
          word,
          arabic,
          month + "/" + year,
          title,
          legacy.code,
          newCode,
        ])
          expect((sent + stored).includes(secret)).toBe(false);
        for (const raw of posted) {
          const body = JSON.parse(raw);
          for (const variant of [
            ...(body.password?.variants ?? []),
            ...(body.method?.variants ?? []),
          ]) {
            expect(
              stored.includes(variant.box) || stored.includes(variant.proof),
            ).toBe(false);
          }
        }
        const unchanged = await isolated.db.withSession(
          async (_, c) =>
            (
              await c.execute(
                "SELECT 1 FROM vault_records WHERE record_key=? AND revision=1 AND payload=?",
                ["secret-" + item.id, JSON.stringify(item)],
              )
            )[0],
        );
        expect(unchanged).toHaveLength(1);
      } finally {
        await other.close();
      }
    },
    async ({ db }) => {
      await db.withSession(async (_, c) => {
        for (const [name, doc] of [
          ["keys", legacy.keys],
          ["secret-" + item.id, item],
        ] as const) {
          await c.execute(
            "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES(?,'security',1,?,?)",
            [name, randomUUID(), JSON.stringify(doc)],
          );
        }
      });
    },
  );
});

test("encrypted trash preserves edits and legacy files, rejects stale writes and purges only confirmed items", async ({
  page,
}) => {
  const pass = randomUUID(),
    legacy = await legacyVault(pass),
    id = randomUUID(),
    oldFile = randomUUID();
  const title = randomUUID(),
    label = randomUUID(),
    value = randomUUID(),
    name = randomUUID(),
    bytes = Buffer.from(randomUUID());
  const file = await protect(
    legacy.master,
    id,
    oldFile,
    new Blob([bytes]),
    new AbortController().signal,
  );
  const sealed = Buffer.from(await file.arrayBuffer());
  const previous = await encryptItem(legacy.master, id, {
    title: "عنصر",
    folder: "",
    category: "",
    fields: [{ label: "", value: "" }],
    files: [{ id: oldFile, name, size: bytes.length }],
  });
  await withVault(
    page,
    async ({ root, api, origin, isolated }) => {
      const btn = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const click = (name: string) => btn(name).click();
      const fill = (label: string, text: string) =>
        page.getByPlaceholder(label, { exact: true }).fill(text);
      const prompt = page.getByRole("dialog");
      const decide = async (button: string, action: string) => {
        await click(button);
        await prompt.getByRole("button", { name: action, exact: true }).click();
        await expect(prompt).toHaveCount(0);
      };
      const unlock = async () => {
        await click("خزنتي الخاصة");
        await fill("كلمة مرور الخزنة", pass);
        const first = page.waitForRequest((r) =>
          r.url().startsWith(api + "/security?"),
        );
        await click("فتح الخزنة");
        return (await (await first).headerValue("authorization"))!;
      };
      const save = async () => {
        await click("تشفير وحفظ");
        await expect(page.locator(".v-detail [role=status]")).toHaveText(
          "تم الحفظ",
        );
      };
      const toTrash = "نقل إلى سلة المحذوفات";
      const bin = () =>
        page.getByRole("button", { name: /^سلة المحذوفات/ }).click();
      const path = (file: string) => join(root, "vault-v1", file);
      const sent: string[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST") sent.push(r.postData() ?? "");
      });
      const headers = {
        Origin: origin,
        "X-Oscar": "1",
        Authorization: await unlock(),
      };
      const itemAction = (action: string, revision: number) => ({
        id,
        action,
        revision,
        files: [],
        request: randomUUID(),
      });
      const actionUrl = api + "/security/items";
      let moves = 0;
      page.on("request", (r) => {
        if (r.method() === "POST" && r.url() === actionUrl) moves++;
      });
      const dialog = page.getByRole("dialog", { name: toTrash });
      const openTrash = async () => {
        const before = moves;
        await click(toTrash);
        await expect(dialog).toBeVisible();
        expect(moves).toBe(before);
      };
      const trash = async () => {
        const before = moves;
        await openTrash();
        await click("تأكيد النقل");
        await expect(dialog).toHaveCount(0);
        await expect.poll(() => moves).toBe(before + 1);
      };
      const send = (data: unknown) =>
        page.request.post(actionUrl, { headers, data });
      // A failed save must be retryable. Age only the disposable fixture,
      // including a pre-0015 sealed file that still has no server-side link.
      const cleanup = () =>
        page.request.post(api + "/security/cleanup", { headers });
      const uploadSample = (fileId: string, body: Buffer) =>
        page.request.put(api + "/files/sealed/" + fileId, {
          headers: {
            ...headers,
            "X-Oscar-Item": id,
            "Content-Type": "application/octet-stream",
          },
          data: body,
        });
      const failed = randomUUID(),
        orphan = randomUUID();
      expect(
        (await uploadSample(failed, Buffer.from("invalid"))).status(),
      ).toBe(422);
      await expect(readFile(path(failed))).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect((await uploadSample(orphan, sealed)).status()).toBe(201);
      expect(
        (
          await page.request.post(api, {
            headers,
            data: {
              doc: previous,
              request: randomUUID(),
              revision: 0,
              links: { before: [], after: [orphan], discard: [] },
            },
          })
        ).status(),
      ).toBe(409);
      expect((await cleanup()).ok()).toBe(true);
      expect((await readFile(path(orphan))).equals(sealed)).toBe(true);
      const age = (fileId: string) =>
        isolated.db.withSession(async (_, c) => {
          await c.execute(
            "UPDATE vault_files SET created_at=UTC_TIMESTAMP(6)-INTERVAL 2 DAY WHERE file_id=?",
            [fileId],
          );
        });
      await age(orphan);
      await age(oldFile);
      expect(
        (
          await page.request.post(api + "/security/cleanup", {
            headers: { Origin: origin, "X-Oscar": "1" },
          })
        ).status(),
      ).toBe(412);
      expect((await readFile(path(orphan))).equals(sealed)).toBe(true);
      expect((await cleanup()).ok()).toBe(true);
      await expect(readFile(path(orphan))).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect((await readFile(path(oldFile))).equals(sealed)).toBe(true);
      const titles = page.locator(".v-security .v-list button");
      await expect(titles).toHaveText(["عنصر"]);
      await expect(titles.locator("svg")).toHaveCount(0);
      await click("عنصر");
      await expect(page.getByPlaceholder("عنوان العنصر")).toBeFocused();
      // A suppressed browser confirmation must not make the button silently inert.
      await openTrash();
      await expect(dialog).toContainText("عنصر");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      expect(moves).toBe(0);
      // Cause a real SQL failure after the legacy link was inserted, on tmpfs only.
      await isolated.db.withSession(async (_, c) => {
        await c.query(`CREATE TRIGGER refuse_move BEFORE UPDATE ON vault_records
          FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private fixture error'`);
      });
      const refused = page.waitForResponse(actionUrl);
      await trash();
      const failure = await refused;
      expect(failure.status()).toBe(503);
      expect(failure.headers()["x-oscar-item-stage"]).toBe("write");
      await expect(page.locator(".v-outcome[role=alert]")).toContainText(
        "503 · write",
      );
      await expect(titles).toHaveText(["عنصر"]);
      await isolated.db.withSession(async (_, c) => {
        const [links] = await c.execute(
          "SELECT file_id FROM vault_sealed_links WHERE item_id=? AND phase='linked'",
          [id],
        );
        expect(links).toHaveLength(0);
        await c.query("DROP TRIGGER refuse_move");
      });
      // Trash a pre-0015 item before any edit has linked its encrypted file.
      await trash();
      await expect(titles).toHaveCount(0);
      await bin();
      await click("استعادة");
      await expect(page.getByText("السلة فارغة")).toBeVisible();
      await click("العودة إلى العناصر");
      await expect(btn(name)).toBeVisible();
      expect((await readFile(path(oldFile))).equals(sealed)).toBe(true);
      await fill("عنوان العنصر", title);
      await fill("مجلد", "أ");
      await fill("تصنيف", "ب");
      await fill("اسم الحقل", label);
      await fill("القيمة", value);
      await click("حقل");
      const second = randomUUID();
      const values = page.getByPlaceholder("القيمة");
      await values.last().fill(second);
      await click("حذف الحقل 2");
      await expect(prompt).toContainText("الحقل رقم 2");
      await expect(prompt).not.toContainText(second);
      await click("إلغاء");
      await expect(values.last()).toHaveValue(second);
      await decide("حذف الحقل 2", "إزالة الحقل");
      await expect(values).toHaveCount(1);
      await expect(values).toHaveValue(value);
      const upload = page.waitForRequest((r) =>
        r.url().startsWith(api + "/files/sealed/"),
      );
      await page.locator(".v-security input[type=file]").setInputFiles({
        name: "tmp.bin",
        mimeType: "application/octet-stream",
        buffer: bytes,
      });
      const extra = (await upload).url().split("/").pop()!;
      await btn("tmp.bin").waitFor();
      await save();
      await age(extra);
      expect((await cleanup()).ok()).toBe(true);
      await decide("حذف المرفق tmp.bin", "إغلاق");
      await expect(btn("tmp.bin")).toBeVisible();
      await decide("حذف المرفق tmp.bin", "إزالة المرفق");
      await expect(btn("tmp.bin")).toHaveCount(0);
      expect((await readFile(path(extra))).length).toBeGreaterThan(
        bytes.length,
      );
      await save();
      // Detached files are private even before physical expiry.
      expect((await readFile(path(extra))).length).toBeGreaterThan(
        bytes.length,
      );
      expect(
        (await page.request.get(api + "/files/" + extra, { headers })).status(),
      ).toBe(404);
      await isolated.db.withSession(async (_, c) => {
        await c.execute(
          "UPDATE vault_attachment_holds SET expires_at=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE file_id=?",
          [extra],
        );
      });
      expect((await cleanup()).ok()).toBe(true);
      await expect(readFile(path(extra))).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect(
        (await page.request.get(api + "/files/" + extra, { headers })).status(),
      ).toBe(404);
      expect((await send(itemAction("purge", 5))).status()).toBe(409);
      const rejected = await page.request.post(actionUrl, {
        headers: { Origin: origin, "X-Oscar": "1" },
        data: itemAction("trash", 5),
      });
      expect(rejected.status()).toBe(412);
      const list = async () =>
        (await (await page.request.get(api + "/security", { headers })).json())
          .rows;
      const [saved] = await list();
      const beforeCancel = moves;
      await openTrash();
      await click("إلغاء");
      await expect(dialog).toHaveCount(0);
      expect(moves).toBe(beforeCancel);
      await expect(btn(title)).toBeVisible();
      const moving = page.waitForRequest(actionUrl);
      await trash();
      await expect(btn(title)).toHaveCount(0);
      expect((await send((await moving).postDataJSON())).ok()).toBe(true);
      const [deleted] = await list();
      expect(deleted).toEqual({
        ...saved,
        revision: saved.revision + 1,
        trashed: true,
      });
      expect(
        (
          await page.request.post(api, {
            headers,
            data: {
              doc: deleted.doc,
              request: randomUUID(),
              revision: deleted.revision,
              links: { before: [oldFile], after: [], discard: [] },
            },
          })
        ).status(),
      ).toBe(409);
      for (const secret of [name, title, label, value])
        expect((sent.join("") + JSON.stringify(deleted)).includes(secret)).toBe(
          false,
        );
      expect((await readFile(path(oldFile))).equals(sealed)).toBe(true);
      await page.setViewportSize({ width: 375, height: 810 });
      await page.reload();
      await unlock();
      await bin();
      await expect(page.locator(".v-trash")).toContainText(title);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(375);
      const beforePurgeCancel = moves;
      await click("حذف نهائي");
      await expect(prompt).toContainText(title);
      await expect(prompt).toContainText("وجميع مرفقاته");
      await expect(prompt).toContainText("لا يمكن التراجع");
      await click("إلغاء");
      await expect(prompt).toHaveCount(0);
      expect(moves).toBe(beforePurgeCancel);
      expect((await readFile(path(oldFile))).equals(sealed)).toBe(true);
      await click("استعادة");
      await expect(page.getByText("السلة فارغة")).toBeVisible();
      expect((await send(itemAction("purge", deleted.revision))).status()).toBe(
        409,
      );
      await click("العودة إلى العناصر");
      await expect(page.getByPlaceholder("مجلد")).toHaveValue("أ");
      await expect(page.getByPlaceholder("تصنيف")).toHaveValue("ب");
      await expect(page.getByPlaceholder("اسم الحقل")).toHaveValue(label);
      await expect(page.getByPlaceholder("القيمة")).toHaveValue(value);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(375);
      const take = page.waitForEvent("download");
      await click(name);
      expect((await readFile(await (await take).path())).equals(bytes)).toBe(
        true,
      );
      await click("العودة إلى القائمة");
      await expect(page.locator(".v-security .v-detail")).toBeHidden();
      await click("عنصر جديد");
      await expect(btn(toTrash)).toHaveCount(0);
      await fill("عنوان العنصر", "يبقى");
      await save();
      const other = (await list()).find(
        (row: Stored) => row.doc.kind === "secret" && row.doc.id !== id,
      );
      expect(
        (
          await send({
            ...itemAction("trash", other.revision),
            id: other.doc.id,
            files: [oldFile],
          })
        ).status(),
      ).toBe(409);
      // A newly saved item without attachments must move and restore on mobile.
      await trash();
      await expect(titles).toHaveText([title]);
      await bin();
      await expect(page.locator(".v-trash")).toContainText("يبقى");
      await click("استعادة");
      await expect(page.getByText("السلة فارغة")).toBeVisible();
      await click("العودة إلى العناصر");
      await click("العودة إلى القائمة");
      await expect(titles).toHaveText(["يبقى", title]);
      await click(title);
      await expect(page.getByPlaceholder("عنوان العنصر")).toHaveValue(title);
      // Unsaved removals must not change the attachments on the stored item.
      await decide("حذف المرفق " + name, "إزالة المرفق");
      await openTrash();
      await expect(dialog).toContainText("ستُفقد التعديلات غير المحفوظة");
      await click("تأكيد النقل");
      await expect(btn(title)).toHaveCount(0);
      await bin();
      // Simulate inaccessible storage. Never follow the link or allow a read
      // once the purge commits. The next verified unlock retries the journal.
      const held = join(root, "held");
      await rename(path(oldFile), held);
      await symlink(held, path(oldFile));
      const beforePurge = moves;
      await click("حذف نهائي");
      await expect(prompt).toContainText(title);
      expect(moves).toBe(beforePurge);
      await click("تأكيد الحذف النهائي");
      await expect(page.getByText("السلة فارغة")).toBeVisible();
      expect(moves).toBe(beforePurge + 1);
      await expect(page.locator(".v-outcome")).toContainText("حُجب الوصول");
      expect(
        (
          await page.request.get(api + "/files/" + oldFile, { headers })
        ).status(),
      ).toBe(404);
      expect((await readFile(held)).equals(sealed)).toBe(true);
      await unlink(path(oldFile));
      await rename(held, path(oldFile));
      await page.reload();
      const sweep = page.waitForResponse(api + "/security/cleanup");
      await unlock();
      expect((await (await sweep).json()).cleanupPending).toBe(false);
      await expect(readFile(path(oldFile))).rejects.toMatchObject({
        code: "ENOENT",
      });
      expect(await list()).toEqual([
        { ...other, revision: other.revision + 2 },
      ]);
      expect(
        (
          await page.request.post(api, {
            headers,
            data: {
              revision: 0,
              request: randomUUID(),
              doc: previous,
              links: { before: [], after: [], discard: [] },
            },
          })
        ).status(),
      ).toBe(409);
      const empty = await isolated.db.withSession(
        async (_, c) =>
          (
            await c.execute(
              "SELECT 1 FROM vault_records WHERE record_key=? AND payload='{}'",
              ["secret-" + id],
            )
          )[0],
      );
      expect(empty).toHaveLength(1);

      await click("يبقى");
      await fill("عنوان العنصر", "مسودة");
      await click("العودة إلى القائمة");
      await decide("عنصر جديد", "إلغاء");
      await click("متابعة التعديل");
      await expect(page.getByPlaceholder("عنوان العنصر")).toHaveValue("مسودة");
      await click("العودة إلى القائمة");
      await decide("عنصر جديد", "تجاهل التعديلات");
      await expect(page.getByPlaceholder("عنوان العنصر")).toHaveValue("");
      await fill("عنوان العنصر", "مسودة");
      await decide("ذكرياتي", "إلغاء");
      await expect(page.getByPlaceholder("عنوان العنصر")).toHaveValue("مسودة");
      await decide("ذكرياتي", "مغادرة الخزنة");
      await expect(btn("ذكرياتي")).toHaveAttribute("aria-pressed", "true");
    },
    async ({ db }, root) => {
      await mkdir(join(root, "vault-v1"), { mode: 0o700 });
      await writeFile(join(root, "vault-v1", oldFile), sealed, { mode: 0o600 });
      await db.withSession(async (_, c) => {
        await c.execute(
          "INSERT INTO vault_files(file_id,relative_path,media,byte_count,digest) VALUES(?,?,'sealed',?,?)",
          [
            oldFile,
            "vault-v1/" + oldFile,
            sealed.length,
            createHash("sha256").update(sealed).digest("hex"),
          ],
        );
        for (const [key, doc] of [
          ["keys", legacy.keys],
          ["secret-" + id, previous],
        ] as const)
          await c.execute(
            "INSERT INTO vault_records(record_key,section_name,revision,request_key,payload) VALUES(?,'security',1,?,?)",
            [key, randomUUID(), JSON.stringify(doc)],
          );
      });
    },
  );
});

test("global search opens originals, keeps local terms offline and clears them on lock", async ({
  page,
  request,
}) => {
  await withVault(
    page,
    async ({ origin, password }) => {
      await unlockMemories(page, password);
      const endpoint = origin + "/api/search";
      const headers = { origin, "X-Oscar": "1" };
      const data = { query: "test" };
      expect((await request.post(endpoint, { headers, data })).status()).toBe(
        401,
      );
      expect((await page.request.post(endpoint, { data })).status()).toBe(403);
      expect(
        (
          await page.request.post(endpoint, {
            headers,
            data: { ...data, section: "security" },
          })
        ).status(),
      ).toBe(400);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await button("2024").click();
      await page.locator(".v-months button").first().click();
      const story = "مَشهد من إفران";
      await page.getByLabel("قصة الشهر").fill(story);
      await expect(page.locator(".v-meta [role=status]")).toHaveText(
        "تم الحفظ",
      );
      await page.keyboard.press("Control+k");
      const box = page.getByLabel("كلمة البحث");
      await expect(box).toBeFocused();
      const result = page.locator(".find-result");
      await page.getByLabel("قسم البحث").selectOption("moments");
      await page.getByLabel("سنة البحث").fill("2024");
      const response = page.waitForResponse(endpoint);
      await box.fill("افران");
      expect((await response).headers()["cache-control"]).toContain("no-store");
      await expect(result).toContainText(story);
      await result.click();
      await expect(page.getByLabel("قصة الشهر")).toHaveValue(story);
      await page.setViewportSize({ width: 360, height: 780 });
      await button("خزنتي الخاصة").click();
      const pass = randomUUID(),
        title = randomUUID(),
        secret = randomUUID();
      await page.getByPlaceholder("كلمة مرور الخزنة").fill(pass);
      await page.getByPlaceholder("تأكيد كلمة المرور").fill(pass);
      await button("إنشاء مفتاح الاسترجاع").click();
      await button("حفظت المفتاح · تفعيل الخزنة").click();
      await page.getByPlaceholder("عنوان العنصر").fill(title);
      await page.getByPlaceholder("القيمة").fill(secret);
      await button("تشفير وحفظ").click();
      await expect(page.locator(".v-detail [role=status]")).toHaveText(
        "تم الحفظ",
      );
      const leaks: string[] = [];
      page.on("request", (r) => {
        if (
          r.url() === endpoint ||
          [title, secret].some(
            (v) => r.url().includes(v) || r.postData()?.includes(v),
          )
        )
          leaks.push(r.method());
      });
      await button("البحث الشامل").click();
      await box.fill(secret);
      await expect(page.locator(".find-list")).toHaveText("لا توجد نتائج.");
      await box.fill(title);
      await expect(result).toContainText(title);
      await expect(result).not.toContainText(secret);
      expect(
        await page
          .locator("dialog.finder")
          .evaluate((d) => d.scrollWidth <= d.clientWidth),
      ).toBe(true);
      await button("عام دون الخزنة").click();
      await expect(box).toHaveValue("");
      await button("داخل الخزنة فقط").click();
      await box.fill(title);
      await result.click();
      await expect(page.getByPlaceholder("عنوان العنصر")).toHaveValue(title);
      await page.keyboard.press("Meta+k");
      await box.fill(title);
      await expect(result).toBeVisible();
      await page.clock.fastForward(301000);
      await expect(button("فتح الخزنة")).toBeVisible();
      await expect(box).toHaveCount(0);
      await expect(page.getByText(title)).toHaveCount(0);
      await button("البحث الشامل").click();
      await expect(box).toHaveValue("");
      await expect(button("داخل الخزنة فقط")).toHaveCount(0);
      expect(leaks).toEqual([]);
    },
    "current",
  );
});

test("history: story, encrypted edits, attachments and lock isolation", async ({
  page,
}) => {
  await withVault(
    page,
    async ({ password: sitePassword }) => {
      await unlockMemories(page, sitePassword);
      const btn = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const undo = btn("تراجع"),
        redo = btn("إعادة التنفيذ");
      await btn("2024").click();
      await page.locator(".v-months button").first().click();
      const story = page.getByLabel("قصة الشهر");
      await story.fill("نص تجريبي");
      await expect(page.locator(".v-meta [role=status]")).toHaveText(
        "تم الحفظ",
      );
      await undo.click();
      await expect(story).toHaveValue("");
      await redo.click();
      await expect(story).toHaveValue("نص تجريبي");
      await btn("خزنتي الخاصة").click();
      const password = randomUUID();
      await page.getByPlaceholder("كلمة مرور الخزنة").fill(password);
      await page.getByPlaceholder("تأكيد كلمة المرور").fill(password);
      await btn("إنشاء مفتاح الاسترجاع").click();
      await btn("حفظت المفتاح · تفعيل الخزنة").click();
      const title = page.getByPlaceholder("عنوان العنصر");
      await title.waitFor();
      await expect(undo).toBeDisabled();
      await title.fill("أول");
      await page.getByPlaceholder("القيمة").fill(randomUUID());
      await page.locator(".v-security input[type=file]").setInputFiles({
        name: "proof.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(randomUUID()),
      });
      await btn("proof.bin").waitFor();
      const save = async () => {
        await btn("تشفير وحفظ").click();
        await expect(page.locator(".v-detail [role=status]")).toHaveText(
          "تم الحفظ",
        );
      };
      await save();
      await undo.click();
      await expect(redo).toBeEnabled();
      await redo.click();
      await expect(title).toHaveValue("أول");
      await title.fill("ثان");
      await btn("حذف المرفق proof.bin").click();
      await btn("إزالة المرفق").click();
      await save();
      await undo.click();
      await expect(title).toHaveValue("أول");
      await expect(btn("proof.bin")).toBeVisible();
      await redo.click();
      await expect(title).toHaveValue("ثان");
      await expect(btn("proof.bin")).toHaveCount(0);
      await undo.click();
      await expect(btn("proof.bin")).toBeVisible();
      await btn("قفل الآن").click();
      await expect(redo).toBeDisabled();
      await page.getByPlaceholder("كلمة مرور الخزنة").fill(password);
      await btn("فتح الخزنة").click();
      await btn("أول").waitFor();
      await expect(undo).toBeDisabled();
      await expect(redo).toBeDisabled();
    },
    "current",
  );
});

test("MOMENTS adaptive album, lost acknowledgements, crops, bins and PDF references", async ({
  page,
  request,
}) => {
  await withVault(
    page,
    async ({ api, origin, password }) => {
      test.setTimeout(210000);
      const mem = await unlockMemories(page, password);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const btn = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const gallery = page.locator(".ma-album");
      const tiles = gallery.locator(".ma-tile");
      const input = gallery.locator('input[type="file"]');
      const month = page.locator(".v-months button");
      const url = api + "/albums/2024/1";
      const row = async () =>
        (await page.request.get(url, { headers: mem.headers })).json();
      const headers = { origin, "X-Oscar": "1", ...mem.headers };
      const search = async () =>
        (
          await page.request.post(origin + "/api/search", {
            headers,
            data: { section: "moments", query: "الميناء", year: 2024 },
          })
        ).json();
      const january = async () => {
        await btn("2024").click();
        await month.first().click();
        await expect(gallery).toBeVisible();
      };
      await january();
      expect((await request.get(url)).status()).toBe(401);
      await expect(gallery.locator(".ma-empty")).toBeVisible();
      const make = async (n: number) =>
        (
          await page.evaluate(
            (n) =>
              Array.from({ length: n }, (_, i) => {
                const c = document.createElement("canvas");
                c.width = [72, 130, 96][i % 3]!;
                c.height = 96;
                const ctx = c.getContext("2d")!;
                ctx.fillStyle = "hsl(" + i * 41 + " 45% 44%)";
                ctx.fillRect(0, 0, c.width, c.height);
                ctx.fillStyle = "white";
                ctx.fillText(String(i), 10, 40);
                return c.toDataURL().split(",")[1]!;
              }),
            n,
          )
        ).map((data, i) => ({
          name: i + ".png",
          mimeType: "image/png",
          buffer: Buffer.from(data, "base64"),
        }));
      const files = await make(4);
      let lost = "";
      await page.route(
        "**/api/vault/files/png/*",
        async (route) => {
          const result = await route.fetch();
          expect(result.status()).toBe(201);
          lost = route.request().url().split("/").at(-1)!;
          await route.abort("internetdisconnected");
        },
        { times: 1 },
      );
      await input.setInputFiles(files.slice(0, 3));
      await expect(tiles).toHaveCount(2);
      expect(
        (
          await page.request.get(api + "/files/" + lost, {
            headers: mem.headers,
          })
        ).status(),
      ).toBe(404);
      await btn("إعادة المحاولة").click();
      await expect(tiles).toHaveCount(3);
      await expect(gallery.locator("progress")).toBeHidden();
      await input.setInputFiles(files[0]!);
      await expect(btn("إضافة صور")).toBeEnabled();
      await expect(tiles).toHaveCount(3);
      await expect(gallery.getByText(/الصور المكرّرة/)).toBeVisible();
      const initial = await row();
      expect(initial.doc.photos[2].id).toBe(lost);
      expect(
        await (
          await page.request.get(api + "/files/" + lost, {
            headers: mem.headers,
          })
        ).body(),
      ).toEqual(files[0]!.buffer);
      await tiles.first().click();
      await page.getByLabel("الوصف", { exact: true }).fill("الميناء");
      await page.getByLabel("التاريخ", { exact: true }).fill("2024-01-12");
      await page.getByLabel("الترتيب", { exact: true }).fill("2");
      await btn("صورة مميزة").click();
      const ranges = page.locator(".ma-editor input[type=range]");
      await ranges.nth(0).fill("2");
      await ranges.nth(1).fill("0.3");
      await ranges.nth(2).fill("0.8");
      await btn("حفظ التعديلات").click();
      await expect(tiles.nth(1).locator(".ma-star")).toBeVisible();
      expect(await search()).toHaveLength(1);
      expect((await row()).doc.photos[1].crops.smart).toEqual({
        zoom: 2,
        x: 0.3,
        y: 0.8,
      });
      expect(
        (
          await page.request.post(api + "/albums", {
            headers,
            data: { ...initial, dates: undefined, request: randomUUID() },
          })
        ).status(),
      ).toBe(409);
      for (const mode of ["شبكي", "متدرّج", "مجلة", "يوميات"]) {
        await btn(mode).click();
        await expect(btn(mode)).toHaveAttribute("aria-pressed", "true");
        await expect(tiles).toHaveCount(3);
      }
      await expect(gallery.getByText("الميناء")).toBeVisible();
      await btn("الوصف").click();
      await expect(gallery.getByText("الميناء")).toHaveCount(0);
      await month.nth(1).click();
      await expect(gallery.locator(".ma-empty")).toBeVisible();
      await expect(btn("ذكي")).toHaveAttribute("aria-pressed", "true");
      await btn("شبكي").click();
      await expect(btn("شبكي")).toHaveAttribute("aria-pressed", "true");
      await btn("2025").click();
      await expect(btn("ذكي")).toHaveAttribute("aria-pressed", "true");
      await page.reload();
      await mem.open();
      Object.assign(headers, mem.headers);
      await january();
      await expect(btn("يوميات")).toHaveAttribute("aria-pressed", "true");
      await btn("ذكي").click();
      await expect(tiles.nth(1).locator("img")).toHaveCSS(
        "transform",
        "matrix(2, 0, 0, 2, 0, 0)",
      );
      await tiles.nth(1).click();
      await btn("إخفاء من الكولاج").click();
      await expect(tiles).toHaveCount(2);
      await btn("تراجع").click();
      await expect(tiles).toHaveCount(3);
      await btn("إعادة التنفيذ").click();
      await expect(tiles).toHaveCount(2);
      await btn("المخفية 1").click();
      await tiles.first().click();
      await btn("إظهار في الكولاج").click();
      await expect(tiles).toHaveCount(0);
      await btn("الكولاج").click();
      await expect(tiles).toHaveCount(3);
      const all = async () => {
        await btn("تحديد").click();
        await gallery.getByRole("button", { name: /تحديد الكل/ }).click();
      };
      await all();
      await btn("نقل إلى السلة").click();
      await btn("تأكيد النقل").click();
      await expect(tiles).toHaveCount(0);
      expect(await search()).toHaveLength(0);
      await btn("السلة 3").click();
      await expect(tiles).toHaveCount(3);
      await tiles.first().click();
      await btn("استرجاع").click();
      await expect(tiles).toHaveCount(2);
      await tiles.last().click();
      await btn("حذف نهائي").click();
      await btn("تأكيد الحذف النهائي").click();
      await expect(tiles).toHaveCount(1);
      expect(
        (
          await page.request.get(api + "/files/" + lost, {
            headers: mem.headers,
          })
        ).status(),
      ).toBe(404);
      await all();
      await btn("استرجاع").click();
      await expect(tiles).toHaveCount(0);
      await btn("الكولاج").click();
      await expect(tiles).toHaveCount(2);
      await tiles.last().click();
      await btn("نقل إلى السلة").click();
      await btn("تأكيد النقل").click();
      await expect(tiles).toHaveCount(1);
      await page.getByLabel("قصة الشهر").fill("نص مستقل");
      await page.locator(".ma-pdf summary").click();
      await page
        .locator(".v-collage input[type=file]")
        .setInputFiles(files[3]!);
      await expect(page.locator(".v-layer img")).toBeVisible();
      await expect(page.locator(".v-meta [role=status]")).toHaveText(
        "تم الحفظ",
      );
      const book = async () =>
        (
          await (
            await page.request.get(api + "/moments", { headers: mem.headers })
          ).json()
        ).rows[0].doc;
      const previous = await book();
      await tiles.last().click();
      await btn("نقل إلى السلة").click();
      await btn("تأكيد النقل").click();
      await expect(tiles).toHaveCount(1);
      await btn("السلة 2").click();
      await tiles.last().click();
      await btn("حذف نهائي").click();
      await btn("تأكيد الحذف النهائي").click();
      await expect(tiles).toHaveCount(1);
      expect(await book()).toEqual(previous);
      expect(
        (
          await page.request.get(api + "/files/" + previous.photos[0].id, {
            headers: mem.headers,
          })
        ).status(),
      ).toBe(200);
      await page.reload();
      await mem.open();
      Object.assign(headers, mem.headers);
      await january();
      await expect(tiles).toHaveCount(1);
      await page.context().setOffline(true);
      await input.setInputFiles(files[3]!);
      await expect(btn("إعادة المحاولة")).toBeVisible();
      await page.context().setOffline(false);
      await btn("إعادة المحاولة").click();
      await expect(tiles).toHaveCount(2);
      await tiles.first().dragTo(tiles.last());
      await expect(tiles.first()).toHaveAttribute("aria-label", "خيارات 3.png");
      await tiles.first().click();
      await page.getByLabel("الوصف", { exact: true }).fill("الميناء");
      await btn("حفظ التعديلات").click();
      await expect(gallery.locator("dialog")).toHaveCount(0);
      await month.nth(1).click();
      await btn("البحث الشامل").click();
      await page.getByLabel("كلمة البحث").fill("الميناء");
      await page.locator(".find-result").click();
      await expect(gallery.locator("dialog")).toBeVisible();
      await expect(page.getByLabel("الوصف", { exact: true })).toHaveValue(
        "الميناء",
      );
      await btn("إعادة ضبط").click();
      await expect(ranges.first()).toHaveValue("1");
      await btn("عرض الأصل").click();
      await expect(gallery.locator(".v-original img")).toBeVisible();
      await btn("إغلاق").click();
      await all();
      await btn("نقل إلى السلة").click();
      await btn("تأكيد النقل").click();
      await btn("السلة 3").click();
      await all();
      await btn("حذف نهائي").click();
      await btn("تأكيد الحذف النهائي").click();
      await expect(gallery.getByText("السلة فارغة")).toBeVisible();
      expect((await row()).doc.photos).toEqual([]);
      expect(errors).toEqual([]);
    },
    "current",
  );
});

test("MOMENTS responsive layouts and lazy delivery for 200 photos", async ({
  page,
}) => {
  await withVault(
    page,
    async ({ api, password }) => {
      test.setTimeout(630000);
      const mem = await unlockMemories(page, password);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const requests = new Set<string>();
      page.on("request", (req) => {
        if (req.method() === "GET" && req.url().startsWith(api + "/files/"))
          requests.add(req.url().split("/").at(-1)!);
      });
      const gallery = page.locator(".ma-album");
      const tiles = gallery.locator(".ma-tile");
      const input = gallery.locator('input[type="file"]');
      await page.getByRole("button", { name: "2024", exact: true }).click();
      await page.locator(".v-months button").first().click();
      const samples = process.env.MOMENTS_SAMPLES;
      const preview = process.env.OSCAR_PREVIEWS;
      if (samples && preview) {
        await input.setInputFiles(
          [
            "01.jpg",
            "02.png",
            "03.jpg",
            "04.webp",
            "05.png",
            "06.jpg",
            "07.png",
            "08.jpg",
          ].map((n) => join(samples, n)),
        );
        await expect(tiles).toHaveCount(8, { timeout: 60000 });
        for (const [name, index, width] of [
          ["smart", 0, 1440],
          ["phone", 0, 390],
          ["editorial", 3, 1280],
          ["tablet", 2, 820],
        ] as const) {
          await page.setViewportSize({
            width,
            height: name === "editorial" ? 2200 : 1100,
          });
          const button = gallery.locator(".ma-modes button").nth(index);
          await button.click();
          await expect(button).toHaveAttribute("aria-pressed", "true");
          await gallery.evaluate(async (el) => {
            await document.fonts.ready;
            await new Promise(requestAnimationFrame);
            await Promise.all(
              [...el.querySelectorAll("img")].map((img) => {
                img.loading = "eager";
                return img.decode();
              }),
            );
          });
          await gallery.screenshot({
            path: join(preview, name + ".png"),
            animations: "disabled",
          });
        }
        await page.locator(".v-months button").nth(1).click();
        await expect(gallery.locator(".ma-empty")).toBeVisible();
        requests.clear();
      }
      await page.setViewportSize({ width: 390, height: 820 });
      await input.evaluate((el) => {
        const data = new DataTransfer();
        for (let i = 0; i < 200; i++) {
          const canvas = document.createElement("canvas");
          canvas.width = [48, 96, 144][i % 3]!;
          canvas.height = 96;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "rgb(" + i + ",108,68)";
          ctx.fillRect(0, 0, canvas.width, 96);
          const raw = atob(canvas.toDataURL().split(",")[1]!);
          data.items.add(
            new File(
              [Uint8Array.from(raw, (c) => c.charCodeAt(0))],
              i + ".png",
              { type: "image/png" },
            ),
          );
        }
        (el as HTMLInputElement).files = data.files;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await expect(gallery.locator("progress")).toBeVisible();
      await expect(tiles).toHaveCount(200, { timeout: 510000 });
      const data = await (
        await page.request.get(
          api + "/albums/2024/" + (samples && preview ? 2 : 1),
          { headers: mem.headers },
        )
      ).json();
      expect(
        data.doc.photos.some((p: { id: string }) => requests.has(p.id)),
      ).toBe(false);
      expect(requests.size).toBeLessThan(200);
      for (const width of [360, 768, 1440]) {
        await page.setViewportSize({ width, height: 860 });
        for (const button of await gallery.locator(".ma-modes button").all()) {
          await button.click();
          await expect(button).toHaveAttribute("aria-pressed", "true");
          expect(
            await tiles.evaluateAll((nodes) => {
              const rects = nodes.map((node) => node.getBoundingClientRect());
              const wall = nodes[0]!.parentElement!.getBoundingClientRect();
              return (
                rects.length === 200 &&
                rects.every(
                  (a, i) =>
                    a.left >= wall.left - 1 &&
                    a.right <= wall.right + 1 &&
                    a.bottom <= wall.bottom + 1 &&
                    a.width > 0 &&
                    a.height > 0 &&
                    !rects.some(
                      (b, j) =>
                        j < i &&
                        a.left < b.right &&
                        a.right > b.left &&
                        a.top < b.bottom &&
                        a.bottom > b.top,
                    ),
                )
              );
            }),
          ).toBe(true);
        }
      }
      expect(errors).toEqual([]);
    },
    "current",
  );
});

async function preview(page: Page, name: string) {
  for (const width of [375, 1366]) {
    await page.setViewportSize({ width, height: 940 });
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (process.env.OSCAR_PREVIEWS)
      await page.screenshot({
        path: join(process.env.OSCAR_PREVIEWS, name + "-" + width + ".png"),
        animations: "disabled",
      });
  }
}

test("private space: four tabs, direct vault, retry, manual timeline, search and undo without annual writes", async ({
  page,
}) => {
  const bundle = /\/assets\/Vault-.*\.js/;
  await page.route(bundle, (r) => r.abort());
  await withVault(
    page,
    async ({ origin, isolated }) => {
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.name));
      await expect(button("إعادة المحاولة")).toBeVisible();
      await page.unroute(bundle);
      await button("إعادة المحاولة").click();
      await expect(page.locator(".v-tabs button")).toHaveCount(4);
      await expect(
        page.locator(".memory-gate [name=moments-current]"),
      ).toHaveAttribute("type", "password");
      await preview(page, "setup");
      await page.route("**/api/vault/security/keys", (r) => r.abort(), {
        times: 1,
      });
      await button("خزنتي الخاصة").click();
      await button("إعادة المحاولة").click();
      await expect(page.locator(".v-lock")).toBeVisible();
      await preview(page, "vault");
      await button("بنك أفكاري").click();
      await page.getByPlaceholder("فكرة جديدة…").waitFor();
      await button("خزنتي الخاصة").click();
      await expect(page.locator(".v-lock")).toBeVisible();
      await page.goto(origin + "/#settings");
      await page.locator(".memory-settings").waitFor();
      await page.goto(origin + "/#vault/security");
      await expect(page.locator(".v-lock")).toBeVisible();
      const goal = randomUUID();
      await isolated.db.withSession(async (_, c) => {
        await c.execute(
          "INSERT INTO annual_changes(year_number,request_key,payload_hash) VALUES(2027,?,?)",
          [randomUUID(), "a".repeat(64)],
        );
        await c.execute(
          "INSERT INTO annual_entries(change_id,entity_key,entry_type,details,removed) VALUES(LAST_INSERT_ID(),?,'goal',?,0)",
          [
            goal,
            JSON.stringify({
              mode: "steps",
              area: "business",
              name: "تطوير مشروعي",
            }),
          ],
        );
      });
      await button("إنجازاتي").click();
      await page.setViewportSize({ width: 375, height: 940 });
      await page.locator(".ac-years").getByText("2027").click();
      const add = async (
        title: string,
        day: string,
        cat: string,
        description: string,
        important = false,
      ) => {
        await button("تسجيل إنجاز").click();
        await page.getByLabel("عنوان الإنجاز").fill(title);
        await page.getByLabel("تاريخ الإنجاز").fill(day);
        await page
          .getByRole("combobox", { name: "التصنيف", exact: true })
          .selectOption(cat);
        await page.getByLabel("الوصف (اختياري)").fill(description);
        if (important) await button("إنجاز مهم").click();
        await button("حفظ الإنجاز").click();
        await expect(page.getByRole("heading", { name: title })).toBeVisible();
      };
      const first = "الحصول على بطاقة بنكية";
      await add(first, "2027-01-01", "مالي", "أول خطوة لتنظيم معاملاتي.", true);
      await add("إتمام أول سباق", "2027-03-03", "صحي", "قطعت خمسة كيلومترات.");
      await add(
        "إطلاق مشروعي الأول",
        "2027-03-18",
        "مهني",
        "من فكرة على الورق إلى أول عميل.",
        true,
      );
      await button("تعديل إطلاق مشروعي الأول").click();
      await page
        .getByRole("combobox", { name: "الهدف السنوي", exact: true })
        .selectOption(goal);
      await button("حفظ الإنجاز").click();
      await expect(page.locator(".ac-card").first()).toContainText(
        "تطوير مشروعي",
      );
      await expect(page.locator(".ac-month")).toHaveCount(2);
      await expect(page.locator(".ac-head b").first()).toHaveText("3");
      await page.evaluate(() => window.scrollTo(0, 0));
      await preview(page, "achievements");
      await button("تعديل " + first).click();
      await page.getByLabel("عنوان الإنجاز").fill("بطاقتي البنكية");
      const png = await page.locator(".ac-form").screenshot();
      await page.locator(".ac-form input[type=file]").setInputFiles({
        name: "test.png",
        mimeType: "image/png",
        buffer: png,
      });
      await expect(page.locator(".ac-preview img")).toBeVisible();
      await button("حفظ الإنجاز").click();
      await expect(page.locator(".ac-photos img")).toHaveJSProperty(
        "complete",
        true,
      );
      await page.reload();
      await page.locator(".ac-years").getByText("2027").click();
      await expect(page.locator(".ac-photos img")).toBeVisible();
      const search = async () =>
        (
          await page.request.post(origin + "/api/search", {
            headers: { origin, "X-Oscar": "1" },
            data: { query: "بطاقتي", section: "achievements", year: 2027 },
          })
        ).json();
      expect(await search()).toHaveLength(1);
      await button("حذف بطاقتي البنكية").click();
      await button("تأكيد الحذف").click();
      await expect(page.locator(".ac-card")).toHaveCount(2);
      expect(await search()).toEqual([]);
      await button("تراجع").click();
      await expect(page.locator(".ac-card")).toHaveCount(3);
      await button("إعادة التنفيذ").click();
      await expect(page.locator(".ac-card")).toHaveCount(2);
      await page.locator(".ac-years").getByText("2030").click();
      await expect(button("تسجيل إنجاز")).toBeDisabled();
      expect(
        await isolated.db.withSession(
          async (_, c) => (await c.query("SELECT id FROM annual_changes"))[0],
        ),
      ).toHaveLength(1);
      expect(errors).toEqual([]);
    },
    "current",
    new Date("2027-04-15T10:00:00Z"),
  );
});

test("MOMENTS server lease protects records, media, albums and search; change, recovery, throttle and sign-out", async ({
  page,
  request,
}) => {
  await withVault(
    page,
    async ({ api, origin, password, isolated }) => {
      test.setTimeout(210000);
      const headers = { origin, "X-Oscar": "1" };
      const gate = api + "/moments-lock";
      const post = (data: unknown) =>
        page.request.post(gate, { headers, data });
      const code = () => String(randomInt(1000, 10000));
      const codes = new Set<string>();
      while (codes.size < 5) codes.add(code());
      const [owner, first, next, recovered, wrong] = [...codes] as [
        string,
        string,
        string,
        string,
        string,
      ];
      expect(
        (
          await request.post(gate, {
            headers,
            data: { action: "open", pin: wrong },
          })
        ).status(),
      ).toBe(401);
      expect((await page.request.get(api + "/moments")).status()).toBe(403);
      const setup = await page.request.post(origin + "/api/auth", {
        headers,
        data: {
          action: "setup",
          current: password,
          pin: owner,
          words: [randomUUID()],
          answer: "04/2004",
        },
      });
      expect(setup.status()).toBe(200);
      await page.reload();
      const setPIN = async (
        current: string,
        value: string,
        settings = false,
      ) => {
        const form = page.locator(
          settings ? ".memory-settings" : ".memory-gate",
        );
        await form.locator("[name=moments-current]").fill(current);
        await form.locator("[name=moments-pin]").fill(value);
        await form.locator("[name=moments-confirm]").fill(value);
        await form.getByText("حفظ رمز الذكريات", { exact: true }).click();
        await expect(form.getByRole("status")).toContainText("تم حفظ");
      };
      await setPIN(owner, first);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const open = async (pin: string) => {
        const gate = page.locator(".memory-gate");
        await gate.getByText("فتح الذكريات", { exact: true }).waitFor();
        await gate.locator("[name=moments-pin]").fill(pin);
        const pending = page.waitForRequest((r) =>
          r.url().includes("/api/vault/moments?"),
        );
        await button("فتح الذكريات").click();
        const value = (await (await pending).headerValue("X-Oscar-Moments"))!;
        await page.getByLabel("قصة الشهر").waitFor();
        return { ...headers, "X-Oscar-Moments": value };
      };
      const grant = await open(first);
      const text = "سجل محمي";
      await page.getByLabel("قصة الشهر").fill(text);
      const png = await page.locator(".v-books").screenshot();
      await page.locator(".ma-pdf summary").click();
      await page.locator(".v-collage input[type=file]").setInputFiles({
        name: "memory.png",
        mimeType: "image/png",
        buffer: png,
      });
      await page.locator(".v-layer img").waitFor();
      await expect(page.locator(".v-meta [role=status]")).toHaveText(
        "تم الحفظ",
      );
      const read = async () =>
        (await page.request.get(api + "/moments", { headers: grant })).json();
      const { doc, revision } = (await read()).rows[0];
      const pic = doc.photos[0];
      await button("بنك أفكاري").click();
      await expect
        .poll(async () =>
          (
            await page.request.get(api + "/moments", { headers: grant })
          ).status(),
        )
        .toBe(403);
      for (const path of [
        "/moments",
        "/albums",
        "/albums/2027/1",
        ...[pic.id, pic.thumb, pic.preview].map((id) => "/files/" + id),
      ]) {
        expect((await page.request.get(api + path)).status()).toBe(403);
      }
      expect(
        (
          await page.request.post(api, {
            headers,
            data: { request: randomUUID(), doc, revision },
          })
        ).status(),
      ).toBe(403);
      const forged = {
        kind: "achievement",
        id: randomUUID(),
        day: "2027-01-01",
        title: "خاص",
        category: "شخصي",
        description: "",
        important: false,
        pictures: [pic],
      };
      expect(
        (
          await page.request.post(api, {
            headers,
            data: { request: randomUUID(), doc: forged, revision: 0 },
          })
        ).status(),
      ).toBe(403);
      expect(
        await (
          await page.request.post(origin + "/api/search", {
            headers,
            data: { query: text },
          })
        ).json(),
      ).toEqual([]);
      await button("ذكرياتي").click();
      await expect(button("فتح الذكريات")).toBeVisible();
      await preview(page, "locked");
      const attempt = (pin: string) => post({ action: "open", pin });
      for (let i = 0; i < 4; i++)
        expect((await attempt(wrong)).status()).toBe(403);
      const blocked = await post({
        action: "change",
        current: wrong,
        pin: next,
        confirm: next,
      });
      expect(blocked.status()).toBe(429);
      expect(blocked.headers()["retry-after"]).toBe("300");
      const until = () =>
        isolated.db.withSession(
          async (_, c) =>
            (await c.query("SELECT retry_ms FROM moments_lock"))[0],
        );
      const deadline = await until();
      expect((await attempt(first)).status()).toBe(429);
      expect(await until()).toEqual(deadline);
      await isolated.db.withSession(async (_, c) => {
        await c.execute("UPDATE moments_lock SET retry_ms=0");
      });
      const session = async (pin: string) => ({
        ...headers,
        "X-Oscar-Moments": (await (await attempt(pin)).json()).grant,
      });
      const before = await session(first);
      await page.goto(origin + "/#settings");
      await setPIN(first, next, true);
      expect(
        (
          await page.request.get(api + "/moments", { headers: before })
        ).status(),
      ).toBe(403);
      expect((await attempt(first)).status()).toBe(403);
      const second = await session(next);
      await page.goto(origin + "/#vault/moments");
      await button("نسيت رمز الدخول؟").click();
      expect(
        (
          await post({
            action: "reset",
            current: wrong,
            pin: recovered,
            confirm: recovered,
          })
        ).status(),
      ).toBe(403);
      await setPIN(owner, recovered);
      expect(
        (
          await page.request.get(api + "/moments", { headers: second })
        ).status(),
      ).toBe(403);
      expect((await attempt(next)).status()).toBe(403);
      const restored = await open(recovered);
      await expect(page.getByLabel("قصة الشهر")).toHaveValue(text);
      expect(
        await (
          await page.request.get(api + "/files/" + pic.id, {
            headers: restored,
          })
        ).body(),
      ).toEqual(png);
      expect(
        (
          await page.request.post(origin + "/api/logout", { headers, data: {} })
        ).status(),
      ).toBe(204);
      expect(
        (
          await page.request.get(api + "/moments", { headers: restored })
        ).status(),
      ).toBe(401);
    },
    "current",
    new Date("2027-04-15T10:00Z"),
  );
});
