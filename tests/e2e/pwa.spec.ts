import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import express from "express";
import { createApp } from "../../server/src/app";
import { closeBrowserServer } from "../isolated";
import { test } from "./annual-fixture";

async function controlled(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.ready).updateViaCache,
    ),
  ).toBe("none");
}
test("Chromium reads the standalone RTL manifest and the public icons", async ({
  page,
  request,
  context,
}) => {
  const root = await page.goto("/");
  expect(root?.headers()["cache-control"]).toBe("no-store");
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.headers()["content-type"]).toContain(
    "application/manifest+json",
  );
  expect(manifest.headers()["cache-control"]).toBe("no-store");
  const sw = await request.get("/sw.js");
  expect(sw.headers()["cache-control"]).toBe("no-store");
  expect(sw.headers()["content-type"]).toContain("javascript");
  await controlled(page);
  const cdp = await context.newCDPSession(page);
  const result = await cdp.send("Page.getAppManifest");
  expect(result.errors).toEqual([]);
  expect(JSON.parse(result.data!)).toMatchObject({
    id: "/",
    start_url: "/",
    scope: "/",
    name: "OSCAR OS",
    short_name: "OSCAR OS",
    display: "standalone",
    lang: "ar",
    dir: "rtl",
    icons: [
      { sizes: "192x192" },
      { sizes: "512x512" },
      { sizes: "512x512", purpose: "maskable" },
    ],
  });
  const icons = await page.evaluate(async () => {
    const manifest = await (await fetch("/manifest.webmanifest")).json();
    const files: string[] = manifest.icons.map(
      (icon: { src: string }) => icon.src,
    );
    files.push(
      document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')!
        .href,
    );
    return Promise.all(
      files.map(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      }),
    );
  });
  expect(icons).toEqual([
    [192, 192],
    [512, 512],
    [512, 512],
    [180, 180],
  ]);
  const { installabilityErrors } = await cdp.send(
    "Page.getInstallabilityErrors",
  );
  // Playwright runs in a private browser context where OS installation may be disabled.
  expect(
    installabilityErrors.filter((e) => e.errorId !== "in-incognito"),
  ).toEqual([]);
});

test("updated worker activates without a reload and the next navigation reads the new shell", async ({
  page,
}) => {
  const app = express();
  let updated = false;
  const worker = await readFile("dist/client/sw.js", "utf8");
  app.get("/sw.js", (_req, res) =>
    res
      .type("js")
      .set("cache-control", "no-store")
      .send(worker + (updated ? "\n// update" : "")),
  );
  app.get("/", (_req, res, next) => {
    if (!updated) return next();
    res.send("<title>Updated</title>");
  });
  app.use(createApp("dist/client", async () => false));
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    const origin = "http://127.0.0.1:" + addr.port;
    await page.goto(origin);
    await controlled(page);
    const draft = randomUUID();
    await page.locator("#password").fill(draft);
    updated = true;
    await page.evaluate(async () => {
      const sw = navigator.serviceWorker;
      const registration = await sw.ready;
      const switched = new Promise<void>((resolve) =>
        sw.addEventListener("controllerchange", () => resolve(), {
          once: true,
        }),
      );
      await registration.update();
      await switched;
    });
    await expect(page.locator("#password")).toHaveValue(draft);
    await page.goto(origin);
    await expect(page).toHaveTitle("Updated");
  } finally {
    await closeBrowserServer(server);
  }
});

test("offline launch is a static error and never substitutes a private API response", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await controlled(page);
  await context.setOffline(true);
  await expect(page.locator("#password")).toBeDisabled();
  expect(
    await page.evaluate(async () =>
      fetch("/api/session").then(
        () => "served",
        () => "unavailable",
      ),
    ),
  ).toBe("unavailable");
  const response = await page.reload();
  expect(response?.status()).toBe(503);
  expect(response?.headers()["cache-control"]).toBe("no-store");
  await expect(page.getByRole("heading")).toHaveText("تعذّر الاتصال");
  await expect(page.locator("form")).toHaveCount(0);
  await context.setOffline(false);
  await page.getByRole("link", { name: "إعادة المحاولة" }).click();
  await expect(page.locator("#password")).toBeEnabled();
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
});

test("owner installation is opt-in, hidden in standalone, with network-only logout and private requests", async ({
  page,
  context,
  annual: { origin },
}) => {
  await controlled(page);
  const install = page.getByRole("button", { name: "تثبيت التطبيق" });
  await page.evaluate(() => {
    const event = Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      {
        prompt: async () => {
          document.body.dataset.shown = "yes";
        },
        userChoice: Promise.resolve({ outcome: "dismissed" }),
      },
    );
    if (window.dispatchEvent(event)) throw Error("prompt not deferred");
  });
  await page.locator('nav a[href="#settings"]').click();
  await expect(install).toBeVisible();
  await expect(page.locator("body")).not.toHaveAttribute("data-shown", "yes");
  await install.click();
  await expect(page.locator("body")).toHaveAttribute("data-shown", "yes");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() =>
    Object.defineProperty(navigator, "userAgent", {
      value: "iPhone Safari/604.1",
    }),
  );
  await install.click();
  await expect(page.locator("#install-guide")).toContainText(
    "إضافة إلى الشاشة الرئيسية",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    375,
  );
  await context.setOffline(true);
  const blocked = page.getByRole("dialog", { name: "انقطع الاتصال بالإنترنت" });
  await expect(blocked).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(blocked).toBeVisible();
  await context.setOffline(false);
  await expect(blocked).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(install).toHaveCount(0);
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const media = match(query);
      if (query === "(display-mode: standalone)")
        Object.defineProperty(media, "matches", { value: true });
      return media;
    };
  });
  await page.reload();
  await expect(page.getByLabel("عملة العرض")).toBeVisible();
  await expect(install).toHaveCount(0);
  for (const path of [
    "session",
    "annual",
    "vault/security/keys",
    "annual/image/" + randomUUID(),
    "vault/files/" + randomUUID(),
  ]) {
    const result = page.waitForResponse(origin + "/api/" + path);
    await page.evaluate(async (p) => {
      if (p === "annual")
        await fetch("/api/annual", {
          method: "POST",
          headers: { "X-Oscar": "1", "Content-Type": "application/json" },
          body: JSON.stringify({ year: 2027 }),
        });
      else await fetch("/api/" + p);
    }, path);
    const response = await result;
    expect(response.fromServiceWorker()).toBe(false);
    expect(response.headers()["cache-control"]?.split(/, */)).toContain(
      "no-store",
    );
    if (path === "session" || path === "annual")
      expect(response.ok()).toBe(true);
  }
  const logout = page.waitForResponse(origin + "/api/logout");
  await page.locator(".preferences .logout").click();
  expect((await logout).fromServiceWorker()).toBe(false);
  await expect(page.locator("#password")).toBeVisible();
  await page.reload();
  await expect(page.locator("#password")).toBeEnabled();
  await expect(page.locator("nav")).toHaveCount(0);
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
});
