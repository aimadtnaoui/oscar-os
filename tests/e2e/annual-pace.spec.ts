import { randomUUID } from "node:crypto";
import { expect, type Locator } from "@playwright/test";
import { test } from "./annual-fixture";
import { bookSchema, type Entry } from "../../shared/annual/model";

test.use({ hasTouch: true, timezoneId: "Asia/Tokyo" });

test("annual pace is detail-only and uses the same day for the tick, plan and real closing balance", async ({
  page,
  annual: { origin, capture },
}) => {
  let revision = 0;
  const add = async (row: Omit<Entry, "id">) => {
    const put = { id: randomUUID(), ...row };
    const res = await page.request.post(origin + "/api/annual", {
      headers: { origin, "X-Oscar": "1" },
      data: { year: 2027, revision, request: randomUUID(), put },
    });
    expect(res.status()).toBe(200);
    revision = bookSchema.parse(await res.json()).revision;
  };
  await add({
    kind: "goal",
    mode: "purchase",
    area: "main",
    name: "شراء سيارة",
    amount: "8000000",
    art: "car",
  });
  await add({
    kind: "goal",
    mode: "income",
    area: "finance",
    name: "جمع 100,000 درهم",
    amount: "10000000",
    deadline: "2027-06-30",
  });
  for (const [day, amount] of [
    ["01-05", "500000"],
    ["01-16", "1200000"],
    ["01-28", "-300000"],
    ["02-09", "1050000"],
    ["02-13", "-230000"],
    ["02-22", "1500000"],
    ["03-03", "-500000"],
    ["03-12", "900000"],
    ["03-26", "850000"],
    ["04-02", "-400000"],
    ["04-15", "1745075"],
  ] as const) {
    const expense = amount.startsWith("-");
    await add({
      kind: expense ? "cost" : "earned",
      name: expense ? "معدات المكتب" : "دخل العمل",
      ...(expense ? { category: "العمل" } : {}),
      day: "2027-" + day,
      amount: amount.replace("-", ""),
    });
  }
  await page.reload();
  await expect(page.locator(".a-feature")).toBeVisible();
  await expect(page.locator(".a-pace i,.mp-chart")).toHaveCount(0);
  await capture("annual-list", 390, 844);
  await page.locator(".a-feature").click();
  const drawer = page.locator(".a-drawer"),
    chart = drawer.locator(".mp-chart");
  await expect(
    drawer.locator(".a-add + .a-trajectory .mp-chart"),
  ).toBeVisible();
  await expect(chart.locator("polyline,circle")).toHaveCount(0);
  await capture("annual-empty", 390, 930);
  await chart.locator("svg").tap();
  const plan = chart.locator("line[stroke-dasharray]");
  const required = chart.locator(".a-required");
  // Midyear is still in the future on April 15, even without any observations.
  await expect(chart.locator("output")).toHaveCount(0);
  // Touch the plotted position, whether it lands on ink or a dash gap.
  // Playwright's boundingBox includes the SVG stroke. Read the path itself.
  const geometry = (locator: Locator) =>
    locator.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    });
  const segment = await geometry(plan);
  await page.touchscreen.tap(
    segment.x + segment.width / 2,
    segment.y + segment.height / 2,
  );
  await expect(required).toContainText("المطلوب");
  await page.getByRole("button", { name: "إغلاق", exact: true }).click();
  await page.getByText("جمع 100,000 درهم", { exact: true }).click();
  await expect(drawer.locator(".a-pace i")).toHaveAttribute("style", /58\.01/);
  await expect(chart).toContainText("2027-06-30");
  const last = chart.locator("circle").last();
  const axis = await geometry(chart.locator("svg line").first());
  const track = await geometry(plan);
  const dot = await geometry(last);
  expect(track.width / axis.width).toBeCloseTo(105 / 181, 5);
  expect(track.x).toBeCloseTo(dot.x + dot.width / 2, 3);
  // The full axis still ends on June 30, but May 16 is not selectable.
  const fraction = 136 / 181;
  await page.mouse.click(
    Math.round(axis.x + axis.width * (1 - fraction)),
    track.y + track.height * (1 - 136 / 105),
  );
  await expect(chart.locator("output")).toHaveCount(0);
  await page.mouse.click(Math.round(track.x), Math.round(track.y));
  await expect(required).toContainText("2027-04-15");
  await expect(required).toContainText("58,011.05");
  await last.tap();
  await expect(chart.locator("output")).toContainText("2027-04-15");
  await expect(chart.locator("output")).toContainText("63,150.75");
  await drawer.evaluate((d) => d.scrollTo({ top: 0, behavior: "instant" }));
  await capture("annual-actual", 390, 1000);
  await capture("annual-desktop", 1366, 950);

  // Exercise the existing book refresh without changing the browser timezone
  // or the fixture's authenticated server clock.
  let today = "2026-12-31";
  await page.route("**/api/annual", async (route) => {
    const response = await route.fetch();
    const book = bookSchema.parse(await response.json());
    await route.fulfill({ response, json: { ...book, today } });
  });
  const refresh = async (date: string) => {
    today = date;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
  };
  await refresh("2026-12-31");
  await expect(plan).toHaveCount(0);
  await expect(chart).toContainText("2027-06-30");
  await chart.locator("svg").tap();
  await expect(chart.locator("output,polyline,circle")).toHaveCount(0);
  for (const [date, days] of [
    ["2027-01-01", 1],
    ["2027-01-02", 2],
    ["2027-07-01", 181],
  ] as const) {
    await refresh(date);
    await expect
      .poll(async () => Number(await plan.getAttribute("x2")))
      .toBeCloseTo(326 - (312 * days) / 181, 4);
  }
  await expect(plan).toHaveAttribute("y2", "10");
});
