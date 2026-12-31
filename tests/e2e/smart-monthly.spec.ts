import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { bookSchema, type Entry } from "../../shared/annual/model";
test.use({ annualDay: "2027-01-16", hasTouch: true, timezoneId: "Asia/Tokyo" });
test("OSCAR-20 automatic goals and independent one-tap achievements", async ({
  page,
  annual: { origin, capture },
}) => {
  let revision = 0;
  const add = async (row: Omit<Entry, "id">) => {
    const put = { ...row, id: randomUUID() };
    const result = await page.request.post(origin + "/api/annual", {
      headers: { origin, "X-Oscar": "1" },
      data: { year: 2027, revision, request: randomUUID(), put },
    });
    expect(result.status()).toBe(200);
    revision = bookSchema.parse(await result.json()).revision;
    return put.id;
  };
  await add({
    kind: "goal",
    mode: "income",
    area: "finance",
    name: "الاستقلال المالي",
    amount: "10000000",
  });
  const goal = await add({
    kind: "goal",
    mode: "members",
    area: "business",
    name: "نمو المجتمع",
    count: 100000,
  });
  const ref = await add({ kind: "group", name: "المجموعة الأولى", goal });
  for (const [day, count] of [
    ["01", 8000],
    ["10", 9000],
    ["16", 9500],
  ] as const)
    await add({ kind: "reading", ref, goal, day: "2027-01-" + day, count });
  const debt = await add({
    kind: "legacy",
    day: "2026-12-05",
    name: "دين سابق",
    amount: "700000",
    note: "اختبار",
  });
  for (const [day, n] of [
    ["01", 300],
    ["04", 450],
    ["06", -150],
    ["08", 500],
    ["12", 320],
    ["14", 500],
  ] as const) {
    await add({
      kind: n < 0 ? "cost" : "earned",
      name: n < 0 ? "مصاريف" : "دخل",
      ...(n < 0 ? { category: "العمل" } : {}),
      day: "2027-01-" + day,
      amount: String(Math.abs(n) * 100),
    });
  }
  await add({ kind: "pay", ref: debt, day: "2027-01-16", amount: "12000" });
  await page.goto(origin + "/#goals/monthly/2027-01");
  const core = page.locator(".mp-fixed"),
    extra = page.locator(".mp-card"),
    drawer = page.locator(".a-drawer");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await expect(core).toHaveCount(3);
  await expect(extra).toHaveCount(4);
  await expect(core.nth(0)).toContainText("60%");
  await expect(core.nth(1)).toContainText("50%");
  await expect(core.nth(2)).toContainText("40%");
  await expect(page.locator(".mp-core .a-pace")).toHaveCount(0);
  await capture("smart-list", 390, 1040);
  await capture("smart-desktop", 1440, 950);
  await core.first().click();
  await expect(drawer.locator(".mp-levels")).toContainText("150.000");
  await expect(drawer.getByText("حذف الهدف الشهري")).toHaveCount(0);
  await expect(drawer.locator(".a-pace i")).toHaveAttribute("style", /51\.61/);
  await capture("smart-panel", 1440, 960);
  await capture("smart-detail", 390, 1000);
  await button("إغلاق").click();
  await extra.last().click();
  await button("تأكيد الإنجاز").click();
  await expect(drawer).toContainText("إلغاء تأكيد الإنجاز");
  await expect(drawer.locator(".mp-chart")).toHaveCount(0);
  await button("إغلاق").click();
  await expect(core.nth(1)).toContainText("50%");
  await page.locator(".mp-review").click();
  await expect(drawer).toContainText("6.880 درهم");
  await capture("smart-review", 410, 1070);
  await button("إغلاق").click();
  await extra.last().click();
  await button("حذف الهدف الشهري").click();
  await button("تأكيد الحذف").click();
  await expect(extra).toHaveCount(3);
  await page.reload();
  await expect(extra).toHaveCount(3);
  await button("الشهر التالي").click();
  await expect(page.locator(".mp-month")).toContainText("فبراير");
  await expect(extra).toHaveCount(0);
  await expect(core).toHaveCount(3);

  await add({
    kind: "earned",
    name: "دخل مكتسب",
    day: "2027-01-16",
    amount: "9820000",
  });
  await page.goto(origin + "/#evolution");
  await page.reload();
  const win = page.getByRole("dialog", { name: "إنجاز جديد" });
  await expect(win).toContainText("100.000 درهم");
  await capture("smart-win", 390, 880);
  await button("إغلاق الاحتفال").click();
  await page.locator(".ev-records summary").click();
  await expect(page.locator(".ev-records")).toContainText("أعلى رصيد نقدي");
  await page.locator(".ev-records").scrollIntoViewIfNeeded();
  await capture("smart-records", 1200, 965);
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/api/annual/awards"),
  );
  await page.reload();
  expect(await (await response).json()).toEqual([]);
  await expect(win).toHaveCount(0);
});
