import { tick } from "../../server/src/notifications/tick";
import { test as base, expect } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { createApp } from "../../server/src/app";
import { hashPassword } from "../../server/src/owner/password";
import { closeBrowserServer, engines, isolatedDatabase } from "../isolated";

export const test = base.extend<{
  annualDay: string;
  annual: {
    capture: (name: string, width: number, height: number) => Promise<void>;
    origin: string;
    ownerPassword: string;
    stampJournal: (utc: string) => Promise<void>;
    notifyAt: (now: Date) => Promise<void>;
  };
}>({
  annualDay: "2027-04-15",
  annual: async ({ page, annualDay }, use) => {
    base.setTimeout(180000);
    const isolated = await isolatedDatabase(
      engines.find((e) => e.version === "12.3.4")!.image,
    );
    const password = randomBytes(24).toString("hex");
    const day = annualDay;
    const access = {
      database: isolated.db,
      hash: await hashPassword(password),
      origin: "",
      clock: () => new Date(day + "T09:30Z"),
    };
    const server = createApp("dist/client", isolated.db.ready, access).listen(
      0,
      "127.0.0.1",
    );
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const capture = async (name: string, width: number, height: number) => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      if (process.env.OSCAR_PREVIEWS) {
        await page.evaluate(() =>
          Promise.allSettled(
            document
              .getAnimations()
              .filter((a) => a.effect?.getTiming().iterations !== Infinity)
              .map((a) => a.finished),
          ),
        );
        await page.screenshot({
          path: join(process.env.OSCAR_PREVIEWS, name + ".png"),
          animations: "disabled",
          fullPage: name.startsWith("dashboard-"),
        });
      }
    };
    try {
      await once(server, "listening");
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error();
      access.origin = "http://127.0.0.1:" + addr.port;
      await isolated.bootstrap();
      await page.clock.setFixedTime(new Date(day + "T09:30Z"));
      await page.goto(access.origin + "/#goals");
      await page.locator("#password").fill(password);
      await page.locator("#password").press("Enter");
      await page.locator('nav a[href="#finance"]').waitFor();
      await use({
        capture,
        origin: access.origin,
        ownerPassword: password,
        // The isolated database clock is independent of the app and browser clocks.
        stampJournal: async (utc) => {
          await isolated.db.withSession(async (_, c) => {
            await c.execute("UPDATE annual_changes SET recorded_at = ?", [utc]);
          });
        },
        notifyAt: async (now) => {
          await tick(
            { ...access, clock: () => now },
            undefined,
            async () => "failed",
          );
        },
      });
      expect(errors).toEqual([]);
    } finally {
      await closeBrowserServer(server);
      await isolated.close();
    }
  },
});
