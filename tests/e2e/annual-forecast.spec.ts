import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { bookSchema, type Entry } from "../../shared/annual/model";

test.use({ annualDay: "2027-02-28", hasTouch: true, timezoneId: "Asia/Tokyo" });

test("four annual forecasts compare with January close and react to an income entry without reloading", async ({
  page,
  annual: { origin, capture, stampJournal },
}) => {
  let revision = 0;
  const put = async (row: Omit<Entry, "id">) => {
    const id = randomUUID();
    const res = await page.request.post(origin + "/api/annual", {
      headers: { origin, "X-Oscar": "1" },
      data: {
        year: 2027,
        revision,
        request: randomUUID(),
        put: { id, ...row },
      },
    });
    expect(
      res.status(),
      row.kind + " " + (res.ok() ? "" : await res.text()),
    ).toBe(200);
    revision = bookSchema.parse(await res.json()).revision;
    return id;
  };
  const names = {
    bmw: "شراء BMW E60",
    cash: "جمع 100,000 درهم",
    debt: "تسديد جميع الديون",
    groups: "الوصول إلى 100 ألف عضو",
  };
  await put({
    kind: "goal",
    mode: "purchase",
    area: "main",
    name: names.bmw,
    amount: "8000000",
    art: "car",
  });
  await put({
    kind: "goal",
    mode: "income",
    area: "finance",
    name: names.cash,
    amount: "10000000",
  });
  await put({ kind: "goal", mode: "debt", area: "finance", name: names.debt });
  const goal = await put({
    kind: "goal",
    mode: "members",
    area: "business",
    name: names.groups,
    count: 100000,
  });
  const ref = await put({
    kind: "legacy",
    name: "دين سابق",
    note: "اختبار",
    amount: "1000000",
  });
  const group = await put({ kind: "group", goal, name: "مجموعة الأعمال" });
  const jan = "2027-01-31",
    feb = "2027-02-28";
  await put({
    kind: "reading",
    goal,
    ref: group,
    day: "2027-01-01",
    count: 10000,
  });
  await put({ kind: "reading", goal, ref: group, day: jan, count: 18000 });
  await put({ kind: "earned", day: jan, name: "دخل يناير", amount: "500000" });
  await put({ kind: "pay", day: jan, ref, amount: "100000" });
  await stampJournal("2027-01-31 20:00:00");
  await put({
    kind: "earned",
    day: feb,
    name: "دخل فبراير",
    amount: "5800000",
  });
  await put({ kind: "pay", day: feb, ref, amount: "200000" });
  await put({ kind: "reading", goal, ref: group, day: feb, count: 16000 });
  await page.reload();
  await expect(page.locator(".a-feature")).toBeVisible();
  await expect(page.locator(".a-forecast")).toHaveCount(0);
  const drawer = page.locator(".a-drawer"),
    panel = drawer.locator(".a-forecast");
  const date = panel.locator("time");
  for (const key of ["bmw", "debt", "groups", "cash"] as const) {
    if (key === "bmw") await page.locator(".a-feature").click();
    else await page.getByText(names[key], { exact: true }).first().click();
    await expect(
      drawer.locator(".a-add + .a-forecast + .a-trajectory"),
    ).toBeVisible();
    await expect(panel.locator("bdi")).toHaveAttribute(
      "data-trend",
      key === "groups" ? "later" : "closer",
    );
    if (key === "bmw") {
      await expect(date).toHaveAttribute("datetime", "2027-03-20");
      await expect(panel).toContainText("96.3%");
    }
    const mobile = key === "bmw" || key === "groups";
    await capture("forecast-" + key, mobile ? 390 : 1280, mobile ? 980 : 1000);
    if (key !== "cash")
      await drawer.getByRole("button", { name: "إغلاق", exact: true }).click();
  }
  await expect(date).toHaveAttribute("datetime", "2027-04-08");
  await drawer.getByRole("button", { name: "تسجيل", exact: true }).click();
  await drawer.locator("[name=name]").fill("دخل إضافي");
  await drawer.locator("[name=amount]").fill("20000");
  await drawer
    .getByRole("button", { name: "حفظ دخل مكتسب", exact: true })
    .click();
  await expect(date).toHaveAttribute("datetime", "2027-03-15");
});
