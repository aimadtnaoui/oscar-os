import { moroccanTime } from "../notification-time";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";

test("owner-only reminders and center work without Push on desktop and mobile", async ({
  page,
  annual: { origin, capture, notifyAt },
  request,
}) => {
  const endpoint = origin + "/api/notifications";
  expect(
    (
      await request.post(origin + "/api/internal/notifications/run", {
        headers: { "X-Oscar-Cron": "wrong" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post(endpoint, {
        headers: { origin, "X-Oscar": "1" },
        data: { action: "settings" },
      })
    ).status(),
  ).toBe(401);
  expect(
    (await page.request.post(endpoint, { data: { action: "list" } })).status(),
  ).toBe(403);
  await page.locator('nav a[href="#settings"]').click();
  const settings = page.locator(".notice-settings");
  const time = settings.getByLabel("توقيت الانضباط اليومي");
  await settings.locator("summary").click();
  await expect(time).toHaveValue("10:00");
  const click = (name: string) =>
    settings.getByRole("button", { name, exact: true }).click();
  await time.fill("11:30");
  await click("حفظ إعدادات الإشعارات");
  await expect(settings.getByRole("status")).toContainText("تم حفظ إعدادات");
  await page.reload();
  await settings.locator("summary").click();
  await expect(time).toHaveValue("11:30");
  await capture("notifications", 375, 812);
  const create = async (title: string) => {
    await click("إضافة تذكير");
    await settings.getByLabel("العنوان").fill(title);
    await settings.getByLabel("التاريخ والوقت").fill("2027-04-15T18:00");
    await click("حفظ التذكير");
    await expect(
      settings.locator(".notice-row").filter({ hasText: title }),
    ).toBeVisible();
  };
  await create("مؤقت");
  await click("إلغاء التذكير");
  await expect(settings.getByText("مؤقت")).toHaveCount(0);
  await create("مسودة");
  await click("تعديل");
  await settings.getByLabel("العنوان").fill("موعد محدّث");
  await click("حفظ التذكير");
  await expect(settings.getByText("موعد محدّث")).toBeVisible();
  await create("موعد آخر");
  await notifyAt(moroccanTime("2027-04-15T18:00"));
  await page.reload();
  await expect(page.locator(".notice-bell")).toHaveText("2");
  await page.locator(".notice-bell").click();
  const panel = page.getByRole("dialog", { name: "مركز الإشعارات" });
  await expect(panel.locator(".unseen")).toHaveCount(2);
  await capture("notification-inbox", 375, 812);
  await panel.getByText("تحديد الكل كمقروء").click();
  await expect(panel.locator(".seen")).toHaveCount(2);
  await panel.getByLabel("حذف إشعار تذكير شخصي").first().click();
  await expect(panel.locator("article")).toHaveCount(1);
  await panel.locator("article a").click();
  await expect(time).toBeVisible();
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
});
