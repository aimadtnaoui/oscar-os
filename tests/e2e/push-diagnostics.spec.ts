import { test, expect } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { defaults } from "../../shared/notifications";

test("activation reports only safe stages and names in the existing alert", async ({
  page,
}) => {
  const marker = randomUUID();
  const publicKey = randomBytes(65).toString("base64url");
  let requests = 0;
  await page.route("**/api/session", (route) =>
    route.fulfill({
      json: {
        settings: {
          activeYear: 2027,
          timeZone: "Africa/Casablanca",
          currency: "MAD",
          hourCycle: 24,
          revision: 1,
        },
        years: [2027],
        remainingMs: 600000,
      },
    }),
  );
  await page.route("**/api/notifications", (route) => {
    const { action } = route.request().postDataJSON();
    if (action === "count") return route.fulfill({ json: { unread: 0 } });
    if (action === "subscribe") {
      requests++;
      if (requests === 1) return route.fulfill({ status: 403, body: marker });
      return route.fulfill({ json: { ok: true } });
    }
    if (requests === 2) return route.fulfill({ status: 503, body: marker });
    return route.fulfill({
      json: {
        publicKey,
        preferences: defaults,
        devices: [],
        reminders: [],
        revision: 0,
      },
    });
  });
  // Set up the simulated browser before React checks Push support. Headless
  // builds can deny notifications or omit PushManager regardless of grants.
  await page.addInitScript(() => {
    Object.defineProperty(window, "Notification", {
      value: { permission: "granted" },
    });
    Object.defineProperty(window, "PushManager", { value: class {} });
    Object.defineProperty(navigator, "serviceWorker", {
      value: Object.assign(new EventTarget(), { register: async () => ({}) }),
    });
  });
  await page.goto("/#settings");
  const area = page.locator(".notice-settings");
  await area.locator("summary").click();
  const button = area.getByRole("button", {
    name: "تفعيل هذا الجهاز",
    exact: true,
  });
  await expect(button).toBeVisible();
  const alert = area.getByRole("alert");
  async function attempt(step: string) {
    await page.evaluate(
      ({ step, marker }) => {
        Notification.requestPermission = async () =>
          step === "DENIED" ? "denied" : "granted";
        const decode = window.atob;
        if (step === "VAPID")
          window.atob = () => {
            window.atob = decode;
            throw new DOMException(marker, "InvalidCharacterError");
          };
        Object.defineProperty(navigator.serviceWorker, "getRegistration", {
          configurable: true,
          value: async () => {
            if (step === "SW") throw new DOMException(marker, "SecurityError");
            if (step === "MISSING") return undefined;
            return {
              active: step !== "INACTIVE",
              pushManager: {
                async getSubscription() {
                  if (step === "LOOKUP")
                    throw new DOMException(marker, "InvalidStateError");
                  if (step === "UNSUB")
                    return {
                      options: {},
                      unsubscribe: async () => {
                        throw new DOMException(marker, "NetworkError");
                      },
                    };
                  return null;
                },
                async subscribe() {
                  if (step === "SUB")
                    throw new DOMException(marker, "AbortError");
                  if (step === "UNKNOWN")
                    throw new DOMException(marker, marker);
                  return {
                    toJSON: () =>
                      step === "DATA"
                        ? {}
                        : {
                            endpoint: "https://example.invalid/" + marker,
                            keys: { auth: marker, p256dh: marker },
                          },
                  };
                },
              },
            };
          },
        });
      },
      { step, marker },
    );
    await button.click();
  }
  for (const [step, name] of Object.entries({
    DENIED: "PermissionDenied",
    SW: "SecurityError",
    MISSING: "RegistrationMissing",
    INACTIVE: "WorkerInactive",
    VAPID: "InvalidCharacterError",
    LOOKUP: "InvalidStateError",
    UNSUB: "NetworkError",
    SUB: "AbortError",
    UNKNOWN: "UnknownError",
    DATA: "DataError",
    API: "HTTPError (HTTP 403)",
    REFRESH: "HTTPError (HTTP 503)",
  })) {
    await attempt(step);
    await expect(alert).toContainText(
      "PUSH-" + (step === "UNKNOWN" ? "SUB" : step) + " · " + name,
    );
    await expect(alert).not.toContainText(marker);
    await expect(alert).not.toContainText(publicKey);
    expect(requests).toBe(step === "REFRESH" ? 2 : step === "API" ? 1 : 0);
  }
  await attempt("success");
  await expect(area.getByRole("status")).toHaveText("تم تفعيل هذا الجهاز.");
  await expect(alert).toHaveCount(0);
});
