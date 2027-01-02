import { randomBytes, randomUUID } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { expect } from "@playwright/test";
import { test } from "./annual-fixture";

test.use({
  viewport: { width: 390, height: 844 },
  userAgent:
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/135.0 Mobile Safari/537.36",
});

const keys = generateVAPIDKeys();
const env = {
  VAPID_PUBLIC_KEY: keys.publicKey,
  VAPID_PRIVATE_KEY: keys.privateKey,
  VAPID_SUBJECT: "https://example.org",
};
const prior = Object.keys(env).map((k) => [k, process.env[k]] as const);
test.beforeEach(() => {
  Object.assign(process.env, env);
});
test.afterEach(() => {
  for (const [k, v] of prior) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test("Android: reuse a matching subscription, revoke, recover from an interrupted registration and target just this phone", async ({
  page,
  annual: { origin },
}) => {
  // Real service worker, session, signed device cookie, endpoint checks and DB.
  // Only the browser push service and outbound provider delivery are simulated.
  const sample = {
    endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
    keys: {
      auth: randomBytes(16).toString("base64url"),
      p256dh: generateVAPIDKeys().publicKey,
    },
  };
  const area = page.locator(".notice-settings");
  const button = (name: string) =>
    area.getByRole("button", { name, exact: true });
  const status = area.getByRole("status");
  await page.goto(origin + "/#settings");
  await page.evaluate(
    async ({ sample, publicKey }) => {
      const reg = await navigator.serviceWorker.ready;
      if (
        reg.scope !== location.origin + "/" ||
        reg.active?.scriptURL !== location.origin + "/sw.js"
      )
        throw Error("missing root worker");
      const key = Uint8Array.from(
        atob(publicKey.replaceAll("-", "+").replaceAll("_", "/")),
        (s) => s.charCodeAt(0),
      );
      Object.defineProperty(window, "Notification", {
        value: {
          permission: "granted",
          requestPermission: async () => "granted",
        },
      });
      if (!("PushManager" in window))
        Object.defineProperty(window, "PushManager", { value: class {} });
      const counts = document.body.dataset;
      counts.calls = "0";
      counts.removed = "0";
      let present = true;
      const sub = {
        endpoint: sample.endpoint,
        options: { applicationServerKey: key.buffer },
        toJSON: () => sample,
        unsubscribe: async () => {
          counts.removed = "1";
          present = false;
          return true;
        },
      };
      Object.defineProperty(
        ServiceWorkerRegistration.prototype,
        "pushManager",
        {
          get: () => ({
            getSubscription: async () => (present ? sub : null),
            subscribe: async (options: PushSubscriptionOptionsInit) => {
              counts.calls = String(Number(counts.calls) + 1);
              if (
                !options.userVisibleOnly ||
                String(options.applicationServerKey) !== String(key)
              )
                throw Error("wrong options");
              if (present || counts.calls === "1")
                throw new DOMException(
                  "Registration failed - push service error",
                  "AbortError",
                );
              present = true;
              return sub;
            },
          }),
        },
      );
    },
    { sample, publicKey: keys.publicKey },
  );
  const tests: { device: string; delay?: number }[] = [];
  let saves = 0;
  await page.route("**/api/notifications", (route) => {
    const body = route.request().postDataJSON();
    if (body.action === "test") {
      tests.push(body);
      return route.fulfill({
        json: body.delay ? { scheduled: true } : { ok: true },
      });
    }
    if (body.action === "subscribe") saves++;
    return route.continue();
  });
  await area.locator("summary").click();
  await button("تفعيل هذا الجهاز").click();
  await expect(status).toContainText("تم تفعيل هذا الجهاز");
  await expect(page.locator("body")).toHaveAttribute("data-calls", "0");
  await expect(page.locator("body")).toHaveAttribute("data-removed", "0");
  await button("تجديد اشتراك هذا الجهاز").click();
  await expect(status).toBeVisible();
  await expect(
    area.locator(".notice-row").filter({ hasText: "Android" }),
  ).toHaveCount(1);
  await button("إرسال إشعار تجريبي").click();
  await expect(status).toContainText("قبلت خدمة الإرسال");
  await button("إلغاء الاشتراك").click();
  await expect(status).toContainText("تم إلغاء الاشتراك");
  await expect(page.locator("body")).toHaveAttribute("data-removed", "1");
  await button("تفعيل هذا الجهاز").click();
  await expect(status).toContainText("تم تفعيل هذا الجهاز");
  await expect(page.locator("body")).toHaveAttribute("data-calls", "2");
  expect(saves).toBe(3);
  await button("اختبار بعد 30 ثانية").click();
  await expect(status).toContainText("أغلق التطبيق");
  expect(tests).toHaveLength(2);
  expect(tests[1]).toMatchObject({ device: tests[0]!.device, delay: 30 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});
