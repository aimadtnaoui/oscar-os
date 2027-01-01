import { useEffect, useState } from "react";
import {
  Trophy,
  Plus,
  Star,
  Landmark,
  HeartPulse,
  BriefcaseBusiness,
  Sparkles,
  UserRound,
  PenLine,
  Trash2,
  ImagePlus,
  X,
  Target,
} from "lucide-react";
import {
  achievementCategories,
  recordKey,
  type Of,
} from "../../../shared/vault";
import { localDay } from "../../../shared/discipline";
import { useTarget } from "../search/navigation";
import { api, message, Problem, type Shelf } from "./shelf";
import { Modal, Photo, Picker, imageTypes, picture } from "./media";
import "./private.css";

type Entry = Of<"achievement">;
type Choice = { id: string; name: string };
const years = [2027, 2028, 2029, 2030];
const icons = {
  مالي: Landmark,
  شخصي: UserRound,
  مهني: BriefcaseBusiness,
  صحي: HeartPulse,
  أخرى: Sparkles,
};
const monthName = new Intl.DateTimeFormat("ar-MA", {
  month: "long",
  timeZone: "UTC",
});
function blank(day: string): Entry {
  return {
    kind: "achievement",
    id: crypto.randomUUID(),
    day,
    title: "",
    description: "",
    category: "شخصي",
    important: false,
    pictures: [],
  };
}
function useGoals(year: number) {
  const [result, set] = useState<{ year: number; goals?: Choice[] }>();
  useEffect(() => {
    const controller = new AbortController();
    void api("/achievement-goals/" + year, { signal: controller.signal })
      .then((res) => res.json())
      .then((goals) => {
        if (!controller.signal.aborted) set({ year, goals });
      })
      .catch(() => {
        if (!controller.signal.aborted) set({ year });
      });
    return () => controller.abort();
  }, [year]);
  return result?.year === year ? result : null;
}
type Draft = { doc: Entry; revision: number; remove: boolean };
function Editor({
  s,
  draft,
  close,
  finish,
}: {
  s: Shelf;
  draft: Draft;
  close: () => void;
  finish: (day: string) => void;
}) {
  const [doc, set] = useState(draft.doc),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const [request] = useState(() => crypto.randomUUID());
  const { remove, revision } = draft;
  const selected = Number(doc.day.slice(0, 4));
  const result = useGoals(years.includes(selected) ? selected : 2027);
  const title = remove
    ? "حذف الإنجاز"
    : revision
      ? "تعديل الإنجاز"
      : "تسجيل إنجاز";
  function update(change: Partial<Entry>) {
    set((d) => ({ ...d, ...change }));
  }
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy && !s.activity) close();
      }}
    >
      <form
        className="ac-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || s.activity) return;
          if (!doc.title.trim()) return fail("اكتب عنوان الإنجاز.");
          wait(true);
          fail("");
          try {
            await s.achievement(doc, revision, remove, request);
            finish(doc.day);
          } catch (e) {
            fail(message(e));
          } finally {
            wait(false);
          }
        }}
      >
        <fieldset disabled={busy || !!s.activity}>
          {remove ? (
            <p>
              حذف «{doc.title}» من سجل إنجازاتك؟ لن يتغيّر الهدف السنوي المرتبط
              به.
            </p>
          ) : (
            <>
              <label>
                عنوان الإنجاز
                <input
                  required
                  maxLength={150}
                  value={doc.title}
                  onChange={(e) => update({ title: e.target.value })}
                />
              </label>
              <div className="ac-pair">
                <label>
                  تاريخ الإنجاز
                  <input
                    required
                    type="date"
                    min="2027-01-01"
                    max={[localDay(new Date()), "2030-12-31"].sort()[0]}
                    value={doc.day}
                    onChange={(e) =>
                      update({
                        day: e.target.value,
                        goal:
                          e.target.value.slice(0, 4) === doc.day.slice(0, 4)
                            ? doc.goal
                            : undefined,
                      })
                    }
                  />
                </label>
                <label>
                  التصنيف
                  <select
                    value={doc.category}
                    onChange={(e) =>
                      update({ category: e.target.value as Entry["category"] })
                    }
                  >
                    {achievementCategories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label>
                الهدف السنوي
                <select
                  value={doc.goal ?? ""}
                  onChange={(e) =>
                    update({ goal: e.target.value || undefined })
                  }
                >
                  <option value="">إنجاز مستقل</option>
                  {doc.goal &&
                    !result?.goals?.some((g) => g.id === doc.goal) && (
                      <option value={doc.goal}>الهدف المرتبط سابقًا</option>
                    )}
                  {result?.goals?.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              {result && !result.goals && (
                <small>تعذّر تحميل الأهداف السنوية.</small>
              )}
              <label>
                الوصف (اختياري)
                <textarea
                  rows={3}
                  value={doc.description}
                  maxLength={6000}
                  onChange={(e) => update({ description: e.target.value })}
                />
              </label>
              <div className="v-line">
                <button
                  type="button"
                  aria-pressed={doc.important}
                  onClick={() => update({ important: !doc.important })}
                >
                  <Star fill={doc.important ? "currentColor" : "none"} />
                  إنجاز مهم
                </button>
                <Picker
                  s={s}
                  accept={imageTypes}
                  multiple
                  take={async (f, index) => {
                    if (doc.pictures.length + index >= 20)
                      throw new Problem("الحد الأقصى 20 صورة.");
                    const p = await picture(f);
                    set((d) => ({
                      ...d,
                      pictures: [...d.pictures, p],
                    }));
                  }}
                >
                  <ImagePlus />
                  إضافة صور
                </Picker>
              </div>
              {s.activity && <small role="status">{s.activity}</small>}
              {s.error && <small role="alert">{s.error}</small>}
              <div className="v-line">
                {doc.pictures.map((p) => (
                  <div key={p.id} className="ac-preview">
                    <img src={"/api/vault/files/" + p.thumb} alt={p.name} />
                    <button
                      type="button"
                      aria-label={"إزالة " + p.name}
                      onClick={() =>
                        update({
                          pictures: doc.pictures.filter((q) => q.id !== p.id),
                        })
                      }
                    >
                      <X />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="v-line">
            <button type="submit" className="v-gold">
              {remove ? "تأكيد الحذف" : "حفظ الإنجاز"}
            </button>
            <button type="button" onClick={close}>
              إلغاء
            </button>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
export function Achievements({ s }: { s: Shelf }) {
  const hit = useTarget();
  const today = localDay(new Date());
  const [year, choose] = useState(
    hit?.section === "achievements" && hit.year
      ? hit.year
      : Math.max(2027, Math.min(2030, +today.slice(0, 4))),
  );
  const [draft, edit] = useState<Draft>();
  const goals = useGoals(year);
  const rows = s
    .list("achievement")
    .filter((d) => +d.day.slice(0, 4) === year)
    .sort((a, b) => b.day.localeCompare(a.day));
  const months = [...new Set(rows.map((d) => d.day.slice(0, 7)))];
  const current = year === +today.slice(0, 4);
  useEffect(() => {
    if (hit?.section === "achievements")
      document
        .getElementById("ac-" + hit.id)
        ?.scrollIntoView({ block: "center" });
  }, [hit]);
  function open(doc: Entry, remove = false) {
    s.report();
    edit({ doc, remove, revision: s.rows.get(recordKey(doc))?.revision ?? 0 });
  }
  return (
    <section className="ac">
      <div className="ac-head">
        <div className="ac-badge">
          <Trophy />
        </div>
        <div>
          <h2>سجل إنجازاتي</h2>
          <span>
            <b>{rows.length}</b> خلال {year} <i>·</i>{" "}
            <b>{rows.filter((d) => d.important).length}</b> مميّزة
          </span>
        </div>
        <button
          className="v-gold"
          disabled={year + "-01-01" > today}
          onClick={() => open(blank(current ? today : year + "-12-31"))}
        >
          <Plus />
          تسجيل إنجاز
        </button>
      </div>
      <div className="ac-years">
        {years.map((y) => (
          <button key={y} aria-pressed={y === year} onClick={() => choose(y)}>
            {y}
          </button>
        ))}
      </div>
      {!rows.length && (
        <div className="ac-empty">
          <Sparkles />
          <h3>
            {year + "-01-01" > today
              ? "لم تبدأ هذه السنة بعد"
              : "لا توجد إنجازات مسجّلة بعد"}
          </h3>
          {year + "-01-01" <= today && (
            <p>وثّق لحظة تفتخر بها، حتى لو لم تكن ضمن خطتك.</p>
          )}
        </div>
      )}
      {months.map((m) => {
        const items = rows.filter((d) => d.day.startsWith(m));
        return (
          <section key={m} className="ac-month">
            <h3>
              {monthName.format(new Date(m + "-01"))}{" "}
              <small>{items.length}</small>
            </h3>
            {items.map((d) => {
              const Icon = icons[d.category];
              return (
                <article
                  key={d.id}
                  id={"ac-" + d.id}
                  className={d.important ? "ac-featured" : ""}
                >
                  <time dateTime={d.day}>{d.day.slice(8)}</time>
                  <div className="ac-card">
                    <div className="ac-type">
                      <Icon />
                      {d.category}
                      {d.important && (
                        <Star aria-label="إنجاز مهم" fill="currentColor" />
                      )}
                      <button
                        aria-label={"تعديل " + d.title}
                        onClick={() => open(d)}
                      >
                        <PenLine />
                      </button>
                      <button
                        aria-label={"حذف " + d.title}
                        onClick={() => open(d, true)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                    <h4 dir="auto">{d.title}</h4>
                    {d.description && <p dir="auto">{d.description}</p>}
                    {d.goal && (
                      <small>
                        <Target />
                        {goals?.goals?.find((g) => g.id === d.goal)?.name ??
                          "هدف سنوي مرتبط"}
                      </small>
                    )}
                    {d.pictures.length > 0 && (
                      <div className="ac-photos">
                        {d.pictures.map((p) => (
                          <Photo p={p} key={p.id} />
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
      {draft && (
        <Editor
          s={s}
          draft={draft}
          close={() => edit(undefined)}
          finish={(day) => {
            choose(+day.slice(0, 4));
            edit(undefined);
          }}
        />
      )}
    </section>
  );
}
