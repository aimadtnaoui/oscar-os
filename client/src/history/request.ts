import { request } from "../access";
import { Blocked, conflict } from "./engine";

export async function replay<T>(path: string, body: unknown): Promise<T> {
  const res = await request(path, body);
  if (res.status === 401) window.dispatchEvent(new Event("oscar-expired"));
  if (res.status === 409) throw new Blocked(conflict);
  if (res.status === 422)
    throw new Blocked(
      (await res.json()).message ??
        "تعذّر تطبيق العملية بسبب ارتباطها بسجل آخر أو انتهاء الموعد.",
    );
  if (!res.ok) throw Error();
  return res.json();
}
