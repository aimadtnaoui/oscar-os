import { stamp } from "../server/src/notifications/clock";

// Different Node 24 releases can carry different future Moroccan UTC offsets.
// Use only unambiguous times here. Transition instants have their own UTC fixtures.
export function moroccanTime(wall: string) {
  const date = new Date(wall + "Z");
  return new Date(+date + (+date - Date.parse(stamp(date) + "Z")));
}
