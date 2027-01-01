import { expect, type Locator } from "@playwright/test";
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
  const toggle = async (input: Locator, label: string) => {
    await expect(input).toHaveAttribute("type", "password");
    await click("إظهار " + label);
    await expect(input).toHaveAttribute("type", "text");
    await click("إخفاء " + label);
    await expect(input).toHaveAttribute("type", "password");
  };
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
    await toggle(field("current"), "كلمة المرور الحالية");
    await toggle(field("pin"), "رمز الدخول الجديد (4 أرقام)");
    await toggle(field("confirm"), "تأكيد الرمز الجديد");
    const words = field("words");
    await words.fill("tEsT");
    await click("إضافة صيغة");
    await words.nth(1).fill("تجربة");
    await click("إظهار كلمة الاسترداد");
    await expect(words.first()).toHaveAttribute("type", "text");
    await expect(words.nth(1)).toHaveAttribute("type", "password");
    await toggle(words.nth(1), "صيغة أخرى 1");
    await click("إخفاء كلمة الاسترداد");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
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
    await toggle(field("password"), "رمز الدخول");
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
    await field("word").fill("TEST");
    await toggle(field("word"), "أدخل كلمة الاسترداد");
    await click("تحقق");
    await setPin("0398");
    await toggle(field("confirm"), "تأكيد الرمز الجديد");
    await click("العودة إلى تسجيل الدخول");
    await expect(field("password")).toHaveValue("");
    await field("password").fill("0398");
    await click("دخول");
    await expect(page.locator(".owner-security")).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 768 });
    await click("تغيير كلمة الاسترداد");
    await expect(words).toHaveValue("");
    await expect(field("current")).toHaveValue("");
    await field("current").fill("0398");
    await toggle(field("current"), "رمز الدخول الحالي");
    await words.fill("فحص");
    await toggle(words, "كلمة الاسترداد");
    await click("حفظ إعدادات الأمان");
    await expect(page.getByText("تم حفظ إعدادات الأمان.")).toBeVisible();
    await click("تغيير كلمة الاسترداد");
    await expect(words).toHaveValue("");
    await expect(words).toHaveAttribute("type", "password");
    await click("قفل التطبيق");
    await click("هل نسيت رمز الدخول؟");
    await field("word").fill("فحص");
    await click("تحقق");
    await expect(field("pin")).toHaveAttribute("type", "password");
  } finally {
    if (old === undefined) delete process.env.AUTH_PEPPER;
    else process.env.AUTH_PEPPER = old;
  }
});
