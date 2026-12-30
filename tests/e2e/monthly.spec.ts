import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";

test("annual pace, monthly editing and recovery through navigation, review and search", async ({
  page,
  annual: { capture },
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".a-drawer");
  const id = randomUUID();
  await page
    .locator(".a-empty input")
    .setInputFiles({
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
  await expect(page.locator(".a-feature .a-pace i")).toHaveCount(1);
  await page.locator(".a-feature").click();
  await expect(drawer.locator(".a-pace i")).toHaveCount(1);
  await button("إغلاق").click();
  await page.getByText("الأهداف الشهرية", { exact: true }).click();
  await button("إضافة هدف").click();
  await page.getByLabel("اسم الهدف الشهري").fill("المشي المنتظم");
  await page.getByLabel("الارتباط السنوي").selectOption(id);
  await page.getByLabel("المستهدف", { exact: true }).fill("10");
  await page.getByLabel("الوحدة", { exact: true }).fill("كم");
  await button("حفظ الهدف").click();
  await expect(drawer).toContainText("معدات رياضية");
  await button("تسجيل إنجاز").click();
  await page.getByLabel("الإنجاز (كم)").fill("3.5");
  await button("حفظ الإنجاز").click();
  await expect(drawer).toContainText("35%");
  await expect(drawer.locator(".a-pace i")).toHaveAttribute("style", /50%/);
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
  await button("إغلاق").click();
  await expect(page.locator(".mp-card")).toContainText("80%");
});
