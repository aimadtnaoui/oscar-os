import { GoalImage } from "./GoalImage";
import { createPortal } from "react-dom";
import { useState, type FormEvent } from "react";
import {
  isGoal,
  defaults,
  type Kind,
  actions,
  areas,
  modes,
  kinds,
  counts,
  budgets,
  entry,
  needsRef,
  references,
  toUnits,
  type Entry,
  type Goal,
  type Mode,
  type Book,
} from "../../../shared/annual/model";
import { priced, dated, named } from "../../../shared/annual/validate";
import {
  display,
  encodeImage,
  mad,
  photoUrl,
  units,
  type Save,
} from "./common";
import { useJournal } from "../discipline/useJournal";
import { Editor as HabitEditor } from "../discipline/Dialogs";
import { anchor, overlapsYear, versionAt } from "../../../shared/discipline";
import { balance, ledgerKinds } from "../../../shared/annual/money";

function Routine({
  book,
  value,
  refresh,
}: {
  book: Book;
  value: Entry;
  refresh: () => Promise<void>;
}) {
  const log = useJournal(book.year, refresh);
  const [id, setId] = useState(value.habit);
  const [edit, setEdit] = useState<"new" | "edit">();
  const habits =
    log.data?.habits.filter((h) => overlapsYear(h, book.year)) ?? [];
  const current = habits.find((h) => h.id === id);
  if (!log.data) return <p>{log.error || "جارٍ تحميل العادات…"}</p>;
  return (
    <>
      <label>
        العادة في الانضباط اليومي
        <select
          required
          name="habit"
          value={id ?? ""}
          onChange={(e) => setId(Number(e.target.value))}
        >
          <option value="">اختر عادة</option>
          {habits.map((h) => (
            <option key={h.id} value={h.id}>
              {versionAt(h, anchor(book.year, log.data!.today)).name}
            </option>
          ))}
        </select>
      </label>
      <div className="a-tools">
        <button type="button" onClick={() => setEdit("new")}>
          إضافة عادة
        </button>
        {current && !current.last && (
          <button type="button" onClick={() => setEdit("edit")}>
            تعديل أيام الالتزام
          </button>
        )}
      </div>
      {edit &&
        createPortal(
          <div onSubmit={(e) => e.stopPropagation()}>
            <HabitEditor
              habit={edit === "edit" ? current : undefined}
              close={() => setEdit(undefined)}
              log={log}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
export type Draft = { record: Entry; original?: Entry; goal?: Goal };
export function EntryForm({
  book,
  draft,
  save,
  refresh,
  busy,
}: {
  book: Book;
  draft: Draft;
  save: Save;
  refresh: () => Promise<void>;
  busy: boolean;
}) {
  const { record: v, original, goal } = draft;
  const { entries, year, today } = book;
  const [k, setKind] = useState<Kind>(v.kind);
  const catalog = book.catalog ?? defaults;
  const income = k === "earned" || k === "gift";
  const expense = k === "item" || k === "cost";
  const [time] = useState(() =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Casablanca",
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date()),
  );
  const [mode, setMode] = useState<Mode>(v.mode ?? "purchase");
  const [ref, setRef] = useState(v.ref ?? "");
  const [message, setMessage] = useState("");
  const [encoding, setEncoding] = useState(false);
  const [remove, setRemove] = useState(false);
  const [without, setWithout] = useState(false);
  const goalMode = goal?.mode;
  const other = entries.find((e) => e.id === ref);
  const day = today.startsWith(String(year))
    ? today
    : today > year + "-12-31"
      ? year + "-12-31"
      : year + "-01-01";
  const fields: Partial<Record<keyof Entry, string>> = {};
  const sources = entries.filter(
    (e) =>
      e.kind === k ||
      (k === "loan" && e.kind === "legacy") ||
      (k === "legacy" && e.kind === "loan"),
  );
  function field(
    key: keyof Entry,
    label: string,
    type = "text",
    required = false,
    options?: string[],
    initial?: string,
  ) {
    fields[key] = type;
    const raw = v[key] ?? initial;
    const decimal = type === "decimal";
    const value =
      raw === undefined ? "" : decimal ? units(String(raw)) : String(raw);
    return (
      <label key={key}>
        {label}
        <input
          name={key}
          type={decimal ? "text" : type}
          dir={type === "text" ? "auto" : "ltr"}
          inputMode={decimal ? "decimal" : undefined}
          required={required}
          defaultValue={value}
          list={options ? "list-" + key : undefined}
          min={type === "number" ? 0 : undefined}
          max={key === "due" ? 31 : undefined}
          maxLength={key === "note" ? 500 : key === "url" ? 1000 : 140}
        />
        {options && (
          <datalist id={"list-" + key}>
            {[...new Set(options)].filter(Boolean).map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        )}
      </label>
    );
  }
  const pick = (
    key: keyof Entry,
    label: string,
    items: Record<string, string>,
    fallback = "",
    required = true,
  ) => (
    <label>
      {label}
      <select
        name={key}
        required={required}
        defaultValue={String(v[key] ?? fallback)}
      >
        {!required && <option value="">بدون</option>}
        {Object.entries(items).map(([a, b]) => (
          <option key={a} value={a}>
            {b}
          </option>
        ))}
      </select>
    </label>
  );
  const priority = pick(
    "priority",
    "الأولوية",
    { high: "عالية", normal: "عادية", low: "منخفضة" },
    "normal",
  );
  const category = (label: string, opts: string[]) =>
    field("category", label, "text", true, [
      ...opts,
      ...(expense ? catalog.categories : sources.map((s) => s.category ?? "")),
    ]);
  const zone =
    goalMode === "care"
      ? ["الشعر", "البشرة", "البروتين", "الحلاقة", "منتجات الشعر"]
      : goalMode === "body"
        ? ["الرياضة", "المعدات"]
        : goalMode === "wish"
          ? ["العطور", "الإكسسوارات"]
          : [];
  const image = [
    "goal",
    "photo",
    "group",
    "want",
    "item",
    "owned",
    "treatment",
  ].includes(k);
  const loans = k === "pay" ? balance(entries).loans : undefined;
  const refList = entries.filter(
    (e) =>
      references[k]?.includes(e.kind) && (k === "pay" || e.goal === v.goal),
  );
  const label =
    (
      {
        earned: "مصدر الدخل",
        gift: "مصدر الهدية",
        legacy: "اسم الدائن",
        loan: "اسم الدائن",
        staff: "اسم الموظف",
        metric: "المؤشر ووحدة القياس",
        group: "اسم مجموعة Facebook",
        platform: "اسم المنصة",
        treatment: "نوع البروتين",
        cost: "اسم المصروف",
        goal: "عنوان الهدف",
        sale: "التجهيز أو الممتلكات",
        item: "اسم القطعة",
        commitment: "اسم الالتزام",
      } as Partial<Record<string, string>>
    )[k] ?? "الاسم";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || encoding) return;
    setMessage("");
    setEncoding(true);
    try {
      const data = new FormData(event.currentTarget);
      const result: Record<string, unknown> = {
        kind: k,
        id: v.id,
        goal: v.goal,
        rank: v.rank,
      };
      for (const [key, value] of data) {
        if (key === "remember" || typeof value !== "string" || !value.trim())
          continue;
        const type = fields[key as keyof Entry];
        result[key] =
          type === "decimal"
            ? toUnits(value)
            : type === "number" || key === "habit"
              ? Number(value)
              : value;
      }
      if (k === "goal") result.mode = mode;
      if (k === "task") result.done = data.has("done");
      if (k === "settle") result.amount = other?.amount;
      if (v.photo && !without) result.photo = v.photo;
      const file = data.get("file");
      const jpeg =
        file instanceof File && file.size ? await encodeImage(file) : undefined;
      const parsed = entry.safeParse(result);
      if (!parsed.success) {
        setMessage("تحقق من القيم والروابط والتواريخ المطلوبة.");
        return;
      }
      await save({
        put: parsed.data,
        ...(data.has("remember") ? { remember: true } : {}),
        ...(jpeg ? { jpeg } : {}),
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذّر تجهيز السجل.");
    } finally {
      setEncoding(false);
    }
  }
  if (remove)
    return (
      <div className="a-confirm">
        <h3>تأكيد حذف «{display(v)}»؟</h3>
        <p>
          {k === "goal"
            ? "سيختفي الهدف وتبقى عملياته المالية محفوظة."
            : "سيُعاد الحساب دون هذا السجل وتبقى النسخة السابقة في التاريخ."}
        </p>
        <div className="a-tools">
          <button disabled={busy} onClick={() => setRemove(false)}>
            إلغاء
          </button>
          <button
            className="a-danger"
            disabled={busy}
            onClick={() => void save({ remove: v.id })}
          >
            تأكيد الحذف
          </button>
        </div>
      </div>
    );
  return (
    <form className="a-form" onSubmit={submit}>
      {v.kind === "earned" && !v.goal && !original && (
        <label>
          نوع المبلغ الوارد
          <select
            value={k}
            onChange={(e) => {
              setRef("");
              setKind(e.target.value as Kind);
            }}
          >
            {(["earned", "gift", "sale"] as const).map((t) => (
              <option key={t} value={t}>
                {kinds[t]}
              </option>
            ))}
          </select>
        </label>
      )}
      {k === "goal" && (
        <label>
          نوع الهدف
          <select
            disabled={!!original}
            value={mode}
            onChange={(e) => setMode(e.target.value as Mode)}
          >
            {Object.entries(modes).map(([a, b]) => (
              <option
                key={a}
                value={a}
                disabled={
                  a === "income" &&
                  !original &&
                  entries.some((e) => e.mode === "income")
                }
              >
                {b}
              </option>
            ))}
          </select>
        </label>
      )}
      {!v.goal &&
        !original &&
        k === "cost" &&
        pick(
          "goal",
          "ربط المصروف بهدف",
          Object.fromEntries(
            entries
              .filter(isGoal)
              .filter((g) => actions[g.mode].includes("cost"))
              .map((g) => [g.id, g.name]),
          ),
          "",
          false,
        )}
      {references[k] && (
        <label>
          {k === "pay"
            ? "الدين"
            : k === "reading"
              ? "المجموعة"
              : k === "item"
                ? "من قائمة الرغبات (اختياري)"
                : k === "sale"
                  ? "تجهيز مملوك (اختياري)"
                  : "السجل المرتبط"}
          <select
            name="ref"
            required={needsRef(k)}
            value={ref}
            onChange={(e) => setRef(e.target.value)}
          >
            <option value="">اختر من السجل</option>
            {refList.map((e) => (
              <option key={e.id} value={e.id}>
                {display(e)}{" "}
                {k === "pay"
                  ? (e.day ?? "بلا تاريخ") + " · " + mad(loans?.get(e.id) ?? 0n)
                  : k === "settle"
                    ? mad(e.amount!)
                    : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {named.includes(k) && (
        <div key={ref}>
          {field(
            "name",
            label,
            "text",
            true,
            income ? catalog.sources : sources.map((e) => e.name ?? ""),
            ["sale", "item"].includes(k) ? other?.name : undefined,
          )}
        </div>
      )}
      {k === "goal" && (
        <>
          {pick("area", "المجموعة", areas, "life")}
          {priority}
          {mode === "debt" &&
            field(
              "expected",
              "إجمالي الديون السابقة للمطابقة فقط (اختياري)",
              "decimal",
            )}
          {counts.includes(mode) &&
            field("count", "العدد المستهدف", "number", true)}
          {budgets.includes(mode) &&
            field(
              "amount",
              mode === "income" || mode === "support"
                ? "المستهدف بالدرهم"
                : "الميزانية بالدرهم (اختيارية)",
              "decimal",
              mode === "income",
            )}
          {field(
            "month",
            mode === "event" ? "الشهر المستهدف" : "موعد مستهدف اختياري",
            "month",
            mode === "event",
          )}
          {field("deadline", "الموعد النهائي (اختياري)", "date")}
          {mode === "purchase" && (
            <>
              {field("model", "الموديل (اختياري)")}
              {pick(
                "art",
                "الصورة الافتراضية",
                { car: "سيارة", phone: "هاتف" },
                "",
                false,
              )}
            </>
          )}
        </>
      )}
      {k === "routine" && <Routine book={book} value={v} refresh={refresh} />}
      {k === "aid" &&
        pick("category", "المستفيد", { الأم: "الأم", الأب: "الأب" }, "الأم")}
      {k === "cost" && category("التصنيف", zone)}
      {k === "photo" &&
        category(
          "نوع الصورة",
          goalMode === "setup"
            ? ["الحالي", "المستهدف"]
            : ["قبل", "بعد", "تطور", ...zone],
        )}
      {k === "routine" &&
        pick(
          "category",
          "القسم",
          Object.fromEntries(zone.map((z) => [z, z])),
          zone[0],
        )}
      {(k === "item" || k === "want" || k === "owned") &&
        category("التصنيف", zone.length ? zone : [goal?.name ?? ""])}
      {(income || expense) && (
        <label className="a-check">
          <input name="remember" type="checkbox" />
          {income
            ? "حفظ المصدر للاستعمال لاحقًا"
            : "حفظ التصنيف للاستعمال لاحقًا"}
        </label>
      )}
      {k === "want" && (
        <>
          {field("expected", "الثمن المتوقع بالدرهم", "decimal")}
          {priority}
        </>
      )}
      {k === "task" && (
        <label className="a-check">
          <input name="done" type="checkbox" defaultChecked={v.done} />
          مكتملة
        </label>
      )}
      {k === "staff" && (
        <>
          {field("role", "الوظيفة", "text", true)}
          {field("contact", "التواصل")}
        </>
      )}
      {k === "reading" &&
        field("count", "العدد الفعلي للأعضاء", "number", true)}
      {k === "metric" && field("baseline", "قيمة البداية", "decimal", true)}
      {(k === "metric" || k === "measure") &&
        field(
          "value",
          k === "metric" ? "المستهدف" : "القراءة",
          "decimal",
          true,
        )}
      {["salary", "advance"].includes(k) &&
        field("month", "شهر الراتب", "month", true, undefined, day.slice(0, 7))}
      {(priced.includes(k) || k === "aid") &&
        k !== "settle" &&
        field(
          "amount",
          k === "aid"
            ? "المبلغ بالدرهم (فارغ لغير المالية)"
            : k === "staff" || k === "wage"
              ? "الراتب الشهري بالدرهم"
              : k === "platform"
                ? "التكلفة بالدرهم (صفر للمجانية)"
                : "المبلغ بالدرهم",
          "decimal",
          k !== "aid",
        )}
      {(k === "loan" || k === "legacy") && (
        <>
          {field(
            "day",
            k === "legacy"
              ? "تاريخ الاقتراض قبل بداية السنة (اختياري)"
              : "تاريخ الاقتراض (اختياري)",
            "date",
          )}
          {field("deadline", "تاريخ الاستحقاق (اختياري)", "date")}
        </>
      )}
      {dated.includes(k) &&
        field(
          "day",
          k === "legacy"
            ? "تاريخ الدين قبل بداية السنة"
            : k === "staff"
              ? "بداية العمل"
              : k === "commitment"
                ? "تاريخ الاستحقاق"
                : "التاريخ",
          "date",
          true,
          undefined,
          k === "legacy" ? undefined : k === "opening" ? year + "-01-01" : day,
        )}
      {ledgerKinds.includes(k) &&
        !["opening", "legacy", "commitment"].includes(k) &&
        field(
          "time",
          "الساعة بتوقيت المغرب",
          "time",
          !original && k !== "loan",
          undefined,
          original || k === "loan" ? undefined : time,
        )}
      {(k === "staff" || k === "wage") &&
        field("due", "يوم الاستحقاق من 1 إلى 31", "number", true)}
      {k === "staff" && field("end", "آخر يوم عمل (اختياري)", "date")}
      {k === "treatment" && (
        <p>يُحسب الموعد المقبل بعد ثلاثة أشهر من تاريخ الجلسة.</p>
      )}
      {k === "task" && field("day", "موعد المهمة (اختياري)", "date")}
      {["group", "want", "owned", "item"].includes(k) &&
        field(
          "url",
          k === "group" ? "رابط المجموعة" : "رابط الشراء (اختياري)",
          "url",
        )}
      {image && (
        <label>
          صورة خاصة
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            name="file"
          />
        </label>
      )}
      {v.photo && (
        <label className="a-check">
          <GoalImage src={photoUrl(v.photo)} alt="الصورة الحالية" />
          <input
            type="checkbox"
            checked={without}
            onChange={(e) => setWithout(e.target.checked)}
          />
          إزالة الصورة
        </label>
      )}
      {field(
        "note",
        ["legacy", "loan", "aid"].includes(k) ? "السبب" : "ملاحظات",
        "text",
        ["legacy", "loan", "aid"].includes(k),
      )}
      {k === "reserve" && <p>الرصيد الحر الآن {mad(balance(entries).free)}</p>}
      {k === "buy" && (
        <p>
          تأكيد الشراء يخصم الثمن الفعلي ويحرّر التخصيص المتبقي. {goal?.note}
        </p>
      )}
      {k === "legacy" && (
        <p>أدخل أصل الدين المتبقي عند بداية السنة. لن يتغيّر الرصيد النقدي.</p>
      )}
      {k === "advance" && <p>يُخصم التسبيق من راتب الشهر المحدّد.</p>}
      {message && <p role="alert">{message}</p>}
      <button type="submit" className="primary" disabled={encoding || busy}>
        {original ? "حفظ التصحيح" : "حفظ " + kinds[k]}
      </button>
      {original && (
        <button
          type="button"
          className="a-danger"
          disabled={busy}
          onClick={() => setRemove(true)}
        >
          حذف السجل
        </button>
      )}
    </form>
  );
}
