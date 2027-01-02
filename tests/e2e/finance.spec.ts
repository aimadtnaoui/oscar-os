import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { bookSchema, type Entry } from "../../shared/annual/model";

test.use({ timezoneId: "Asia/Tokyo" });
test("cash, filters, reports and saved suggestions share one journal", async ({
  page,
  annual: { origin, capture },
}) => {
  const year = 2027;
  let revision = 0;
  const add = async (row: Omit<Entry, "id">) => {
    const put = { id: randomUUID(), ...row };
    const result = await page.request.post(origin + "/api/annual", {
      headers: { origin, "X-Oscar": "1" },
      data: { year, revision, request: randomUUID(), put },
    });
    expect(result.status()).toBe(200);
    revision = bookSchema.parse(await result.json()).revision;
    return put.id;
  };
  await add({
    kind: "goal",
    mode: "income",
    name: "الرصيد السنوي",
    area: "finance",
    amount: "10000000",
  });
  const team = await add({
    kind: "goal",
    mode: "team",
    name: "فريق العمل",
    area: "work",
    count: 2,
  });
  const debt = await add({
    kind: "legacy",
    name: "دين سابق",
    note: "تجربة",
    day: "2026-10-10",
    amount: "320000",
  });
  await add({
    kind: "earned",
    name: "Mavely",
    day: "2027-03-26",
    time: "09:00",
    amount: "2280000",
  });
  await add({
    kind: "earned",
    name: "بينين",
    day: "2027-04-03",
    time: "09:30",
    amount: "450000",
  });
  await add({
    kind: "cost",
    category: "العمل",
    name: "معدات المكتب",
    day: "2027-04-05",
    time: "10:45",
    amount: "140000",
  });
  await add({
    kind: "pay",
    ref: debt,
    day: "2027-04-08",
    time: "11:04",
    amount: "50000",
  });
  await add({
    kind: "earned",
    name: "Mavely",
    day: "2027-04-10",
    time: "15:20",
    amount: "680000",
  });
  await add({
    kind: "cost",
    category: "النقل",
    name: "القطار",
    day: "2027-04-12",
    time: "13:32",
    amount: "18500",
  });
  await page.locator('nav a[href="#finance"]').click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const drawer = page.locator(".a-drawer");
  const ledger = page.locator(".f-ledger");
  await expect(page.locator(".a-cash")).toContainText("32.015");
  await expect(
    page.locator("summary").filter({ hasText: "الرواتب" }),
  ).toHaveCount(0);
  await capture("overview", 1440, 1010);
  await capture("mobile", 390, 844);
  expect(
    await ledger
      .locator(".f-title small")
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).marginInlineStart)),
  ).toBeGreaterThan(0);
  await button("التقارير").click();
  await expect(page.getByLabel("فترة التقرير")).toHaveValue("2027-04");
  await expect(page.locator(".f-trend")).toContainText("32.015");
  await capture("reports-mobile", 390, 844);
  await capture("reports", 1440, 1100);
  await button("نسبة الهدف").click();
  await expect(page.locator(".f-trend")).toContainText("32%");
  await button("العمليات").click();
  await capture("transactions", 1440, 1050);
  const find = page.getByLabel("بحث في السجل");
  for (const value of ["22800", "22.800", "٢٢٨٠٠"]) {
    await find.fill(value);
    await expect(ledger.locator("button")).toHaveCount(1);
    await expect(ledger).toContainText("22.800");
  }
  await find.clear();
  await page.getByLabel("المصدر", { exact: true }).selectOption("Mavely");
  await expect(ledger.locator("button")).toHaveCount(2);
  await expect(ledger.locator("button").first()).toContainText("32.200");
  await button("تسجيل دخل").click();
  await drawer.locator("select").first().selectOption("gift");
  await drawer.locator("[name=name]").fill("مناسبة");
  await drawer.locator("[name=amount]").fill("125.35");
  const localTime = await page.evaluate(() =>
    new Date().toLocaleTimeString("en-GB", {
      timeZone: "Africa/Casablanca",
      timeStyle: "short",
    }),
  );
  await expect(drawer.locator("[name=time]")).toHaveValue(localTime);
  await button("حفظ هدية").click();
  await expect(drawer).toHaveCount(0);
  await button("تسجيل مصروف").click();
  await drawer.locator("[name=name]").fill("رحلة");
  await drawer.locator("[name=category]").fill("السفر");
  await drawer.locator("[name=amount]").fill("25.25");
  await drawer.locator("[name=remember]").check();
  await button("حفظ مصروف").click();
  await expect(drawer).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".a-cash")).toContainText("32.115");
  await button("المصادر والتصنيفات").click();
  await expect(button("إخفاء السفر")).toBeVisible();
  await expect(button("إخفاء مناسبة")).toHaveCount(0);
  await capture("sources", 390, 844);
  await button("العمليات").click();
  await find.fill("25,25");
  await expect(ledger).toContainText("رحلة");
  await find.fill("رحلة");
  await expect(ledger.locator("button")).toHaveCount(1);
  await ledger.locator("button").click();
  await button("تعديل أو حذف").click();
  await drawer.locator("[name=amount]").fill("15.25");
  await button("حفظ التصحيح").click();
  await expect(ledger).toContainText("32.125");
  await ledger.locator("button").click();
  await button("تعديل أو حذف").click();
  await button("حذف السجل").click();
  await button("تأكيد الحذف").click();
  await expect(ledger.locator("button")).toHaveCount(0);
  await button("النظرة العامة").click();
  await expect(page.locator(".a-cash")).toContainText("32.140");

  // Another device paid the final salary in April after the contract ended.
  // A background refresh must not give the open form that newer revision.
  await button("تسجيل مصروف").click();
  await drawer.locator("[name=name]").fill("مسودة");
  await drawer.locator("[name=category]").fill("السفر");
  await drawer.locator("[name=amount]").fill("20");
  const current = await page.request.post(origin + "/api/annual", {
    headers: { origin, "X-Oscar": "1" },
    data: { year },
  });
  revision = bookSchema.parse(await current.json()).revision;
  const staff = await add({
    kind: "staff",
    goal: team,
    name: "موظف",
    role: "اختبار",
    day: "2027-03-01",
    end: "2027-03-31",
    due: 31,
    amount: "300000",
  });
  await add({
    kind: "salary",
    goal: team,
    ref: staff,
    month: "2027-03",
    day: "2027-04-02",
    amount: "300000",
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(button("حفظ مصروف")).toBeDisabled();
  await button("تحديث السجل قبل المتابعة").click();
  await expect(page.locator(".a-cash")).toContainText("29.140");
  await page.locator("summary").filter({ hasText: "الرواتب" }).click();
  await page.getByLabel("إحصائيات الرواتب حسب الشهر").selectOption("2027-04");
  await expect(page.getByText("المدفوع حسب تاريخ الدفع")).toContainText(
    "3.000 درهم",
  );
});
