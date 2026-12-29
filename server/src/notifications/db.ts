import type {
  PoolConnection,
  RowDataPacket,
  ResultSetHeader,
} from "mysql2/promise";
import {
  defaults,
  preferences,
  type Preferences,
} from "../../../shared/notifications.js";
export type Connection = PoolConnection;
export async function rows(
  c: Connection,
  sql: string,
  args: (string | number)[] = [],
) {
  return (await c.execute<RowDataPacket[]>(sql, args))[0];
}
export async function write(
  c: Connection,
  sql: string,
  args: (string | number)[] = [],
) {
  return (await c.execute<ResultSetHeader>(sql, args))[0];
}
export async function config(
  c: Connection,
): Promise<{ revision: number; preferences: Preferences }> {
  const [r] = await rows(
    c,
    "SELECT revision,preferences FROM notification_settings WHERE id=1",
  );
  return r
    ? {
        revision: r.revision,
        preferences: preferences.parse(
          typeof r.preferences === "string"
            ? JSON.parse(r.preferences)
            : r.preferences,
        ),
      }
    : { revision: 0, preferences: defaults };
}
export async function deactivate(c: Connection, id: string) {
  await write(c, "UPDATE push_devices SET sealed=NULL WHERE device_id=?", [id]);
}
