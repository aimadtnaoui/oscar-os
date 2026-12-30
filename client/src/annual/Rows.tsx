import { GoalImage } from "./GoalImage";
import { ArrowUpLeft } from "lucide-react";
import { byDay, type Entry } from "../../../shared/annual/model";
import { groupAmounts } from "../../../shared/annual/reports";
import { mad, number, photoUrl, title, units, type Context } from "./common";
export function Rows({ rows, context }: { rows: Entry[]; context: Context }) {
  if (!rows.length) return <p className="a-muted">لا سجلات بعد.</p>;
  return (
    <div className="a-rows">
      {[...rows]
        .sort(byDay)
        .reverse()
        .map((e) => (
          <button key={e.id} onClick={() => context.inspect(e)}>
            {e.photo && <GoalImage src={photoUrl(e.photo)} alt="" />}
            <span>
              <strong>{title(e, context.book.entries)}</strong>
              <small>
                {[
                  e.day,
                  e.time,
                  e.category && e.name ? e.category : "",
                  e.month,
                  e.note,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            <bdi>
              {e.amount !== undefined
                ? mad(e.amount)
                : e.count !== undefined
                  ? number(e.count)
                  : e.kind === "measure"
                    ? units(e.value!)
                    : e.done
                      ? "مكتملة"
                      : e.expected
                        ? mad(e.expected)
                        : ""}
            </bdi>
            <ArrowUpLeft size={15} />
          </button>
        ))}
    </div>
  );
}
export function Breakdown({ rows }: { rows: Entry[] }) {
  return (
    <div className="a-break">
      {groupAmounts(rows).map(({ name: label, value: total }) => (
        <div key={label}>
          <span>{label}</span>
          <bdi>{mad(total)}</bdi>
        </div>
      ))}
    </div>
  );
}
