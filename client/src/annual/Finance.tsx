import { useState } from "react";
import { ArrowUpLeft, Plus } from "lucide-react";
import {
  amount,
  byDay,
  general,
  kinds,
  type Entry,
  type Kind,
} from "../../../shared/annual/model";
import {
  balance,
  ledgerKinds,
  obligations,
  outflows,
  sum,
} from "../../../shared/annual/money";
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
            {e.photo && <img src={photoUrl(e.photo)} alt="" />}
            <span>
              <strong>{title(e, context.book.entries)}</strong>
              <small>
                {[
                  e.day,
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
  const groups = new Map<string, bigint>();
  for (const e of rows) {
    const label = (e.kind === "earned" ? e.name : e.category) ?? kinds[e.kind];
    groups.set(label, (groups.get(label) ?? 0n) + amount(e));
  }
  return (
    <div className="a-break">
      {Array.from(groups, ([label, total]) => (
        <div key={label}>
          <span>{label}</span>
          <bdi>{mad(total)}</bdi>
        </div>
      ))}
    </div>
  );
}

export function Finance({ context }: { context: Context }) {
  const {
    book: { entries, year, today },
    show,
  } = context;
  const b = balance(entries);
  const { open, salaries, total } = obligations(entries, year);
  const [kind, setKind] = useState<Kind>("earned");
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [source, setSource] = useState("");
  const [category, setCategory] = useState("");
  const [type, setType] = useState("");
  const ledger = entries.filter((e) => ledgerKinds.includes(e.kind));
  const rows = ledger.filter(
    (e) =>
      (!from || e.day! >= from) &&
      (!until || e.day! <= until) &&
      (!source || (e.kind === "earned" && e.name === source)) &&
      (!category || e.category === category) &&
      (!type || e.kind === type),
  );
  const income = rows.filter((e) => e.kind === "earned");
  const spent = rows.filter((e) => outflows.includes(e.kind));
  const choices = (values: (string | undefined)[]) =>
    [...new Set(values)]
      .filter(Boolean)
      .map((v) => <option key={v}>{v}</option>);
  return (
    <section>
      <div className="a-cash">
        <div>
          <span>الرصيد الفعلي</span>
          <strong>
            <bdi>{mad(b.cash)}</bdi>
          </strong>
        </div>
        <div>
          <span>الرصيد الحر</span>
          <strong>
            <bdi>{mad(b.free)}</bdi>
          </strong>
        </div>
      </div>
      <div className="a-numbers">
        {(
          [
            ["الدخل المكتسب", b.earned],
            ["المصاريف", b.spent],
            ["المخصّص", b.assigned],
            ["الدين المتبقي", b.debt],
            ["الالتزامات حتى نهاية السنة", total],
          ] as const
        ).map(([name, n]) => (
          <div key={name}>
            <small>{name}</small>
            <bdi>{mad(n)}</bdi>
          </div>
        ))}
      </div>
      <p className="a-muted">
        سداد الديون {mad(b.repaid)} · خارج المصاريف. الالتزامات تشمل الرواتب غير
        المسددة.
      </p>
      <div className="a-tools">
        <select
          aria-label="نوع العملية"
          value={kind}
          onChange={(e) => setKind(e.target.value as Kind)}
        >
          {general.map((k) => (
            <option key={k} value={k}>
              {kinds[k]}
            </option>
          ))}
        </select>
        <button className="a-gold" onClick={() => show(kind)}>
          <Plus size={17} />
          تسجيل عملية
        </button>
      </div>
      <details>
        <summary>التخصيصات والالتزامات</summary>
        {entries
          .filter((e) => e.kind === "goal" && b.reserved.get(e.id))
          .map((g) => (
            <p key={g.id}>
              {g.name} · {mad(b.reserved.get(g.id)!)}
            </p>
          ))}
        {open.map((e) => (
          <button
            className="a-line"
            key={e.id}
            onClick={() => show("settle", undefined, undefined, { ref: e.id })}
          >
            {e.name} · {e.day} · {mad(e.amount!)} · دفع
          </button>
        ))}
        {salaries
          .filter((s) => s.left > 0n)
          .map((s) => (
            <p key={s.staff.id + s.month}>
              {s.staff.name} · {s.due} · {mad(s.left)}{" "}
              {s.due < today ? "متأخر" : ""}
            </p>
          ))}
      </details>
      <h2>سجل المعاملات</h2>
      <div className="a-filters">
        <label>
          من
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          إلى
          <input
            type="date"
            value={until}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
        <select
          aria-label="المصدر"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="">كل مصادر الدخل</option>
          {choices(
            ledger.filter((e) => e.kind === "earned").map((e) => e.name),
          )}
        </select>
        <select
          aria-label="التصنيف"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">كل التصنيفات</option>
          {choices(ledger.map((e) => e.category))}
        </select>
        <select
          aria-label="تصفية العمليات"
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="">كل العمليات</option>
          {ledgerKinds.map((k) => (
            <option value={k} key={k}>
              {kinds[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="a-tools">
        <span>
          الدخل <bdi>{mad(sum(income))}</bdi>
        </span>
        <span>
          المصاريف <bdi>{mad(sum(spent))}</bdi>
        </span>
      </div>
      <details>
        <summary>حسب المصدر والتصنيف</summary>
        <h3>الدخل</h3>
        <Breakdown rows={income} />
        <h3>المصاريف</h3>
        <Breakdown rows={spent} />
      </details>
      <Rows rows={rows} context={context} />
    </section>
  );
}
