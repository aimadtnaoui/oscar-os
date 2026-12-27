import { expect, test } from "@playwright/test";

for (const [width, height] of [
  [390, 844],
  [1366, 768],
] as const) {
  test(`Arabic shell and live health dialog at ${width}px`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date("2027-01-03T09:30:00Z"));
    await page.goto("/");
    await expect(page.locator('html[lang="ar"][dir="rtl"]')).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "تسجيل الدخول" }),
    ).toBeVisible();
    await expect(page.locator("time")).toHaveText(/^\d{2}:30$/);
    if (width > 880) await expect(page.getByText(/2027/)).toBeVisible();
    const field = page.getByLabel("كلمة المرور", { exact: true });
    await expect(field).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "إظهار كلمة المرور" }).click();
    await expect(field).toHaveAttribute("type", "text");
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const button = page.getByRole("button", { name: "النظام متصل" });
    await button.click();
    const dialog = page.getByRole("dialog", { name: "حالة النظام" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("status")).toHaveText("النظام متصل");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test.describe("Moroccan local time away from Morocco", () => {
  test.use({ timezoneId: "America/Los_Angeles" });
  test("displays the Casablanca day and year independently of the device zone", async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date("2024-12-31T23:05:00Z"));
    await page.goto("/");
    await expect(page.locator("time")).toHaveText("00:05");
    await expect(page.getByText(/2025/)).toBeVisible();
  });
});

test("a malformed health response never reports success and retry uses the real API", async ({
  page,
}) => {
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "unknown" } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "تعذّر الاتصال" }).click();
  await page.unroute("**/api/health");
  await page.getByRole("button", { name: "إعادة الفحص" }).click();
  await expect(page.getByRole("status")).toHaveText("النظام متصل");
  await page.getByRole("button", { name: "إغلاق" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("only built client assets are served", async ({ request }) => {
  for (const path of [
    "/.env",
    "/package.json",
    "/server/src/index.js",
    "/src/main.tsx",
  ]) {
    expect((await request.get(path)).status()).toBe(404);
  }
});

test("recovers from loss of connectivity on the next network event", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "النظام متصل" })).toBeVisible();
  await context.setOffline(true);
  await expect(
    page.getByRole("button", { name: "تعذّر الاتصال" }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "النظام متصل" })).toBeVisible();
});

test("production shell remains live without database configuration", async ({
  request,
}) => {
  const ready = await request.get("/api/ready");
  expect(ready.status()).toBe(503);
  expect(await ready.json()).toEqual({ status: "unavailable" });
  expect((await request.get("/api/health")).status()).toBe(200);
  expect((await request.get("/")).status()).toBe(200);
});
