import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { defaults } from "../../shared/notifications";

test("activation reports only safe stages and names in the existing alert", async ({
  page,
}) => {
  const marker = randomUUID();
  const publicKey = generateVAPIDKeys().publicKey;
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
      return route.fulfill({ json: { registered: marker } });
    }
    if (requests === 2) return route.fulfill({ status: 503, body: marker });
    return route.fulfill({
      json: {
        publicKey,
        preferences: defaults,
        devices:
          requests > 3
            ? [{ id: marker, current: true, registered: 0, label: "Android" }]
            : [],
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
      value: Object.assign(new EventTarget(), {
        register: async () => undefined,
      }),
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
        Object.defineProperty(Notification, "permission", {
          configurable: true,
          value: step === "DENIED" ? "default" : "granted",
        });
        Notification.requestPermission = async () =>
          step === "DENIED" ? "denied" : "granted";
        Object.defineProperty(navigator, "onLine", {
          configurable: true,
          value: step !== "OFFLINE",
        });
        let old = ["REFRESH", "COOKIE", "success"].includes(step);
        let mismatch = false;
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
            const worker = Object.assign(new EventTarget(), {
              state: step === "API" ? "activating" : "activated",
              scriptURL: location.origin + "/sw.js",
            });
            if (step === "API")
              Object.defineProperty(navigator.serviceWorker, "ready", {
                configurable: true,
                value: new Promise<void>((resolve) =>
                  setTimeout(() => {
                    worker.state = "activated";
                    worker.dispatchEvent(new Event("statechange"));
                    resolve();
                  }, 120),
                ),
              });
            return {
              scope: location.origin + (step === "SCOPE" ? "/other/" : "/"),
              active: step === "INACTIVE" ? null : worker,
              pushManager: {
                async getSubscription() {
                  if (worker.state !== "activated") throw Error("early read");
                  if (old)
                    return {
                      endpoint: "https://example.invalid/" + marker,
                      options: { applicationServerKey: null },
                      expirationTime:
                        step === "success" ? Date.now() - 1000 : null,
                      unsubscribe: async () => {
                        if (
                          step === "COOKIE" ||
                          (step === "REFRESH" && !mismatch)
                        )
                          throw Error("hidden key must be preserved");
                        old = false;
                        return true;
                      },
                    };
                  if (step === "LOOKUP")
                    throw new DOMException(marker, "InvalidStateError");
                  if (step === "UNSUB")
                    return {
                      options: { applicationServerKey: new ArrayBuffer(65) },
                      unsubscribe: async () => {
                        throw new DOMException(marker, "NetworkError");
                      },
                    };
                  return null;
                },
                async subscribe() {
                  if (old && step === "REFRESH") {
                    mismatch = true;
                    throw new DOMException(
                      "A subscription with a different applicationServerKey already exists",
                      "InvalidStateError",
                    );
                  }
                  if (old && step === "success")
                    throw Error("expired registration");
                  if (step === "STORAGE")
                    throw new DOMException(
                      "Registration failed - storage error " + marker,
                      "AbortError",
                    );
                  if (step === "NETWORK")
                    throw new DOMException(
                      "Registration failed - could not connect to push server " +
                        marker,
                      "AbortError",
                    );
                  if (step === "SERVICE")
                    throw new DOMException(
                      "Registration failed - push service not available " +
                        marker,
                      "AbortError",
                    );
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
    OFFLINE: "NetworkError",
    SW: "SecurityError",
    MISSING: "RegistrationMissing",
    INACTIVE: "WorkerInactive",
    SCOPE: "WorkerScopeMismatch",
    VAPID: "InvalidCharacterError",
    LOOKUP: "InvalidStateError",
    UNSUB: "NetworkError",
    SUB: "AbortError",
    STORAGE: "AbortError",
    SERVICE: "AbortError",
    NETWORK: "AbortError",
    UNKNOWN: "UnknownError",
    DATA: "DataError",
    API: "HTTPError (HTTP 403)",
    REFRESH: "HTTPError (HTTP 503)",
    COOKIE: "InvalidStateError",
  })) {
    await attempt(step);
    const reason = ["STORAGE", "NETWORK", "SERVICE"].includes(step);
    const stage =
      step === "UNKNOWN" || reason
        ? "SUB"
        : step === "COOKIE"
          ? "REFRESH"
          : step;
    await expect(alert).toContainText("PUSH-" + stage + " · " + name);
    if (reason) await expect(alert).toContainText(step);
    await expect(alert).not.toContainText(marker);
    await expect(alert).not.toContainText(publicKey);
    expect(requests).toBe(
      step === "COOKIE" ? 3 : step === "REFRESH" ? 2 : step === "API" ? 1 : 0,
    );
  }
  await attempt("success");
  await expect(area.getByRole("status")).toHaveText("تم تفعيل هذا الجهاز.");
  await expect(alert).toHaveCount(0);
});
