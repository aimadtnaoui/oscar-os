import { it, expect } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { generateVAPIDKeys } from "web-push";
import { release, stamp, windowAt } from "../server/src/notifications/clock";
import { deadlines } from "../server/src/notifications/schedule";
import { authorized } from "../server/src/notifications/actions";
import {
  hash,
  outcome,
  packet,
  seal,
  validSubscription,
  vapid,
} from "../server/src/notifications/push";
import {
  preferences,
  defaults,
  command,
  categories,
} from "../shared/notifications";
import { balance } from "../shared/annual/money";
import { report } from "../shared/annual/reports";
import { validate } from "../shared/annual/validate";
import type { Entry, Book } from "../shared/annual/model";
import { progress } from "../shared/annual/progress";
import { nextYear } from "../server/src/annual/transition";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const today = "2027-04-15";
const book = (entries: Entry[]): Book => ({
  year: 2027,
  today,
  entries,
  initialized: true,
  revision: 0,
});
const due = (entries: Entry[]) =>
  deadlines(book(entries), today, new Set(categories), defaults);
it("honours Casablanca's skipped and repeated hours and deferred times over New Year", () => {
  expect(preferences.parse(defaults)).toEqual(defaults);
  const q = defaults.quiet;
  expect(release("2027-12-31T23:00", q)).toBe("2028-01-01T10:00");
  expect(release("2028-01-01T10:00", q)).toBe("2028-01-01T10:00");
  const morning = windowAt(new Date("2027-02-15T10:00Z"), q);
  expect(morning.silent).toBe(false);
  expect(morning.due("2027-02-14T23:01")).toBe(true);
  expect(morning.due("2027-02-14T22:59")).toBe(false);
  expect(windowAt(new Date("2027-02-15T09:59Z"), q).silent).toBe(true);
  expect(
    release("2027-04-14T12:00", {
      enabled: true,
      start: "12:00",
      end: "13:00",
    }),
  ).toBe("2027-04-14T13:00");
  const disabled = { ...q, enabled: false };
  expect(stamp(new Date("2024-03-10T01:30Z"))).toBe(
    stamp(new Date("2024-03-10T02:30Z")),
  );
  expect(
    windowAt(new Date("2024-04-14T02:00Z"), disabled).due("2024-04-14T02:30"),
  ).toBe(true);
});
it("permits undated debts without backdating cash, inventing a deadline or losing carry", () => {
  const loan: Entry = {
    id: randomUUID(),
    kind: "loan",
    amount: "13005",
    name: "أ",
    note: "سبب",
  };
  const old: Entry = { ...loan, kind: "legacy", id: randomUUID() };
  const items = [loan, old];
  validate(items, 2027, today);
  const totals = balance(items);
  expect(totals.cash).toBe(13005n);
  expect(totals.debt).toBe(26010n);
  expect(report(totals.ledger, "2027-04", 0n, today).loans).toBe(0n);
  expect(report(totals.ledger, "2027", 0n, today).loans).toBe(13005n);
  expect(balance(nextYear(items, 2028, [])).debt).toBe(26010n);
  expect(due(items)).toEqual([]);
  expect(
    progress(
      { id: "x", kind: "goal", name: "x", area: "life", mode: "clean" },
      book(items),
    ).blocked,
  ).toBe(true);
  expect(() =>
    validate([{ ...loan, deadline: "2027-04-10", day: today }], 2027, today),
  ).toThrow();
});
it("rechecks revised deadlines, partial repayments and completed purchases, with no month inference", () => {
  const loan: Entry = {
    id: "d",
    kind: "loan",
    amount: "500",
    name: "دين",
    deadline: "2027-04-18",
  };
  const pay: Entry = {
    id: "p",
    kind: "pay",
    ref: "d",
    day: today,
    amount: "499",
  };
  const goal: Entry = {
    id: "g",
    kind: "goal",
    mode: "purchase",
    name: "شراء",
    month: "2027-04",
    amount: "50",
  };
  expect(due([loan, pay, goal]).map((n) => n.category)).toEqual(["debt"]);
  expect(due([{ ...loan, deadline: "2027-04-20" }, pay])).toEqual([]);
  const dated = { ...goal, deadline: "2027-04-22" };
  expect(
    due([loan, { ...pay, amount: "500" }, dated]).map((n) => n.category),
  ).toEqual(["goal"]);
  expect(
    due([dated, { id: "b", kind: "buy", goal: "g", amount: "50", day: today }]),
  ).toEqual([]);
});
it("honours salary advances and the latest actual protein session", () => {
  const staff: Entry = {
    id: "s",
    name: "موظف",
    kind: "staff",
    day: "2027-04-01",
    due: 18,
    amount: "600",
  };
  const treatment: Entry = { id: "t", kind: "treatment", day: "2027-01-15" };
  expect(due([staff, treatment]).map((n) => n.category)).toEqual([
    "salary",
    "protein",
  ]);
  expect(
    due([
      staff,
      treatment,
      { ...treatment, id: "new", day: today },
      {
        id: "a",
        kind: "advance",
        ref: "s",
        month: "2027-04",
        day: today,
        amount: "600",
      },
    ]),
  ).toEqual([]);
});
it("requires independent cron authorization and validates HTTPS push service endpoints and encrypted credentials", () => {
  const secret = randomBytes(32).toString("hex");
  expect(authorized(undefined, secret)).toBe(false);
  expect(authorized("x", "x")).toBe(false);
  expect(authorized(secret, secret)).toBe(true);
  const keys = { ...generateVAPIDKeys(), subject: "https://example.org" };
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
    keys: {
      auth: randomBytes(16).toString("base64url"),
      p256dh: generateVAPIDKeys().publicKey,
    },
  };
  expect(
    command.safeParse({ action: "subscribe", subscription: sub, label: "هاتف" })
      .success,
  ).toBe(true);
  expect(validSubscription(sub)).toBe(true);
  for (const endpoint of [
    "https://127.0.0.1/a",
    "https://fcm.googleapis.com.bad.test/path",
    "http://fcm.googleapis.com/a",
    "https://me@web.push.apple.com/a",
  ])
    expect(validSubscription({ ...sub, endpoint })).toBe(false);
  const env = {
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: keys.subject,
  };
  expect(vapid(env)?.publicKey).toBe(keys.publicKey);
  expect(
    vapid({ ...env, VAPID_PUBLIC_KEY: generateVAPIDKeys().publicKey }),
  ).toBeUndefined();
  const data = seal(sub, keys);
  expect(data).not.toContain(sub.keys.auth);
  expect(data).not.toContain(sub.endpoint);
  expect(() => packet(hash("wrong"), data, keys, false)).toThrow();
  const payload = packet(hash(sub.endpoint), data, keys, false);
  const probe = packet(hash(sub.endpoint), data, keys, true);
  expect(probe.headers.Urgency).toBe("high");
  expect(probe.headers.Topic).toBe("oscar-test");
  expect(probe.headers["Content-Encoding"]).toBe("aes128gcm");
  const device = hash(sub.endpoint);
  expect(command.safeParse({ action: "test", device, delay: 30 }).success).toBe(
    true,
  );
  expect(command.safeParse({ action: "test", device, delay: 31 }).success).toBe(
    false,
  );
  expect(payload.headers.Authorization).toMatch(/^vapid /);
  expect(payload.headers["Content-Encoding"]).toBe("aes128gcm");
  expect([201, 404, 410, 429, 500, 403].map(outcome)).toEqual([
    "sent",
    "expired",
    "expired",
    "retry",
    "retry",
    "failed",
  ]);
});
it("push displays a fixed message and a fixed in-app path for arbitrary payloads", async () => {
  const events: Record<string, (e: unknown) => void> = {};
  let shown = "",
    opened = "";
  const self = {
    addEventListener: (name: string, fn: (e: unknown) => void) =>
      (events[name] = fn),
    clients: {
      matchAll: async () => [],
      openWindow: (url: string) => {
        opened = url;
      },
    },
    registration: {
      showNotification: async (title: string, options: unknown) => {
        shown = JSON.stringify({ title, options });
      },
    },
  };
  runInNewContext(readFileSync("client/public/sw.js", "utf8"), { self });
  const bad = randomUUID();
  let done = Promise.resolve();
  const waitUntil = (p: Promise<void>) => {
    done = p;
  };
  events.push!({ waitUntil, data: { text: () => bad } });
  await done;
  expect(shown).toContain("OSCAR OS");
  expect(shown).not.toContain(bad);
  events.push!({ waitUntil, data: { text: () => "test" } });
  await done;
  expect(shown).toContain("هذا إشعار تجريبي.");
  expect(shown).toContain("oscar-test");
  events.notificationclick!({
    waitUntil,
    notification: { close() {}, data: { url: "https://example.org" } },
  });
  await done;
  expect(opened).toBe("/#notifications");
});
