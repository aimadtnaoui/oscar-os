import { yearPosition } from "../client/src/calendar";
import { describe, expect, it } from "vitest";
import { readPort } from "../server/src/config";
import { centimes } from "../server/src/centimes";
import { localTime } from "../client/src/time";

describe("PORT", () => {
  it("uses the default only when the value is absent", () => {
    expect(readPort(undefined)).toBe(3000);
    expect(readPort("65535")).toBe(65535);
  });

  it.each(["", "0", "-1", "65536", "3.5", "1e3", "3000abc"])(
    "rejects %j",
    (value) => {
      expect(() => readPort(value)).toThrow("PORT");
    },
  );
});

describe("signed MAD centimes", () => {
  it("round-trips signed BIGINT limits and rejects overflow after arithmetic", () => {
    const min = centimes.parse("-9223372036854775808");
    const max = centimes.parse("9223372036854775807");
    expect([min, max]).toEqual([-(2n ** 63n), 2n ** 63n - 1n]);
    expect(centimes.safeParse((max + 1n).toString()).success).toBe(false);
    expect(centimes.safeParse((min - 1n).toString()).success).toBe(false);
  });

  it("retains exact values past Number.MAX_SAFE_INTEGER", () => {
    const total = centimes.parse("9007199254740993") + centimes.parse("-1");
    expect(total).toBe(9007199254740992n);
    expect(centimes.parse(total.toString())).toBe(total);
    expect(centimes.parse("0")).toBe(0n);
  });

  it.each([
    1,
    1.1,
    "0.10",
    "1e5",
    " 2",
    "-0",
    "02",
    "9223372036854775808",
    "-9223372036854775809",
  ])("rejects noncanonical or out-of-range values such as %j", (value) => {
    expect(centimes.safeParse(value).success).toBe(false);
  });
});

describe("Casablanca calendar", () => {
  it("crosses a year boundary at Moroccan midnight", () => {
    const before = localTime(new Date("2024-12-31T22:59:59Z"));
    const after = localTime(new Date("2024-12-31T23:00:00Z"));
    expect(before.time).toBe("23:59");
    expect(before.date).toContain("2024");
    expect(after.time).toBe("00:00");
    expect(after.date).toContain("2025");
  });

  it("handles the Moroccan clock change without a fixed offset", () => {
    expect(localTime(new Date("2024-03-10T01:59:00Z")).time).toBe("02:59");
    expect(localTime(new Date("2024-03-10T02:00:00Z")).time).toBe("02:00");
  });

  it("skips the missing hour when Morocco resumes UTC+1", () => {
    expect(localTime(new Date("2024-04-14T01:59:00Z")).time).toBe("01:59");
    expect(localTime(new Date("2024-04-14T02:00:00Z")).time).toBe("03:00");
  });

  it("supports leap days in future years", () => {
    expect(localTime(new Date("2028-02-29T10:00:00Z")).date).toMatch(
      /29.*2028/,
    );
  });
});

it("uses local civil days and leap years regardless of device offset", () => {
  const instant = new Date("2028-02-29T23:05:00Z");
  expect(yearPosition(instant, "Africa/Casablanca", 2027).elapsed).toBe(365);
  expect(yearPosition(instant, "UTC", 2028)).toEqual({
    days: 366,
    elapsed: 59,
    currentMonth: 1,
  });
  expect(yearPosition(instant, "Asia/Tokyo", 2028)).toEqual({
    days: 366,
    elapsed: 60,
    currentMonth: 2,
  });
  expect(yearPosition(instant, "UTC", 2029).elapsed).toBe(0);
});
