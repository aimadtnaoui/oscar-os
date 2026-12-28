import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { randomUUID } from "node:crypto";

test("annual records persist across the authenticated goals and finance views", async ({
  page,
  annual: { capture },
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const dialog = page.locator(".a-drawer");
  const initial = {
    year: 2027,
    goals: [
      {
        id: randomUUID(),
        kind: "goal",
        mode: "purchase",
        name: "هدف اختبار",
        area: "main",
        amount: "203000",
        art: "car",
      },
    ],
  };
  await page.locator(".a-empty input").setInputFiles(
    process.env.OSCAR_GOALS_FILE || {
      name: "sample.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(initial)),
    },
  );
  const card = page.locator(".a-feature");
  await expect(card).toBeVisible();
  await page.locator('nav a[href="#finance"]').click();
  await button("تسجيل دخل").click();
  await dialog.locator("[name=name]").fill("اختبار");
  await dialog.locator("[name=amount]").fill("16200.25");
  await button("حفظ دخل مكتسب").click();
  await expect(page.locator(".a-cash")).toContainText("16,200.25");
  await page.locator('nav a[href="#goals"]').click();
  await card.click();
  await button("تسجيل").click();
  await dialog.locator("[name=amount]").fill("1500");
  await button("حفظ تخصيص").click();
  await expect(dialog.locator(".a-summary")).toContainText("1,500");
  await button("إغلاق").click();
  await page.reload();
  await expect(card).toContainText("1,500");
  await expect(page.locator(".a-notice")).toBeEmpty();
  await capture("goals-desktop", 1440, 1000);
  await capture("goals-mobile", 390, 844);
  await card.click();
  await expect(dialog.locator(".a-summary")).toBeVisible();
  await capture("goal-details", 390, 844);
  await dialog.getByLabel("نوع التسجيل").selectOption("buy");
  await button("تسجيل").click();
  await dialog.locator("[name=amount]").fill("1350");
  await button("حفظ تأكيد الشراء").click();
  await expect(dialog.locator(".a-summary")).toContainText("تم الشراء");
  await button("إغلاق").click();
  await page.locator('nav a[href="#finance"]').click();
  await expect(page.locator(".a-cash")).toContainText("14,850.25");
  await expect(page.locator(".a-cash strong")).toHaveCount(1);
  await expect(page.locator(".f-stats")).toContainText("16,200.25");
  await capture("finance", 1366, 890);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await page.locator('nav a[href="#goals"]').click();
  await button("إضافة هدف").click();
  await dialog.getByLabel("نوع الهدف").selectOption("care");
  await dialog.locator("[name=name]").fill("اختبار العناية");
  await button("حفظ هدف").click();
  await page.getByRole("button", { name: /اختبار العناية/ }).click();
  await button("تسجيل").click();
  const habits = dialog.locator("[name=habit]");
  await expect(habits).toBeVisible();
  await habits.selectOption({ index: 1 });
  await button("حفظ ربط عادة").click();
  await expect(dialog.locator('a[href="#discipline"]')).toBeVisible();
  await button("إغلاق").click();
  await button("إضافة هدف").click();
  await dialog.getByLabel("نوع الهدف").selectOption("team");
  await dialog.locator("[name=name]").fill("اختبار الرواتب");
  await dialog.locator("[name=count]").fill("3");
  await button("حفظ هدف").click();
  await page.getByRole("button", { name: /اختبار الرواتب/ }).click();
  await button("تسجيل").click();
  for (const [key, v] of Object.entries({
    name: "اختبار",
    role: "تجربة",
    amount: "3000",
    due: "28",
    day: "2027-04-11",
  }))
    await dialog.locator("[name=" + key + "]").fill(v);
  await button("حفظ موظف").click();
  await dialog.locator("summary").first().click();
  await expect(dialog.locator(".a-slip").first()).toContainText("2,000");
  await dialog.locator(".a-slip button").first().click();
  await expect(dialog.locator("[name=amount]")).toHaveValue("2000");
  await button("حفظ دفع راتب").click();
  await expect(dialog.locator(".a-slip").first()).toContainText("مدفوع");
});
