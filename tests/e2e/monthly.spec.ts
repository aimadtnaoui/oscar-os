import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";

test.use({ hasTouch: true });

test("annual pace, monthly editing and recovery through navigation, review and search", async ({
  page,
  annual: { capture },
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".a-drawer");
  const id = randomUUID();
  await page.locator(".a-empty input").setInputFiles({
    name: "sample.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        year: 2027,
        goals: [
          {
            id,
            kind: "goal",
            mode: "purchase",
            name: "معدات رياضية",
            area: "main",
            amount: "10000",
            art: "car",
          },
        ],
      }),
    ),
  });
  await expect(page.locator(".a-feature progress")).toBeVisible();
  await expect(page.locator(".a-feature .a-pace i")).toHaveCount(0);
  const chart = drawer.locator(".mp-chart");
  const point = chart.locator("circle").last();
  const readout = chart.locator("output");
  await expect(page.locator(".a-feature .mp-chart")).toHaveCount(0);
  await page.locator(".a-feature").click();
  await expect(chart.locator("line[stroke-dasharray]")).toHaveCount(1);
  await expect(chart.locator("circle,polyline")).toHaveCount(0);
  await button("إغلاق").click();
  await page.locator('nav a[href="#finance"]').click();
  await button("تسجيل دخل").click();
  await drawer.locator("[name=name]").fill("تجربة");
  await drawer.locator("[name=amount]").fill("250");
  await button("حفظ دخل مكتسب").click();
  await expect(page.locator(".a-cash")).toContainText("250");
  await page.locator('nav a[href="#goals"]').click();
  await page.locator(".a-feature").click();
  await button("تسجيل").click();
  await drawer.locator("[name=amount]").fill("45.71");
  await button("حفظ تخصيص").click();
  await expect(chart.locator("line[stroke-dasharray]")).toHaveCount(1);
  await point.click();
  await expect(readout).toContainText("2027-04-15");
  await expect(readout).toContainText("45 درهم");
  await drawer.locator(".a-rows button").first().click();
  await button("تعديل أو حذف").click();
  await drawer.locator("[name=amount]").fill("37.89");
  await button("حفظ التصحيح").click();
  await point.tap();
  await expect(readout).toContainText("37 درهم");
  await capture("annual-chart", 360, 740);
  await drawer.locator(".a-rows button").first().click();
  await button("تعديل أو حذف").click();
  await button("حذف السجل").click();
  await button("تأكيد الحذف").click();
  await expect(chart.locator("line[stroke-dasharray]")).toHaveCount(1);
  await expect(chart.locator("circle,polyline")).toHaveCount(0);
  await expect(drawer.locator(".a-pace i")).toHaveCount(1);
  await button("إغلاق").click();
  await page.getByText("الأهداف الشهرية", { exact: true }).click();
  await button("إضافة هدف").click();
  await page.getByLabel("اسم الهدف الشهري").fill("المشي المنتظم");
  await page.getByLabel("الارتباط السنوي").selectOption(id);
  await page.getByLabel("طريقة التتبع ومصدر الإنجاز").selectOption("manual");
  await page.getByLabel("المستهدف", { exact: true }).fill("10");
  await page.getByLabel("الوحدة", { exact: true }).fill("كم");
  await button("حفظ الهدف").click();
  await expect(drawer).toContainText("معدات رياضية");
  await button("تسجيل إنجاز").click();
  await page.getByLabel("الإنجاز (كم)").fill("3.5");
  await button("حفظ الإنجاز").click();
  await expect(drawer).toContainText("35%");
  await expect(drawer.locator(".a-pace i")).toHaveAttribute("style", /50%/);
  // The planned path stops at the same 50% tick.
  await expect(chart.locator("line[stroke-dasharray]")).toHaveAttribute(
    "x2",
    "170",
  );
  await point.tap();
  await expect(readout).toContainText("2027-04-15");
  await expect(readout).toContainText("3.50 كم");
  await chart.locator('[role="slider"]').press("ArrowRight");
  await expect(readout).toContainText("2027-04-14");
  await expect(readout).toContainText("0 كم");
  await expect(drawer.locator("tbody tr")).toHaveCount(15);
  await page.setViewportSize({ width: 360, height: 740 });
  await capture("monthly-detail", 360, 740);
  await expect(drawer).toBeVisible();
  expect(await drawer.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBe(
    true,
  );
  await button("تعديل الإنجاز").click();
  await page.getByLabel("الإنجاز (كم)").fill("8");
  await button("حفظ الإنجاز").click();
  await expect(drawer).toContainText("80%");
  await point.click();
  await expect(readout).toContainText("8 كم");
  await button("إغلاق").click();
  await expect(page.locator(".mp-card")).toContainText("80%");
  await button("تراجع").click();
  await expect(page.locator(".mp-card")).toContainText("35%");
  await button("إعادة التنفيذ").click();
  await expect(page.locator(".mp-card")).toContainText("80%");
  await page.locator(".mp-review").click();
  await page.getByLabel("الدروس المستفادة").fill("درس تجريبي");
  await page.getByLabel("اكتملت المراجعة").check();
  await button("حفظ المراجعة").click();
  await expect(page.locator(".mp-review")).toContainText("مكتملة");
  await capture("monthly-list", 360, 740);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator(".mp-card").click();
  await drawer.getByRole("button", { name: /نقل إلى/ }).click();
  await button("تأكيد النقل").click();
  await expect(drawer).toContainText("يبدأ تسجيل الإنجاز");
  await expect(button("تسجيل إنجاز")).toHaveCount(0);
  await button("إغلاق").click();
  await button("البحث الشامل").click();
  await page.getByLabel("كلمة البحث").fill("درس تجريبي");
  await page.locator(".find-result").click();
  await expect(page.getByLabel("الدروس المستفادة")).toHaveValue("درس تجريبي");
  const finalRefresh = page.waitForResponse((r) =>
    r.url().endsWith("/api/monthly"),
  );
  await button("إغلاق").click();
  expect((await finalRefresh).status()).toBe(200);
  await expect(page.locator(".mp-card")).toContainText("80%");
});
