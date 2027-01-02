import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeft,
  ChevronLeft,
  Plus,
  Minus,
  X,
} from "lucide-react";
import {
  amount,
  defaults,
  isGoal,
  kinds,
  labelKey,
  rate,
  type Kind,
  type LabelChange,
} from "../../../shared/annual/model";
import {
  balance,
  obligations,
  type Movement,
} from "../../../shared/annual/money";
import { mad, units, type Context, type Save } from "./common";
import { Bar, Payroll } from "./Details";
import { fold } from "../../../shared/search";
import { Reports } from "./Reports";

type WriteProps = { save: Save; busy: boolean };
type LedgerProps = { context: Context; rows: Movement[] };
const tabs = ["النظرة العامة", "العمليات", "المصادر والتصنيفات", "التقارير"];
const source = (m: Movement) =>
  ["earned", "gift"].includes(m.entry.kind) ? m.entry.name : undefined;
export function Ledger({ context, rows }: LedgerProps) {
  const uncertain = context.book.entries.some(
    (e) => e.kind === "loan" && !e.day,
  );
  const names = new Map(context.book.entries.map((e) => [e.id, e.name]));
  return (
    <div className="f-ledger">
      {rows.length === 0 ? (
        <p>لا توجد عمليات لعرضها.</p>
      ) : (
        <>
          <div className="f-columns">
            <span>العملية</span>
            <span>التاريخ والوقت</span>
            <span>المبلغ</span>
            <span>الرصيد بعدها</span>
          </div>
          {rows.map(({ entry: e, cash, delta }) => {
            const name =
              e.name ??
              (e.ref && names.get(e.ref)) ??
              (e.goal && names.get(e.goal)) ??
              kinds[e.kind];
            const Icon =
              delta > 0n ? ArrowDownLeft : delta < 0n ? ArrowUpRight : Minus;
            return (
              <button
                key={e.id}
                data-legacy={e.kind === "legacy" || undefined}
                data-flow={delta > 0n ? "in" : delta < 0n ? "out" : "neutral"}
                onClick={() => context.inspect(e)}
              >
                <span className="f-title">
                  <Icon size={18} className={delta > 0n ? "f-in" : ""} />
                  <span>
                    <bdi>{name}</bdi>
                    <small>
                      {[name !== kinds[e.kind] && kinds[e.kind], e.category]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </span>
                <span className="f-date">
                  <bdi>{e.day ?? "بلا تاريخ"}</bdi>
                  {e.time && (
                    <>
                      {" "}
                      · <bdi>{e.time}</bdi>
                    </>
                  )}
                </span>
                <bdi className={delta > 0n ? "f-in" : ""}>
                  <bdi dir="ltr">
                    {delta > 0n ? "+" : ""}
                    {mad(delta || amount(e))}
                  </bdi>
                  {!delta && <small> دون حركة نقدية</small>}
                </bdi>
                <span className="f-after">
                  <small>الرصيد </small>
                  <bdi>{uncertain ? "غير محدّد" : mad(cash)}</bdi>
                </span>
                <ChevronLeft size={15} />
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}
function Transactions({ context, rows }: LedgerProps) {
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [income, setIncome] = useState("");
  const [category, setCategory] = useState("");
  const [type, setType] = useState("");
  const search = fold(query).replace(/(\d),(?=\d)/g, "$1.");
  const entries = context.book.entries;
  const names = useMemo(
    () => new Map(entries.map((e) => [e.id, e.name])),
    [entries],
  );
  const matches = rows.filter((m) => {
    const e = m.entry;
    return (
      (!from || e.day! >= from) &&
      (!until || e.day! <= until) &&
      (!type || e.kind === type) &&
      (!income || income === source(m)) &&
      (!category || category === e.category) &&
      (!search ||
        fold(
          [
            kinds[e.kind],
            e.name,
            e.ref && names.get(e.ref),
            e.note,
            e.category,
            mad(amount(e)),
            units(amount(e)),
          ].join(" "),
        ).includes(search))
    );
  });
  const choices = (items: (string | undefined)[]) =>
    [...new Set(items)]
      .filter(Boolean)
      .map((v) => <option key={v}>{v}</option>);
  return (
    <>
      <input
        type="search"
        aria-label="بحث في السجل"
        placeholder="بحث بالاسم أو المبلغ أو الملاحظات"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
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
          aria-label="تصفية العمليات"
          value={type}
          onChange={(e) => setType(e.target.value)}
        >
          <option value="">كل العمليات</option>
          {[...new Set(rows.map((m) => m.entry.kind))].map((k) => (
            <option key={k} value={k}>
              {kinds[k]}
            </option>
          ))}
        </select>
        <select
          aria-label="المصدر"
          value={income}
          onChange={(e) => setIncome(e.target.value)}
        >
          <option value="">كل المصادر</option>
          {choices(rows.map(source))}
        </select>
        <select
          aria-label="التصنيف"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">كل التصنيفات</option>
          {choices(rows.map((m) => m.entry.category))}
        </select>
      </div>
      <div className="f-line">
        <h2>سجل العمليات · {matches.length}</h2>
        {(query || from || until || type || income || category) && (
          <button
            className="a-link"
            onClick={() => {
              setQuery("");
              setFrom("");
              setUntil("");
              setIncome("");
              setCategory("");
              setType("");
            }}
          >
            مسح الفلاتر
          </button>
        )}
      </div>
      <Ledger context={context} rows={matches} />
    </>
  );
}
function List({
  list,
  names,
  save,
  busy,
}: WriteProps & { list: LabelChange["list"]; names: string[] }) {
  const [name, setName] = useState("");
  const heading = list === "sources" ? "مصادر الدخل" : "تصنيفات المصاريف";
  const duplicate = names.some((n) => labelKey(n) === labelKey(name));
  return (
    <div>
      <h2>{heading}</h2>
      <form
        className="f-line"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            name.trim() &&
            !duplicate &&
            (await save({ label: { list, name, visible: true } }))
          )
            setName("");
        }}
      >
        <input
          required
          maxLength={140}
          placeholder={list === "sources" ? "مصدر جديد" : "تصنيف جديد"}
          aria-label={heading}
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="a-link" disabled={busy || !name.trim() || duplicate}>
          <Plus size={16} />
          إضافة
        </button>
      </form>
      {duplicate && <small>الاسم محفوظ بالفعل</small>}
      {names.map((n) => (
        <div className="f-line f-label" key={n}>
          <bdi>{n}</bdi>
          <button
            aria-label={"إخفاء " + n}
            title="إخفاء من الاقتراحات"
            disabled={busy}
            onClick={() =>
              void save({ label: { list, name: n, visible: false } })
            }
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
function Obligations({
  context,
  totals,
}: {
  context: Context;
  totals: ReturnType<typeof balance>;
}) {
  const {
    book: { entries, year },
    show,
  } = context;
  const { open, total } = obligations(entries, year);
  const debts = entries.filter((e) => totals.loans.get(e.id));
  const staff = entries.filter((e) => e.kind === "staff");
  const carried = new Set(staff.filter((s) => s.carriedFrom).map((s) => s.id));
  const teams = entries
    .filter(isGoal)
    .filter((g) => g.mode === "team" && staff.some((s) => s.goal === g.id));
  return (
    <>
      <details className="debt-summary">
        <summary>الديون القائمة · {mad(totals.debt)}</summary>
        {debts.length === 0 && <p>لا توجد دفعات متبقية.</p>}
        {debts.map((e) => (
          <div key={e.id} className="f-line">
            <button onClick={() => context.inspect(e)}>
              {e.name} · {e.day ?? "بلا تاريخ"}{" "}
              {e.deadline && " · الاستحقاق " + e.deadline}
            </button>
            <bdi>{mad(totals.loans.get(e.id)!)}</bdi>
            <button
              className="a-link"
              onClick={() => show("pay", undefined, undefined, { ref: e.id })}
            >
              تسديد
            </button>
          </div>
        ))}
        <p>أصل الدين المسدّد خلال السنة {mad(totals.repaid)}</p>
      </details>
      {!!staff.length && (
        <details>
          <summary>الرواتب · {staff.length}</summary>
          {teams.map((goal) => (
            <Payroll
              key={goal.id}
              context={context}
              goal={goal}
              rows={entries.filter((e) => e.goal === goal.id)}
            />
          ))}
          {!!carried.size && (
            <Payroll
              context={context}
              rows={entries.filter(
                (e) => carried.has(e.id) || (e.ref && carried.has(e.ref)),
              )}
            />
          )}
          {staff
            .filter(
              (s) => !s.carriedFrom && !teams.some((t) => t.id === s.goal),
            )
            .map((s) => (
              <button
                className="a-line"
                key={s.id}
                onClick={() => context.inspect(s)}
              >
                {s.name} · هدف محذوف
              </button>
            ))}
        </details>
      )}
      <details>
        <summary>التخصيصات والالتزامات</summary>
        <p>
          المخصّص {mad(totals.assigned)} · الالتزامات المتبقية {mad(total)}
        </p>
        {entries
          .filter((e) => totals.reserved.get(e.id))
          .map((e) => (
            <p key={e.id}>
              {e.name} · {mad(totals.reserved.get(e.id)!)}
            </p>
          ))}
        {open.map((e) => (
          <button
            className="a-line"
            key={e.id}
            onClick={() => show("settle", undefined, undefined, { ref: e.id })}
          >
            {e.name} · {e.day} · {mad(amount(e))} · دفع
          </button>
        ))}
      </details>
    </>
  );
}
export function Finance({
  context,
  save,
  busy,
}: { context: Context } & WriteProps) {
  const {
    book: { entries, catalog = defaults },
    show,
  } = context;
  const [tab, setTab] = useState(
    location.hash === "#finance/transactions" ? 1 : 0,
  );
  const { totals } = context;
  const rows = [...totals.ledger].reverse();
  const goal = entries.find((g) => isGoal(g) && g.mode === "income");
  const target = goal ? amount(goal) : 0n;
  const more: Kind[] = ["loan", "pay", "legacy", "commitment", "settle"];
  const controls = (
    <div className="a-tools f-actions">
      <button className="a-gold" onClick={() => show("earned")}>
        <ArrowDownLeft size={17} />
        تسجيل دخل
      </button>
      <button onClick={() => show("cost")}>
        <ArrowUpRight size={17} />
        تسجيل مصروف
      </button>
      <select
        aria-label="عملية أخرى"
        value=""
        onChange={(e) => show(e.target.value as Kind)}
      >
        <option value="" disabled>
          عملية أخرى
        </option>
        {more.map((k) => (
          <option key={k} value={k}>
            {kinds[k]}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <section className="finance">
      <div className="f-tabs" role="group" aria-label="أقسام المالية">
        {tabs.map((name, i) => (
          <button key={name} aria-pressed={tab === i} onClick={() => setTab(i)}>
            {name}
          </button>
        ))}
      </div>
      {tab === 0 && (
        <>
          <div className="f-summary">
            <div className="a-cash">
              <div>
                <span>الرصيد النقدي</span>
                <strong>
                  <bdi>{mad(totals.cash)}</bdi>
                </strong>
              </div>
              {goal && (
                <div className="f-target">
                  <span>
                    الهدف السنوي · <bdi>{mad(target)}</bdi>
                  </span>
                  <Bar percent={rate(totals.cash, target)} />
                  <small>
                    {totals.cash >= target ? (
                      "بلغت الرصيد المستهدف"
                    ) : (
                      <>
                        المتبقي <bdi>{mad(target - totals.cash)}</bdi>
                      </>
                    )}
                  </small>
                </div>
              )}
            </div>
            <div className="f-stats">
              {(
                [
                  ["الدخل المكتسب", totals.earned],
                  ["المصاريف", totals.spent],
                  ["الدين المتبقي", totals.debt],
                ] as const
              ).map(([name, value]) => (
                <div key={name}>
                  <small>{name}</small>
                  <bdi>{mad(value)}</bdi>
                </div>
              ))}
            </div>
          </div>{" "}
          {controls}
          <div className="f-line">
            <h2>أحدث العمليات</h2>
            <button className="a-link" onClick={() => setTab(1)}>
              السجل الكامل <ArrowLeft size={15} />
            </button>
          </div>
          <Ledger context={context} rows={rows.slice(0, 5)} />
          <Obligations context={context} totals={totals} />
        </>
      )}
      {tab === 1 && (
        <>
          {controls}
          <Transactions rows={rows} context={context} />
        </>
      )}
      {tab === 2 && (
        <>
          <p>
            الإخفاء يزيل الاسم من الاقتراحات فقط. تبقى العمليات والتقارير
            محفوظة.
          </p>
          <div className="f-pair">
            {(["sources", "categories"] as const).map((list) => (
              <List
                key={list}
                list={list}
                names={catalog[list]}
                save={save}
                busy={busy}
              />
            ))}
          </div>
        </>
      )}
      {tab === 3 && (
        <Reports book={context.book} ledger={totals.ledger} target={target} />
      )}
    </section>
  );
}
