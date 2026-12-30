import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { bookSchema } from "../../shared/annual/model";
import { arrange, type Frame } from "../../shared/evolution";

test("evolution reads corrected entries, isolates access and persists display preferences", async ({
  page,
  request,
  annual: { origin, capture },
}) => {
  const year = 2027,
    headers = { origin, "X-Oscar": "1" },
    url = origin + "/api/evolution";
  const query = (data: unknown) => page.request.post(url, { headers, data });
  expect((await request.post(url, { headers, data: { year } })).status()).toBe(
    401,
  );
  expect((await page.request.post(url, { data: { year } })).status()).toBe(403);
  expect((await query({ year, axis: "security" })).status()).toBe(400);
  expect((await query({ year: 2028 })).status()).toBe(409);
  let revision = 0;
  async function earn(id: string, day: string, amount: string) {
    const response = await page.request.post(origin + "/api/annual", {
      headers,
      data: {
        year,
        revision,
        request: randomUUID(),
        put: { id, kind: "earned", name: "مصدر", day, amount },
      },
    });
    expect(response.status()).toBe(200);
    revision = bookSchema.parse(await response.json()).revision;
  }
  const id = randomUUID();
  await earn(id, "2027-01-02", "201001");
  await earn(randomUUID(), "2027-02-12", "42102");
  await earn(randomUUID(), "2027-04-09", "150300");
  const read = async () => (await (await query({ year })).json()) as Frame;
  expect((await read()).lines.cash?.[0]?.value).toBe("393403");
  await earn(id, "2027-01-02", "221001");
  const corrected = await read();
  expect(corrected.lines.cash?.[0]?.points.map((p) => p.value)).toEqual([
    "221001",
    "263103",
    "263103",
    "413403",
  ]);
  expect(corrected).not.toHaveProperty("entries");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.locator('nav a[href="#evolution"]').click();
  await expect(page.locator(".ev-readings")).toContainText("4,134.03");
  await capture("evolution-desktop", 1440, 900);
  await page.getByRole("slider").press("Home");
  await expect(page.locator(".ev-cursor")).toContainText("2027-01-31");
  await button("تكبير وتفاصيل").click();
  await expect(page.getByRole("dialog").locator("table")).toContainText(
    "2,210.01",
  );
  await page.keyboard.press("Escape");
  await button("شهر").click();
  await expect(page.locator(".ev-range")).toContainText("2027-04-01");
  await capture("evolution-mobile", 375, 812);
  await button("الفترة السابقة").click();
  await expect(page.locator(".ev-range")).toContainText("2027-03-01");
  await page
    .getByLabel("المجال", { exact: true })
    .selectOption({ label: "الأهداف السنوية" });
  await expect(page.locator(".ev-empty")).toBeVisible();
  await button("تخصيص المؤشرات").click();
  await page.getByLabel("الفترة الافتراضية").selectOption("month");
  await page.getByRole("checkbox", { name: "مجموعات فيسبوك" }).uncheck();
  await page
    .locator("summary")
    .filter({ hasText: "مؤشرات التطور المالي" })
    .click();
  await button("رفع المداخيل والمصاريف").click();
  await button("حفظ التفضيلات").click();
  await expect(page.getByText("تم حفظ التفضيلات")).toBeVisible();
  await page.reload();
  await expect(page.locator(".ev-main h2")).toHaveText("المداخيل والمصاريف");
  await expect(
    page
      .getByLabel("المجال", { exact: true })
      .locator("option")
      .filter({ hasText: "مجموعات فيسبوك" }),
  ).toHaveCount(0);
  await expect(button("شهر")).toHaveAttribute("aria-pressed", "true");
  await capture("evolution-small", 320, 680);
  expect((await query({ revision: 0, save: arrange() })).status()).toBe(409);
  expect((await read()).revision).toBe(1);
});
