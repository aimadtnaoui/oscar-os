import { useId, useState } from "react";
import { Maximize2 } from "lucide-react";
import { moneyNumber, units } from "../annual/common";
import type { Series, Unit } from "../../../shared/evolution";
import { Dialog } from "./Dialog";

export const palette = [
  "#e5be72",
  "#8eb9d4",
  "#aca3da",
  "#85c8b2",
  "#e79f86",
  "#e3e3dd",
];
export function format(value: string | null, unit: Unit) {
  if (value === null) return "—";
  if (unit === "mad") return moneyNumber(value) + " درهم";
  if (unit === "measure") return units(value);
  if (unit === "percent") return value + "%";
  return (
    BigInt(value).toLocaleString("en-US") + (unit === "members" ? " عضوية" : "")
  );
}
const numeric = (v: string, unit: Unit) =>
  unit === "percent" ? BigInt(Math.round(Number(v) * 10)) : BigInt(v);
export function delta(value: string | null, before: string | null, u: Unit) {
  if (value === null || before === null) return null;
  const diff = numeric(value, u) - numeric(before, u);
  return (
    (diff > 0n ? "+" : "") +
    (u === "percent" ? Number(diff) / 10 + " نقطة" : format(String(diff), u))
  );
}
export function Empty({
  children = "لا توجد بيانات موثّقة لهذه الفترة.",
}: {
  children?: string;
}) {
  return <p className="ev-empty">{children}</p>;
}
function Plot({
  lines,
  unit,
  sparse,
}: {
  lines: Series[];
  unit: Unit;
  sparse: boolean;
}) {
  const id = useId();
  const [picked, pick] = useState<string>();
  const dates = [
    ...new Set(lines.flatMap((s) => s.points.map((p) => p.day))),
  ].sort();
  const values = lines.flatMap((s) =>
    s.points.flatMap((p) => (p.value === null ? [] : [numeric(p.value, unit)])),
  );
  if (!values.length) return <Empty />;
  const low = values.reduce((a, b) => (a < b ? a : b)),
    high = values.reduce((a, b) => (a > b ? a : b));
  const first = Date.parse(dates[0]!),
    width = Date.parse(dates.at(-1)!) - first;
  const x = (day: string) =>
    width ? ((Date.parse(day) - first) * 984) / width + 8 : 500;
  const y = (value: string) =>
    low === high
      ? 142
      : 263 -
        Number(((numeric(value, unit) - low) * 24000n) / (high - low)) / 100;
  const selected = picked && dates.includes(picked) ? picked : dates.at(-1)!;
  const select = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const mouse = ((e.clientX - box.left) / box.width) * 1000;
    pick(
      dates.reduce((a, b) =>
        Math.abs(x(a) - mouse) < Math.abs(x(b) - mouse) ? a : b,
      ),
    );
  };
  const tick = (v: bigint) =>
    format(unit === "percent" ? String(Number(v) / 10) : String(v), unit);
  return (
    <>
      <div className="ev-cursor" aria-live="polite">
        <time dir="ltr">{selected}</time>
        {lines.map((s, i) => (
          <span key={i} style={{ color: palette[i % palette.length] }}>
            {s.name}{" "}
            <bdi>
              {format(
                s.points.find((p) => p.day === selected)?.value ?? null,
                unit,
              )}
            </bdi>
          </span>
        ))}
      </div>
      <div className="ev-plot" dir="ltr">
        <svg
          viewBox="0 0 1000 286"
          preserveAspectRatio="none"
          role="img"
          aria-label={lines.map((s) => s.name).join("، ")}
          onPointerMove={select}
          onPointerDown={select}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop stopColor={palette[0]} stopOpacity=".18" />
              <stop offset="1" stopColor={palette[0]} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[23, 83, 143, 203, 263].map((n) => (
            <line
              key={n}
              x1="0"
              x2="1000"
              y1={n}
              y2={n}
              stroke="#ffffff19"
              strokeDasharray="3 5"
            />
          ))}
          {low < 0n && high > 0n && (
            <line x1="0" x2="1000" y1={y("0")} y2={y("0")} stroke="#ffffff55" />
          )}
          {lines.map((s, i) => {
            let path = "",
              join = false;
            for (const p of s.points) {
              if (p.value === null) {
                join = false;
                continue;
              }
              path += (join ? "L" : "M") + x(p.day) + " " + y(p.value);
              join = true;
            }
            const color = palette[i % palette.length];
            return (
              <g key={i} stroke={color} fill="none">
                {lines.length === 1 &&
                  !sparse &&
                  s.points.length > 1 &&
                  s.points.every((p) => p.value !== null) && (
                    <path
                      d={path + " L992 280 H8 Z"}
                      stroke="none"
                      fill={"url(#" + id + ")"}
                    />
                  )}
                <path
                  d={path}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeDasharray={sparse ? "4 6" : undefined}
                  vectorEffect="non-scaling-stroke"
                />
                {s.points.map((p, j) =>
                  p.value !== null &&
                  (sparse ||
                    s.points.length <= 32 ||
                    (s.points[j - 1]?.value == null &&
                      s.points[j + 1]?.value == null)) ? (
                    <path
                      key={p.day}
                      d={"M" + x(p.day) + " " + y(p.value) + "h0.01"}
                      strokeLinecap="round"
                      strokeWidth="5"
                      vectorEffect="non-scaling-stroke"
                    />
                  ) : null,
                )}
              </g>
            );
          })}
          <line
            x1={x(selected)}
            x2={x(selected)}
            y1="3"
            y2="280"
            stroke="#eee8"
            strokeDasharray="4 6"
          />
          {lines.map((s, i) => {
            const v = s.points.find((p) => p.day === selected)?.value;
            return v != null ? (
              <path
                key={i}
                d={"M" + x(selected) + " " + y(v) + "h0.01"}
                stroke={palette[i % palette.length]}
                strokeWidth="9"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null;
          })}
        </svg>
        <small className="ev-high">{tick(high)}</small>
        {low !== high && <small className="ev-low">{tick(low)}</small>}
      </div>
      <div dir="ltr" className="ev-ticks">
        {dates
          .filter((_, i) =>
            [0, Math.floor(dates.length / 2), dates.length - 1].includes(i),
          )
          .map((d) => (
            <time key={d}>{d}</time>
          ))}
      </div>
      {dates.length > 1 && (
        <input
          aria-label="تاريخ القراءة"
          className="ev-slider"
          type="range"
          dir="ltr"
          min={0}
          max={dates.length - 1}
          value={dates.indexOf(selected)}
          aria-valuetext={selected}
          onChange={(e) => pick(dates[Number(e.target.value)])}
        />
      )}
      {sparse && (
        <small>النقاط قراءات مسجّلة فقط، والخط المتقطّع يربط بينها.</small>
      )}
    </>
  );
}
export function Chart({
  lines,
  unit,
  title,
  sparse = false,
}: {
  lines: Series[];
  unit: Unit;
  title: string;
  sparse?: boolean;
}) {
  const [large, zoom] = useState(false);
  const dates = [
    ...new Set(lines.flatMap((s) => s.points.map((p) => p.day))),
  ].sort();
  if (!lines.length) return <Empty />;
  const plot = <Plot lines={lines} unit={unit} sparse={sparse} />;
  return (
    <div className="ev-chart">
      {dates.length > 0 && (
        <button className="ev-expand" onClick={() => zoom(true)}>
          <Maximize2 size={15} />
          تكبير وتفاصيل
        </button>
      )}
      {plot}
      {large && (
        <Dialog title={title} close={() => zoom(false)} wide>
          {plot}
          <div className="ev-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>التاريخ</th>
                  {lines.map((s, i) => (
                    <th key={i}>{s.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dates.map((d) => (
                  <tr key={d}>
                    <td dir="ltr">{d}</td>
                    {lines.map((s, i) => (
                      <td key={i}>
                        <bdi>
                          {format(
                            s.points.find((p) => p.day === d)?.value ?? null,
                            unit,
                          )}
                        </bdi>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Dialog>
      )}
    </div>
  );
}
