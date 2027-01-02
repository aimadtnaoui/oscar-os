import { test, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createApp } from "../../server/src/app";
import { hashPassword } from "../../server/src/owner/password";
import {
  readMigrations,
  runMigrations,
} from "../../server/src/database/migrations";
import { closeBrowserServer, isolatedDatabase, engines } from "../isolated";

test("signs in the owner, persists settings on another device and preserves past years", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const isolated = await isolatedDatabase(engines[0]!.image);
  const password = randomBytes(20).toString("hex");
  const access = {
    database: isolated.db,
    hash: await hashPassword(password),
    origin: "",
  };
  const server = createApp("dist/client", isolated.db.ready, access).listen(
    0,
    "127.0.0.1",
  );
  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error();
    access.origin = "http://127.0.0.1:" + addr.port;
    const count = (await readMigrations("database/migrations")).length;
    expect(await runMigrations(isolated.db, "database/migrations")).toBe(count);
    expect(await isolated.bootstrap()).toBe(count);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto(access.origin);
    const field = page.locator("#password");
    await field.fill("incorrect");
    await field.press("Enter");
    await expect(page.getByRole("alert")).toContainText("غير صحيحة");
    await field.fill(password);
    await field.press("Enter");
    const year = page.getByRole("button", { name: /اختيار السنة/ });
    await expect(year).toContainText("2027");
    await year.click();
    await page.getByRole("button", { name: "إضافة سنة 2028" }).click();
    await expect(year).toContainText("2028");
    await expect(page.locator("progress")).toHaveAttribute("max", "366");
    await page.getByRole("link", { name: "الإعدادات" }).click();
    await page.getByLabel("عملة العرض").selectOption("EUR");
    await expect(page.getByLabel("عملة العرض")).toHaveValue("EUR");
    await expect(page.getByText(/بالدرهم المغربي دون تحويل/)).toBeVisible();
    await page.getByLabel("المنطقة الزمنية").selectOption("UTC");
    await expect(page.getByLabel("المنطقة الزمنية")).toHaveValue("UTC");
    await page.getByLabel("تنسيق الساعة").selectOption("12");
    await expect(page.getByLabel("تنسيق الساعة")).toHaveValue("12");
    await expect(page.getByText("تم الحفظ")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("تنسيق الساعة")).toHaveValue("12");
    expect(await runMigrations(isolated.db, "database/migrations", true)).toBe(
      0,
    );

    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    try {
      await mobile.goto(access.origin + "/#settings");
      await expect(mobile.locator("nav")).toHaveCount(0);
      // The first login creates the owner row but must not enable PIN mode.
      const legacy = mobile.getByLabel("كلمة المرور", { exact: true });
      await expect(legacy).toBeEnabled();
      await legacy.fill(password);
      await mobile.locator("button[type=submit]").click();
      await expect(mobile.getByLabel("عملة العرض")).toHaveValue("EUR");
      await expect(mobile.getByLabel("المنطقة الزمنية")).toHaveValue("UTC");
      for (const width of [320, 360, 390, 768, 800, 1024, 1440, 1920]) {
        await mobile.setViewportSize({ width, height: 760 });
        const links = mobile.getByRole("navigation").getByRole("link");
        await expect(links).toHaveCount(width <= 880 ? 6 : 7);
        await expect(mobile.locator(".undo-pair button")).toHaveCount(2);
        for (const arrow of await mobile.locator(".undo-pair button").all())
          await expect(arrow).toBeVisible();
        await expect(mobile.locator('nav a[href="#evolution"]')).toHaveCount(1);
        const targets = await links.all();
        if (width <= 880)
          targets.push(mobile.getByRole("link", { name: "الإعدادات" }));
        for (const link of targets) {
          await link.click();
          await expect(mobile.locator("h1")).toHaveText(
            (await link.getAttribute("aria-label"))!,
          );
          expect(
            await mobile.evaluate(() => document.documentElement.scrollWidth),
          ).toBe(width);
        }
      }
      await mobile.getByRole("button", { name: /اختيار السنة/ }).click();
      await mobile.getByRole("button", { name: "2027", exact: true }).click();
      await expect(
        mobile.getByRole("button", { name: /اختيار السنة/ }),
      ).toContainText("2027");
      await page.reload();
      await expect(year).toContainText("2027");
      await year.click();
      await expect(
        page.getByRole("button", { name: "2028", exact: true }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await mobile.setViewportSize({ width: 390, height: 844 });
      await mobile.getByRole("button", { name: "تسجيل الخروج" }).click();
      await mobile.locator("#password").waitFor();
      await mobile.reload();
      await expect(mobile.locator("#password")).toBeVisible();
      await expect(mobile.getByRole("navigation")).toHaveCount(0);
      await expect(page.getByRole("navigation")).toBeVisible();
    } finally {
      await mobile.close();
    }
  } finally {
    await closeBrowserServer(server);
    await isolated.close();
  }
});
