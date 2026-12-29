import { useState } from "react";
import { ArrowDown, ArrowUp, RotateCcw } from "lucide-react";
import {
  axes,
  registry,
  arrange,
  available,
  intervals,
  periods,
  type Layout,
  type Interval,
} from "../../../shared/evolution";
import { Dialog } from "./Dialog";

function toggle<T>(items: T[], id: T) {
  return items.includes(id) ? items.filter((i) => i !== id) : [...items, id];
}
function move<T>(items: T[], id: T, next: T) {
  const list = items.slice();
  list[items.indexOf(id)] = next;
  list[items.indexOf(next)] = id;
  return list;
}
export function Preferences({
  initial,
  save,
  close,
}: {
  initial: Layout;
  save: (l: Layout) => Promise<void>;
  close: () => void;
}) {
  const [draft, set] = useState(initial),
    [error, fail] = useState(""),
    [pending, wait] = useState(false);
  const patch = (changes: Partial<Layout>) => set({ ...draft, ...changes });
  function row<T extends string>(
    id: T,
    name: string,
    ids: T[],
    hidden: T[],
    switching: () => void,
    reorder: (next: T) => void,
  ) {
    const i = ids.indexOf(id);
    return (
      <div key={id} className="ev-setting">
        <label>
          <input
            type="checkbox"
            checked={!hidden.includes(id)}
            onChange={switching}
          />
          {name}
        </label>
        <button
          disabled={!i}
          aria-label={"رفع " + name}
          onClick={() => reorder(ids[i - 1]!)}
        >
          <ArrowUp size={16} />
        </button>
        <button
          disabled={i === ids.length - 1}
          aria-label={"خفض " + name}
          onClick={() => reorder(ids[i + 1]!)}
        >
          <ArrowDown size={16} />
        </button>
      </div>
    );
  }
  const valid = available(draft).length > 0;
  return (
    <Dialog
      title="تخصيص المؤشرات"
      close={() => {
        if (!pending) close();
      }}
    >
      <fieldset disabled={pending}>
        <label className="ev-between">
          الفترة الافتراضية
          <select
            value={draft.period}
            onChange={(e) => patch({ period: e.target.value as Interval })}
          >
            {periods.map((p) => (
              <option key={p} value={p}>
                {intervals[p]}
              </option>
            ))}
          </select>
        </label>
        {draft.axes.map((a) => {
          const ids = draft.metrics.filter((m) => registry[m].axis === a);
          return (
            <section key={a}>
              {row(
                a,
                axes[a],
                draft.axes,
                draft.hiddenAxes,
                () => patch({ hiddenAxes: toggle(draft.hiddenAxes, a) }),
                (next) => patch({ axes: move(draft.axes, a, next) }),
              )}
              <details>
                <summary>مؤشرات {axes[a]}</summary>
                {ids.map((m) =>
                  row(
                    m,
                    registry[m].title,
                    ids,
                    draft.hidden,
                    () => patch({ hidden: toggle(draft.hidden, m) }),
                    (next) => patch({ metrics: move(draft.metrics, m, next) }),
                  ),
                )}
              </details>
            </section>
          );
        })}
        <div className="ev-save">
          {(!valid || error) && (
            <p role="alert">{error || "أبقِ مؤشرًا واحدًا على الأقل ظاهرًا."}</p>
          )}
          <div className="ev-between">
            <button onClick={() => set(arrange())}>
              <RotateCcw size={15} />
              استعادة الافتراضي
            </button>
            <button
              className="ev-gold"
              disabled={!valid}
              onClick={async () => {
                wait(true);
                fail("");
                try {
                  await save(draft);
                } catch (e) {
                  fail(e instanceof Error ? e.message : "تعذّر الحفظ.");
                } finally {
                  wait(false);
                }
              }}
            >
              {pending ? "جارٍ الحفظ…" : "حفظ التفضيلات"}
            </button>
          </div>
        </div>
      </fieldset>
    </Dialog>
  );
}
