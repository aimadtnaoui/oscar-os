import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { createApp } from "../../server/src/app";
import { hashPassword } from "../../server/src/owner/password";
import { closeBrowserServer, engines, isolatedDatabase } from "../isolated";
import { snapshot, shift } from "../../shared/discipline";

test("records and corrects discipline across the dashboard, calendar and mobile editor", async ({
  page,
}) => {
  test.setTimeout(180000);
  const isolated = await isolatedDatabase(
    engines.find((e) => e.version === "12.3.4")!.image,
  );
  const password = randomBytes(24).toString("hex");
  let day = "2027-01-11";
  const access = {
    database: isolated.db,
    hash: await hashPassword(password),
    origin: "",
    clock: () => new Date(day + "T09:30Z"),
  };
  const server = createApp("dist/client", isolated.db.ready, access).listen(
    0,
    "127.0.0.1",
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const capture = async (name: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (process.env.OSCAR_PREVIEWS)
      await page.screenshot({
        path: join(process.env.OSCAR_PREVIEWS, name + ".png"),
        animations: "disabled",
      });
  };
  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error();
    access.origin = "http://127.0.0.1:" + addr.port;
    await isolated.bootstrap();
    await page.clock.setFixedTime(new Date("2027-01-20T09:30Z"));
    await page.goto(access.origin);
    await page.locator("#password").fill(password);
    await page.locator("#password").press("Enter");
    await page.locator(".discipline-overview").waitFor();
    day = "2027-01-20";
    const post = async (data: unknown) => {
      const r = await page.request.post(access.origin + "/api/discipline", {
        data,
        headers: { origin: access.origin, "x-oscar": "1" },
      });
      expect(r.status()).toBe(200);
      return snapshot.parse(await r.json());
    };
    let journal = await post({ year: 2027 });
    for (let i = 1; i <= 9; i++) {
      for (const [index, h] of journal.habits.entries()) {
        if ((index + i) % 4 === 0) continue;
        journal = await post({
          year: 2027,
          today: day,
          revision: journal.revision,
          change: { kind: "mark", id: h.id, day: shift(day, -i), done: true },
        });
      }
    }
    await page.locator(".discipline-overview a").click();
    const marks = page.locator(".mark");
    await expect(marks).toHaveCount(5);
    for (const i of [0, 1, 3]) {
      await marks.nth(i).click();
      await expect(marks.nth(i)).toHaveAttribute("aria-pressed", "true");
    }
    await expect(page.locator(".completion bdi")).toHaveText("60%");
    await page.reload();
    await expect(page.locator(".completion bdi")).toHaveText("60%");
    await capture("desktop", 1440, 900);
    await capture("mobile", 390, 844);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await page.getByLabel("خيارات الصلاة").click();
    await button("تقويم الصلاة").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await capture("calendar", 390, 844);
    const past = dialog.locator('[data-state="missed"]').first();
    const previous = await dialog.locator('[data-state="done"]').count();
    await past.click();
    await expect(dialog.locator('[data-state="done"]')).toHaveCount(
      previous + 1,
    );
    await button("الشهر التالي").click();
    await expect(dialog.locator(".month-grid button:enabled")).toHaveCount(0);
    await button("إغلاق").click();
    await page.locator("nav a").first().click();
    await expect(
      page.locator(".discipline-overview .completion bdi").first(),
    ).toHaveText("60%");
    await capture("dashboard", 1440, 900);
    await page.locator(".discipline-overview a").click();
    await page.setViewportSize({ width: 320, height: 700 });
    await button("إضافة عادة").click();
    await page.getByLabel("اسم العادة").fill("اختبار");
    await button("الاثنين").click();
    await button("حفظ العادة").click();
    await expect(marks).toHaveCount(6);
    await page.getByLabel("خيارات اختبار").click();
    await button("تعديل اختبار").click();
    await page.getByLabel("اسم العادة").fill("تجربة");
    await button("حفظ التعديلات").click();
    await page.getByLabel("خيارات تجربة").click();
    await button("تعديل تجربة").click();
    await button("حذف العادة").click();
    await button("تأكيد الحذف").click();
    await expect(page.getByText("آخر يوم")).toBeVisible();
    await expect(marks).toHaveCount(6);
    day = "2027-01-21";
    await page.reload();
    await expect(marks).toHaveCount(5);
    await page.locator(".week button[aria-pressed]").nth(2).click();
    await expect(marks).toHaveCount(6);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    expect(errors).toEqual([]);
  } finally {
    await closeBrowserServer(server);
    await isolated.close();
  }
});
