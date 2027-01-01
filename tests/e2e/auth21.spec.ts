import { expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { test } from "./annual-fixture";

test("OSCAR-21 setup, leading zero, lock, trusted recovery and login on a narrow screen", async ({
  page,
  annual: { ownerPassword, origin },
}) => {
  const old = process.env.AUTH_PEPPER;
  process.env.AUTH_PEPPER = randomBytes(32).toString("hex");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name: string) => page.locator('[name="' + name + '"]');
  const setPin = async (value: string) => {
    await field("pin").fill(value);
    await field("confirm").fill(value);
  };
  try {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(origin + "/#settings");
    await page.reload();
    await click("إعداد رمز الدخول والاسترداد");
    await field("current").fill(ownerPassword);
    await setPin("0019");
    await field("words").fill(randomBytes(26).toString("hex") + "ab");
    await field("answer").fill("2011-04");
    await field("trust").check();
    await click("حفظ إعدادات الأمان");
    await click("الأجهزة المتصلة");
    await expect(page.locator(".owner-device")).toContainText("الجهاز الحالي");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
    await click("قفل التطبيق");
    await expect(field("password")).toHaveAttribute("inputmode", "numeric");
    await expect(field("password")).toHaveAttribute("type", "password");
    await expect
      .poll(
        async () =>
          await (await page.request.get(origin + "/api/session")).json(),
      )
      .toBeNull();
    await field("password").fill("0019");
    await click("دخول");
    await expect(page.locator(".owner-security")).toBeVisible();
    await click("قفل التطبيق");
    await click("هل نسيت رمز الدخول؟");
    await click("سؤال الأمان");
    await field("answer").fill("2011-04");
    await click("تحقق");
    await setPin("0398");
    await click("حفظ الرمز");
    await click("هل نسيت رمز الدخول؟");
    await expect(
      page.getByRole("button", { name: "سؤال الأمان" }),
    ).toBeDisabled();
    await click("العودة إلى تسجيل الدخول");
    await field("password").fill("0398");
    await click("دخول");
    await expect(page.locator(".owner-security")).toBeVisible();
  } finally {
    if (old === undefined) delete process.env.AUTH_PEPPER;
    else process.env.AUTH_PEPPER = old;
  }
});
