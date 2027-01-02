import { expect } from "@playwright/test";
import { test } from "./annual-fixture";
import { randomBytes } from "node:crypto";

const prior = process.env.VAULT_PEPPER;
test.beforeEach(() => {
  process.env.VAULT_PEPPER = randomBytes(32).toString("hex");
});
test.afterEach(() => {
  if (prior === undefined) delete process.env.VAULT_PEPPER;
  else process.env.VAULT_PEPPER = prior;
});

// Wait for each view's own content, not just the shared navigation shell.
test("RTL views fit phone, tablet and desktop and a late preferences conflict cannot reopen a locked tab", async ({
  page,
  annual: { capture, origin },
}) => {
  for (const [route, selector] of [
    ["dashboard", ".smart"],
    ["discipline", ".book .new-habit"],
    ["goals", ".a-empty"],
    ["goals/monthly", ".mp-head"],
    ["finance", ".a-cash"],
    ["evolution", ".ev[aria-busy=false]"],
    ["vault/moments", ".memory-gate form"],
    ["vault/security", '.v-lock input[type="password"]'],
    ["vault/ideas", ".v-quick"],
    ["vault/achievements", ".ac-head"],
    ["settings", ".preferences .session-row"],
  ] as const) {
    await page.goto(origin + "/#" + route);
    await expect(page.locator(selector).first(), route).toBeVisible();
    for (const [width, height] of [
      [360, 800],
      [768, 1024],
      [1440, 920],
    ] as const) {
      await capture(
        "audit-" + route.replace("/", "-") + "-" + width,
        width,
        height,
      );
      const overlaps = await page.evaluate(() => {
        const boxes = [
          ...document.querySelectorAll(
            "nav a, .notice-controls button, .mobile-settings, .year-picker, .v-tabs button",
          ),
        ]
          .filter(
            (el) => el.getClientRects().length && el.closest("dialog") === null,
          )
          .map((el) => el.getBoundingClientRect());
        return boxes.some((box, i) =>
          boxes
            .slice(i + 1)
            .some(
              (b) =>
                Math.min(box.right, b.right) - Math.max(box.left, b.left) > 1 &&
                Math.min(box.bottom, b.bottom) - Math.max(box.top, b.top) > 1,
            ),
        );
      });
      expect(overlaps, route + " at " + width).toBe(false);
    }
  }
  // Simulate a second tab locking after a conflicting write, while the
  // owner's old session snapshot is still travelling back to this tab.
  const snapshot = await (
    await page.request.get(origin + "/api/session")
  ).json();
  await page.route("**/api/settings", (r) =>
    r.fulfill({ status: 409, json: {} }),
  );
  let resume!: () => void;
  const waiting = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route("**/api/session", async (r) => {
    await waiting;
    await r.fulfill({ json: snapshot });
  });
  const pending = page.waitForRequest("**/api/session");
  await page.getByLabel("عملة العرض").selectOption("EUR");
  await pending;
  await page.evaluate(() => {
    const c = new BroadcastChannel("oscar-access");
    c.postMessage("locked");
    c.close();
  });
  await expect(page.locator("#password")).toBeVisible();
  const response = page.waitForResponse("**/api/session");
  resume();
  await (await response).finished();
  await expect(page.locator("#password")).toBeEnabled();
  await expect(page.locator("nav")).toHaveCount(0);
});
