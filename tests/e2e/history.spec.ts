import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
test("history: cash across pages, mobile arrows and reload", async ({
  page,
  annual,
}) => {
  await page.goto(annual.origin + "/#finance");
  const cash = page.locator(".a-cash"),
    drawer = page.locator(".a-drawer");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const undo = button("تراجع"),
    redo = button("إعادة التنفيذ");
  await expect(undo).toBeDisabled();
  await button("تسجيل دخل").click();
  await drawer.locator("[name=name]").fill("اختبار");
  await drawer.locator("[name=amount]").fill("16200.25");
  await button("حفظ دخل مكتسب").click();
  await expect(cash).toContainText("16,200.25");
  await page.locator('nav a[href="#goals"]').click();
  await undo.click();
  await expect(redo).toBeEnabled();
  await page.locator('nav a[href="#finance"]').click();
  await expect(cash).toBeVisible();
  await expect(cash).not.toContainText("16,200.25");
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(undo).toBeInViewport();
  await expect(redo).toBeInViewport();
  await redo.click();
  await expect(cash).toContainText("16,200.25");
  await page.reload();
  await expect(cash).toContainText("16,200.25");
  await expect(undo).toBeDisabled();
});
