import { moroccanTime } from "./notification-time";
import { expect, test } from "vitest";
import { localDay } from "../shared/discipline";
import { libraryYears } from "../client/src/vault/years";

test("both shelves reveal next year at Casablanca midnight on December 1", () => {
  const shelf = (wall: string) =>
    libraryYears(localDay(moroccanTime(wall)), [2025, 2033, 2033]);
  expect(shelf("2027-11-30T23:59")).toEqual([2033, 2027, 2026, 2025, 2024]);
  expect(shelf("2027-12-01T00:00")).toEqual([
    2033, 2028, 2027, 2026, 2025, 2024,
  ]);
  expect(shelf("2028-01-01T12:00")).toEqual([
    2033, 2028, 2027, 2026, 2025, 2024,
  ]);
  expect(libraryYears("2040-12-10", [2001, 2048]).slice(0, 3)).toEqual([
    2048, 2041, 2040,
  ]);
  expect(libraryYears("2040-12-10", [2001])).toContain(2001);
});
