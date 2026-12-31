import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { bookSchema, type Entry } from "../../shared/annual/model";

test("dashboard uses live journals for shortcuts, pins, habit marks and detail links", async ({
  page,
  annual: { origin, capture },
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const home = page.locator('nav a[href="#dashboard"]');
  const cash = page.locator(".d-cash");
  const drawer = page.locator(".a-drawer");
  await home.click();
  await expect(cash).toContainText("0 درهم");
  await expect(page.locator(".d-alerts")).toHaveCount(0);
  await expect(page.locator(".d-latest")).toContainText("لا توجد عمليات");
  await page.locator('nav a[href="#goals"]').click();
  const year = 2027;
  const post = (data: unknown) =>
    page.request.post(origin + "/api/annual", {
      headers: { origin, "X-Oscar": "1" },
      data,
    });
  let revision = 0;
  async function add(row: Omit<Entry, "id">) {
    const put = { id: randomUUID(), ...row };
    const result = await post({ year, revision, request: randomUUID(), put });
    expect(result.status()).toBe(200);
    revision = bookSchema.parse(await result.json()).revision;
    return put.id;
  }
  const car = await add({
    kind: "goal",
    area: "main",
    mode: "purchase",
    name: "BMW E60",
    amount: "8000000",
    art: "car",
  });
  await add({
    kind: "goal",
    area: "finance",
    mode: "income",
    name: "الهدف المالي",
    amount: "10000000",
  });
  const care = await add({
    kind: "goal",
    area: "life",
    mode: "care",
    name: "العناية الشخصية",
  });
  const goal = await add({
    kind: "goal",
    area: "business",
    mode: "members",
    name: "مجتمعات فيسبوك",
    count: 100000,
  });
  const first = await add({ kind: "group", name: "روّاد الأعمال", goal });
  const second = await add({ kind: "group", name: "عالم التقنية", goal });
  for (const [day, a, b] of [
    ["2027-03-31", 24700, 16100],
    ["2027-04-03", 25000, 16050],
    ["2027-04-07", 25300, 15800],
    ["2027-04-10", 25950, 15700],
    ["2027-04-13", 26400, 15900],
  ] as const) {
    await add({ kind: "reading", goal, ref: first, day, count: a });
    await add({ kind: "reading", goal, ref: second, day, count: b });
  }
  await add({
    kind: "treatment",
    goal: care,
    name: "عناية بالشعر",
    day: "2027-01-20",
    amount: "25000",
  });
  await add({
    kind: "legacy",
    day: "2026-12-20",
    name: "دين سابق",
    note: "اختبار",
    amount: "320000",
  });
  await add({
    kind: "earned",
    day: "2027-03-28",
    name: "Mavely",
    amount: "1800000",
  });
  await add({
    kind: "earned",
    day: "2027-04-03",
    time: "08:55",
    name: "بينين",
    amount: "295000",
  });
  await add({
    kind: "cost",
    day: "2027-04-05",
    name: "تجهيزات المكتب",
    category: "العمل",
    amount: "65000",
  });
  await add({
    kind: "earned",
    day: "2027-04-11",
    time: "16:15",
    name: "Mavely",
    amount: "480000",
  });
  await add({
    kind: "cost",
    day: "2027-04-13",
    time: "11:10",
    name: "تذكرة القطار",
    category: "النقل",
    amount: "10000",
  });
  await add({
    kind: "commitment",
    name: "فاتورة الإنترنت",
    amount: "24900",
    day: "2027-04-18",
  });
  for (const pins of [[car, car], [first]])
    expect(
      (await post({ year, request: randomUUID(), revision, pins })).status(),
    ).toBe(422);
  await home.click();
  await expect(cash).toContainText("24.750 درهم");
  await button("تسجيل مدخول").click();
  await drawer.locator("[name=name]").fill("Mavely");
  await drawer.locator("[name=amount]").fill("250");
  await button("حفظ دخل مكتسب").click();
  await expect(cash).toContainText("25.000 درهم");
  await expect(page.locator(".d-goal")).toContainText("31.25%");
  await expect(page.locator(".d-goal")).toContainText("55.000 درهم");
  await expect(page.locator(".d-alerts")).toContainText(
    "الموعد القادم بعد 5 أيام · 2027-04-20",
  );
  await button("تحديث روّاد الأعمال").click();
  await drawer.locator("[name=count]").fill("27200");
  await button("حفظ تحديث العضوية").click();
  await expect(page.locator(".d-group-total")).toContainText("43,100");
  await expect(page.locator(".d-group-total")).toContainText("+2,300");
  for (const i of [0, 1, 3]) {
    const habit = page.locator(".mark").nth(i);
    await habit.click();
    await expect(habit).toHaveAttribute("aria-pressed", "true");
  }
  await page.reload();
  await expect(page.locator(".completion bdi")).toHaveText("60%");
  await expect(page.locator(".d-latest .f-ledger button")).toHaveCount(5);
  await capture("dashboard-desktop", 1440, 980);
  await capture("dashboard-mobile", 390, 844);
  if (process.env.OSCAR_PREVIEWS) {
    const height = await page.evaluate(
      () => document.documentElement.scrollHeight,
    );
    await capture("dashboard-full-mobile", 390, height);
  }
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await button("تثبيت وترتيب").click();
  await button("تثبيت مجتمعات فيسبوك").click();
  await button("رفع مجتمعات فيسبوك").click();
  await button("حفظ الترتيب").click();
  await expect(drawer).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".d-goal").first()).toContainText("مجتمعات فيسبوك");
  await button("تثبيت وترتيب").click();
  await button("إلغاء تثبيت BMW E60").click();
  await button("حفظ الترتيب").click();
  await expect(page.locator(".d-goal")).toHaveCount(1);
  await button("جلسة بروتين الشعر").click();
  await drawer.locator("[name=name]").fill("عناية");
  await drawer.locator("[name=amount]").fill("250.50");
  await button("حفظ جلسة بروتين").click();
  await expect(cash).toContainText("24.749 درهم");
  await expect(page.locator(".d-alerts")).not.toContainText("بروتين");
  await page.locator(".d-latest .f-ledger button").first().click();
  await expect(drawer).toContainText("250 درهم");
  await button("إغلاق").click();
  await page.getByRole("link", { name: "عرض جميع العمليات" }).click();
  await expect(page.locator(".f-tabs [aria-pressed=true]")).toHaveText(
    "العمليات",
  );
  // Multiple distinct entries display 250 after truncation. Identify the
  // treatment by name and date, then verify its original centimes as well.
  const treatment = page.locator(".f-ledger button").filter({
    has: page.getByText("عناية", { exact: true }),
    hasText: "2027-04-15",
  });
  await expect(treatment).toHaveCount(1);
  await expect(treatment.locator("bdi[dir=ltr]")).toHaveText("-250 درهم");
  const book = bookSchema.parse(await (await post({ year })).json());
  expect(
    book.entries.filter(
      (e) => e.kind === "treatment" && e.day === "2027-04-15",
    ),
  ).toMatchObject([{ name: "عناية", amount: "25050" }]);
});
