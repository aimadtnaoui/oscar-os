import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";

test("search selects the source year on activation only and opens the matching reminder", async ({
  page,
  annual: { origin },
}) => {
  const name = "تجربة السنة";
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.locator(".a-empty input").setInputFiles({
    name: "sample.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        year: 2027,
        goals: [
          {
            id: randomUUID(),
            kind: "goal",
            mode: "purchase",
            name,
            area: "main",
            amount: "10000",
            art: "car",
          },
        ],
      }),
    ),
  });
  await expect(page.locator(".a-feature")).toBeVisible();
  await button("اختيار السنة، 2027").click();
  await button("إضافة سنة 2028").click();
  await expect(button("اختيار السنة، 2028")).toBeVisible();
  await button("البحث الشامل").click();
  const term = page.getByLabel("كلمة البحث");
  const result = page.locator(".find-result");
  await term.fill(name);
  await expect(result).toContainText("2027");
  await expect(page.locator(".year-picker")).toContainText("2028");
  await result.click();
  await expect(page.locator(".a-drawer")).toContainText(name);
  await expect(page.locator(".year-picker")).toContainText("2027");
  await button("إغلاق").click();
  const title = "تذكير البحث";
  const res = await page.request.post(origin + "/api/notifications", {
    headers: { origin, "X-Oscar": "1" },
    data: {
      action: "remind",
      reminder: {
        key: randomUUID(),
        revision: 0,
        title,
        note: "",
        at: "2027-07-01T11:00",
      },
    },
  });
  expect(res.ok()).toBe(true);
  await button("البحث الشامل").click();
  await term.fill(title);
  await result.click();
  await expect(
    page.locator(".notice-settings").getByLabel("العنوان"),
  ).toHaveValue(title);
  expect(new URL(page.url()).hash).toBe("#settings");
});
