import { and, eq, gt } from "drizzle-orm";
import { isGoal, requireRule as check } from "../../../shared/annual/model.js";
import { localDay, untilTomorrow } from "../../../shared/discipline.js";
import {
  adjacent,
  firstMonth,
  lastMonth,
  planSchema,
  type MonthlyInput,
  type Plan,
  type MonthlyFrame,
} from "../../../shared/monthly.js";
import { journal } from "../annual/store.js";
import { loadHabits } from "../discipline/store.js";
import { issued, receipt } from "../history.js";
import { rows, type Connection } from "../notifications/db.js";
import type { OwnerAccess } from "../owner/routes.js";
import { sessions, settings } from "../owner/schema.js";
import { linked } from "../../../shared/annual/milestones.js";
import { targetsFor } from "./targets.js";
import { personalRecords } from "./records.js";
import {
  sourceUnit,
  standardGoals,
  type Targets,
} from "../../../shared/monthly.js";
import { results } from "./results.js";

export function decodePlan(payload: string): Plan {
  return planSchema.parse(
    typeof payload === "string" ? JSON.parse(payload) : payload,
  );
}
export async function readPlan(c: Connection, month: string) {
  const [r] = await rows(
    c,
    "SELECT revision,request_key,payload FROM monthly_plans WHERE month_key=?",
    [month],
  );
  const plan: Plan = r ? decodePlan(r.payload) : { goals: [], review: null };
  return {
    revision: Number(r?.revision ?? 0),
    request: r?.request_key as string | undefined,
    plan,
  };
}

export function monthly(access: OwnerAccess, key: string, input: MonthlyInput) {
  return access.database.withSession((db, c) =>
    db.transaction(async (tx) => {
      const save = "change" in input;
      const auth = tx
        .select({ key: sessions.tokenHash })
        .from(sessions)
        .where(
          and(eq(sessions.tokenHash, key), gt(sessions.expiresMs, Date.now())),
        );
      if (!(await (save ? auth.for("update") : auth)).length)
        return "auth" as const;
      // Serialize across months as well, including first insert and copying a plan.
      const owner = tx
        .select({ year: settings.activeYear })
        .from(settings)
        .where(eq(settings.id, 1));
      if (!(await (save ? owner.for("update") : owner)).length)
        return "auth" as const;
      const now = access.clock?.() ?? new Date(),
        today = localDay(now);
      const month =
        input.month ??
        (today.slice(0, 7) < firstMonth ? firstMonth : today.slice(0, 7));
      check(month <= lastMonth(today), "يمكن التخطيط حتى الشهر المقبل فقط.");
      const load = async (m: string) => {
        const y = Number(m.slice(0, 4));
        const { state } = await journal(c, y, false);
        const entries = state.entries.filter(
          (e) => e.carriedFrom || !state.removed.has(e.id),
        );
        return { entries, habits: await loadHabits(tx, y) };
      };
      const row = await readPlan(c, month);
      let revision = row.revision,
        signature: string | undefined;
      const { entries, habits } = await load(month);
      const seed = (p: Plan, m: string, annual: typeof entries) =>
        standardGoals(
          m,
          p,
          linked(annual, "members")?.id ?? null,
          linked(annual, "care")?.id ?? null,
        );
      row.plan = planSchema.parse(seed(row.plan, month, entries));
      let plan = structuredClone(row.plan);
      const links = entries
        .filter(isGoal)
        .map(({ id, name, mode }) => ({ id, name, mode }));
      if (save && input.request !== row.request) {
        if (revision !== input.revision) return "conflict" as const;
        const a = input.change;
        const validLink = (link: string | null) =>
          !link || links.some((l) => l.id === link);
        if (a.action === "replay") {
          check(
            issued(key, "monthly", [month, a.before, a.after], a.signature),
            "تعذّر التحقّق من سجل التراجع.",
          );
          if (
            JSON.stringify(plan) !== JSON.stringify(a.redo ? a.before : a.after)
          )
            return "conflict" as const;
          plan = a.redo ? a.after : a.before;
        } else if (a.action === "review") {
          check(month <= today.slice(0, 7), "لم يبدأ الشهر بعد.");
          check(
            !a.review.complete ||
              !!(
                a.review.achievements ||
                a.review.reasons ||
                a.review.lessons ||
                a.review.improvements
              ),
            "أضف ملاحظاتك قبل إتمام المراجعة.",
          );
          plan.review = a.review;
        } else if (a.action === "copy") {
          check(month > firstMonth, "لا يوجد شهر سابق.");
          const prev = adjacent(month, false);
          const old = await readPlan(c, prev);
          if (old.revision !== a.previous) return "conflict" as const;
          const data = await load(prev);
          const g = seed(old.plan, prev, data.entries).goals.find(
            (g) => g.id === a.id,
          );
          check(
            g &&
              !plan.goals.some(
                (x) => x.from === a.id || x.id === input.request,
              ),
            "الهدف غير متاح للنقل أو سبق نقله.",
          );
          check(
            !results(
              prev,
              today,
              { goals: [g], review: null },
              data.entries,
              data.habits,
            ).series[g.id]!.done,
            "اكتمل الهدف بالفعل.",
          );
          plan.goals.push({
            ...g,
            id: input.request,
            annual:
              prev.slice(0, 4) === month.slice(0, 4) && validLink(g.annual)
                ? g.annual
                : null,
            logs: [],
            from: g.id,
            reminder: undefined,
          });
        } else if (a.action === "save") {
          const g = a.goal,
            old = plan.goals.find((x) => x.id === g.id);
          check(
            validLink(g.annual) || old?.annual === g.annual,
            "الهدف السنوي غير متاح.",
          );
          check(
            !old?.logs.length ||
              (old.source === g.source && old.unit === g.unit),
            "لا يمكن تغيير مصدر أو وحدة إنجازات مسجلة.",
          );
          check(
            !g.reminder || g.reminder.startsWith(month + "-"),
            "التذكير خارج الشهر.",
          );
          check(
            g.source !== "discipline" || BigInt(g.target) <= 10000n,
            "النسبة تتجاوز 100%.",
          );
          check(
            !["clean", "check"].includes(g.source) || g.target === "100",
            "هدف غير صالح.",
          );
          check(
            g.unit === (g.source === "manual" ? g.unit : sourceUnit(g.source)),
            "وحدة القياس غير صالحة.",
          );
          check(
            !["hair", "growth", "habits"].includes(g.source) ||
              BigInt(g.target) % 100n === 0n,
            "عدد العادات يجب أن يكون صحيحًا.",
          );
          if (old)
            Object.assign(old, { note: undefined, reminder: undefined }, g);
          else plan.goals.push({ ...g, logs: [] });
        } else {
          const g = plan.goals.find((x) => x.id === a.id);
          check(g, "الهدف غير موجود.");
          if (a.action === "delete")
            plan.goals = plan.goals.filter((x) => x !== g);
          else {
            check(
              g.source === "manual" || g.source === "check",
              "التتبع التلقائي يعتمد على السجل الأصلي.",
            );
            if (a.action === "remove") {
              check(
                g.logs.some((x) => x.id === a.log),
                "التسجيل غير موجود.",
              );
              g.logs = g.logs.filter((x) => x.id !== a.log);
            } else {
              check(
                a.item.day.startsWith(month + "-") && a.item.day <= today,
                "اختر تاريخًا داخل الشهر لا يتجاوز اليوم.",
              );
              const old = g.logs.find((x) => x.id === a.item.id);
              check(
                g.source !== "check" ||
                  (a.item.value === "100" && (old || !g.logs.length)),
                "سبق تأكيد هذا الإنجاز.",
              );
              if (old) Object.assign(old, a.item);
              else g.logs.push(a.item);
            }
          }
        }
        const parsed = planSchema.safeParse(plan);
        check(parsed.success, "بلغت حد الشهر أو التسجيلات المسموح بها.");
        plan = parsed.data;
        const payload = JSON.stringify(plan);
        check(
          Buffer.byteLength(payload) <= 196608,
          "بلغت حد حجم خطة الشهر. اختصر الملاحظات.",
        );
        signature = receipt(key, "monthly", [month, row.plan, plan]);
        if (revision)
          await c.execute(
            "UPDATE monthly_plans SET revision=revision+1,request_key=?,payload=? WHERE month_key=?",
            [input.request, payload, month],
          );
        else
          await c.execute(
            "INSERT INTO monthly_plans(month_key,revision,request_key,payload) VALUES(?,1,?,?)",
            [month, input.request, payload],
          );
        revision++;
      }
      const next =
        month < lastMonth(today)
          ? await readPlan(c, adjacent(month, true))
          : null;
      const smart = targetsFor(month, today, entries);
      const { targets, core } = smart;
      if (month <= today.slice(0, 7)) {
        const [snapshot] = await rows(
          c,
          "SELECT targets FROM monthly_targets WHERE month_key=?",
          [month],
        );
        if (!snapshot) {
          await c.execute(
            "INSERT INTO monthly_targets(month_key,targets) VALUES(?,?) ON DUPLICATE KEY UPDATE month_key=month_key",
            [month, JSON.stringify(targets)],
          );
        } else {
          const saved: Targets =
            typeof snapshot.targets === "string"
              ? JSON.parse(snapshot.targets)
              : snapshot.targets;
          for (const source of ["net", "growth", "pay"] as const)
            targets[source].initial = saved[source].adjusted;
        }
      }
      const following = adjacent(month, true);
      const nextTargets = next
        ? targetsFor(
            following,
            today,
            following.slice(0, 4) === month.slice(0, 4)
              ? entries
              : (await load(following)).entries,
          ).targets
        : null;
      const records =
        month <= today.slice(0, 7)
          ? personalRecords(entries, habits, Number(month.slice(0, 4)), today)
              .best.filter((r) => r.date.startsWith(month))
              .map((r) => r.title)
          : [];
      return {
        ...smart,
        nextTargets,
        records,
        month,
        today,
        refreshMs: untilTomorrow(now),
        links,
        revision,
        plan,
        ...results(
          month,
          today,
          { ...plan, goals: [...core, ...plan.goals] },
          entries,
          habits,
        ),
        nextRevision: next?.revision ?? 0,
        copied: next?.plan.goals.flatMap((g) => (g.from ? [g.from] : [])) ?? [],
        signature,
      } satisfies MonthlyFrame & { signature: string | undefined };
    }),
  );
}
