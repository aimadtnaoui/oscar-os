import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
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
  await expect(chart.locator(".a-required")).toContainText("المطلوب");
  await page.getByRole("button", { name: "إغلاق", exact: true }).click();
  await page.getByText("جمع 100,000 درهم", { exact: true }).click();
  await expect(drawer.locator(".a-pace i")).toHaveAttribute("style", /58\.01/);
  await expect(chart).toContainText("2027-06-30");
  const last = chart.locator("circle").last();
  const track = await chart.locator("line[stroke-dasharray]").boundingBox();
  const dot = await last.boundingBox();
  if (!track || !dot) throw new Error("missing pace geometry");
  expect(
    (track.x + track.width - dot.x - dot.width / 2) / track.width,
  ).toBeCloseTo(105 / 181, 2);
  // A planned point after today must never become an actual observation.
  const fraction = 136 / 181;
  await page.mouse.click(
    Math.round(track.x + track.width * (1 - fraction)),
    track.y + track.height * (1 - fraction),
  );
  await expect(chart.locator(".a-required")).toContainText("2027-05-16");
  await expect(chart.locator(".a-required")).toContainText("75,138.12");
  await last.tap();
  await expect(chart.locator("output")).toContainText("2027-04-15");
  await expect(chart.locator("output")).toContainText("63,150.75");
  await drawer.evaluate((d) => d.scrollTo({ top: 0, behavior: "instant" }));
  await capture("annual-actual", 390, 1000);
  await capture("annual-desktop", 1366, 950);
});
