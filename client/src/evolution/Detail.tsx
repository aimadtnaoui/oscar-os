import { GoalImage } from "../annual/GoalImage";
import { useState } from "react";
import { weekday } from "../../../shared/discipline";
import {
  registry,
  visible,
  type Metric,
  type Frame,
  type Series,
  type Unit,
} from "../../../shared/evolution";
import { photoUrl } from "../annual/common";
import { Chart, Empty, delta, format, palette } from "./Chart";

function Heat({ days }: { days: NonNullable<Frame["days"]> }) {
  const [selected, pick] = useState(days.at(-1));
  if (!selected) return <Empty />;
  const describe = (d: typeof selected) =>
    !d.total
      ? "غير مبرمج"
      : d.done + " من " + d.total + " · " + d.percent + "%";
  return (
    <>
      <div className="ev-stat">
        <bdi>{selected.day}</bdi>
        <span aria-live="polite">{describe(selected)}</span>
      </div>
      <div className="ev-scroll">
        <div
          className="ev-heat"
          style={{
            gridTemplateColumns:
              "repeat(" +
              Math.ceil((days.length + weekday(days[0]!.day)) / 7) +
              ",minmax(12px,1fr))",
          }}
        >
          {days.map((d, i) => (
            <button
              key={d.day}
              style={{
                gridRowStart: i ? undefined : weekday(d.day) + 1,
                backgroundColor:
                  d.percent === null
                    ? undefined
                    : d.percent === 0
                      ? "#564239"
                      : "rgb(223 188 117 / " + (0.2 + 0.008 * d.percent) + ")",
              }}
              aria-label={d.day + " " + describe(d)}
              aria-pressed={selected === d}
              title={d.day + " " + describe(d)}
              onPointerEnter={() => pick(d)}
              onFocus={() => pick(d)}
              onClick={() => pick(d)}
            />
          ))}
        </div>
      </div>
      <small>
        الخانة الفارغة يوم غير مبرمج. البنيّ صفر إنجاز، والذهبيّ الأشدّ التزام
        كامل.
      </small>
    </>
  );
}
function Photos({ list }: { list: NonNullable<Frame["photos"]> }) {
  const [first, pickFirst] = useState(list[0]),
    [last, pickLast] = useState(list.findLast((p) => p.day !== first?.day));
  if (!first || !last)
    return <Empty>تحتاج المقارنة إلى صورتين مسجّلتين في تاريخين مختلفين.</Empty>;
  return (
    <div className="ev-photos">
      {[first, last].map((photo, i) => (
        <div key={i}>
          <select
            aria-label={i ? "الصورة الثانية" : "الصورة الأولى"}
            value={photo.id}
            onChange={(e) =>
              (i ? pickLast : pickFirst)(
                list.find((p) => p.id === e.target.value),
              )
            }
          >
            {list.map((p) => (
              <option
                key={p.id}
                disabled={p.day === (i ? first : last).day}
                value={p.id}
              >
                {p.day} · {p.label}
              </option>
            ))}
          </select>
          <GoalImage
            alt={photo.label + " " + photo.day}
            src={photoUrl(photo.id)}
            loading="lazy"
          />
        </div>
      ))}
    </div>
  );
}
function statuses(rows: NonNullable<Frame["goals"]>) {
  return (["مكتمل", "قيد الإنجاز", "لم يبدأ"] as const).map((status) => {
    const matches = rows.filter((r) => r.status === status);
    return (
      <div key={status} className="ev-status">
        <div className="ev-between">
          <b>{status}</b>
          <bdi>
            {matches.length} / {rows.length}
          </bdi>
        </div>
        <progress max={rows.length} value={matches.length} />
        <small>{matches.map((r) => r.name).join("، ")}</small>
      </div>
    );
  });
}
function Individual({ rows }: { rows: NonNullable<Frame["goals"]> }) {
  const [id, pick] = useState(rows[0]?.id);
  const g = rows.find((r) => r.id === id);
  if (!g) return <Empty />;
  const s = g.series;
  return (
    <>
      <select
        aria-label="الهدف"
        value={g.id}
        onChange={(e) => pick(e.target.value)}
      >
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      <div className="ev-stat">
        <strong>{g.status}</strong>
        <span>{g.detail}</span>
      </div>
      {s && <bdi>{format(s.value, s.unit!)}</bdi>}
      {s?.points.length ? (
        <Chart key={g.id} title={g.name} lines={[s]} unit={s.unit!} sparse />
      ) : (
        <Empty>لا توجد سلسلة قياسات مؤرّخة لهذا الهدف.</Empty>
      )}
    </>
  );
}
function Comparison({
  frame: f,
  metric: m,
  unit,
}: {
  frame: Frame;
  metric: Metric;
  unit: Unit;
}) {
  const rows = f.lines[m] ?? [];
  const years = rows[0]?.points.map((p) => p.day) ?? [];
  const [a, setA] = useState(years.at(-2)),
    [b, setB] = useState(years.at(-1));
  if (!a || !b) return <small>تحتاج المقارنة إلى سنتين مسجلتين.</small>;
  return (
    <div className="ev-compare">
      <h3>مقارنة سنتين</h3>
      <div className="ev-between">
        {[a, b].map((year, i) => (
          <select
            key={i}
            aria-label={i ? "السنة الثانية" : "السنة الأولى"}
            value={year}
            onChange={(e) => {
              if (e.target.value === (i ? a : b)) (i ? setA : setB)(year);
              (i ? setB : setA)(e.target.value);
            }}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y.slice(0, 4)}
                {y.endsWith("12-31") ? "" : " · حتى " + y}
              </option>
            ))}
          </select>
        ))}
      </div>
      {rows.map((s) => {
        const read = (year: string) =>
          s.points.find((p) => p.day === year)?.value ?? null;
        return (
          <div key={s.name}>
            <small>{s.name}</small>
            <div className="ev-between">
              <bdi>{format(read(a), unit)}</bdi>
              <bdi>{format(read(b), unit)}</bdi>
            </div>
            <small>
              التغير <bdi>{delta(read(b), read(a), unit) ?? "—"}</bdi>
            </small>
          </div>
        );
      })}
      {(!a.endsWith("12-31") || !b.endsWith("12-31")) && (
        <p>السنة الجارية غير مكتملة. المقارنة حتى اليوم فقط.</p>
      )}
    </div>
  );
}
function Reading({ s, unit, color }: { s: Series; unit: Unit; color: string }) {
  const d = delta(s.value, s.previous, unit);
  return (
    <div>
      <div className="ev-name">
        <i style={{ backgroundColor: color }} />
        {s.name}
      </div>
      <strong>
        <bdi>{format(s.value, unit)}</bdi>
      </strong>
      {d !== null && (
        <small>
          التغير <bdi>{d}</bdi>
        </small>
      )}
      {s.description && <small>{s.description}</small>}
    </div>
  );
}
function Lines({ f, m }: { f: Frame; m: Metric }) {
  const def = registry[m],
    unit = def.unit;
  const base = f.lines[m] ?? [];
  const [chosen, choose] = useState(() =>
    base.slice(0, m === "measurements" ? 1 : 2),
  );
  const [compare, show] = useState(false);
  if (!base.length) return <Empty />;
  const others = visible(f.layout, f.axis)
    .filter(
      (k) =>
        k !== m &&
        registry[k].unit === unit &&
        registry[k].aggregate === def.aggregate &&
        unit !== "measure" &&
        registry[k].periods.includes(f.period),
    )
    .flatMap((k) => f.lines[k] ?? []);
  const more = base.length > 1 || others.length > 0;
  const pick = (s: Series) =>
    unit === "measure"
      ? choose([s])
      : choose(
          chosen.includes(s) ? chosen.filter((v) => v !== s) : [...chosen, s],
        );
  const sparse =
    def.aggregate === "observed" ||
    def.aggregate === "growth" ||
    m === "audience" ||
    m === "overall";
  return (
    <>
      {more && (
        <div className="ev-options">
          <button aria-expanded={compare} onClick={() => show(!compare)}>
            {unit === "measure"
              ? "اختيار القياس"
              : "اختيار المنحنيات والمقارنة"}{" "}
            <span>{compare ? "−" : "+"}</span>
          </button>
          {compare && (
            <div className="ev-choices">
              {[...base, ...others].map((s, i) => (
                <label key={i}>
                  <input
                    type={unit === "measure" ? "radio" : "checkbox"}
                    checked={chosen.includes(s)}
                    onChange={() => pick(s)}
                  />
                  {s.name}
                </label>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="ev-readings">
        {chosen.map((s, i) => (
          <Reading
            key={i}
            s={s}
            unit={unit}
            color={palette[i % palette.length]!}
          />
        ))}
      </div>
      {chosen.length === 0 ? (
        <Empty>اختر منحنى لعرضه.</Empty>
      ) : (
        <Chart lines={chosen} unit={unit} title={def.title} sparse={sparse} />
      )}
      {f.previousStart && chosen.some((s) => s.previous !== null) && (
        <small>
          مقارنةً بـ <bdi>{f.previousStart}</bdi> — <bdi>{f.previousEnd}</bdi>
        </small>
      )}
      {f.axis === "years" && <Comparison frame={f} metric={m} unit={unit} />}
    </>
  );
}
export function Detail({
  frame: f,
  metric: m,
}: {
  frame: Frame;
  metric: Metric;
}) {
  if (f.end < f.start) return <Empty>لم تبدأ هذه الفترة بعد.</Empty>;
  switch (m) {
    case "photos":
      return <Photos list={f.photos ?? []} />;
    case "heat":
      return <Heat days={f.days ?? []} />;
    case "status":
      return f.goals?.length ? <>{statuses(f.goals)}</> : <Empty />;
    case "individual":
      return <Individual rows={f.goals ?? []} />;
    case "ranking":
      return f.ranking?.length ? (
        <ol className="ev-ranking">
          {f.ranking.map((r, i) => (
            <li key={i}>
              <span>{r.name}</span>
              <bdi>{format(r.count, "members")}</bdi>
            </li>
          ))}
        </ol>
      ) : (
        <Empty />
      );
    case "care":
    case "milestones":
      return f.events?.length ? (
        <ol className="ev-events">
          {f.events.map((e, i) => (
            <li key={i} className={e.planned ? "planned" : ""}>
              <time dir="ltr">{e.day}</time>
              <span>{e.label}</span>
            </li>
          ))}
        </ol>
      ) : (
        <Empty />
      );
    default:
      return <Lines f={f} m={m} />;
  }
}
