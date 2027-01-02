import { general } from "../history/engine";
import { useHold } from "../history/controls";
import { replay } from "../history/request";
import type { Command } from "../../../shared/notifications";
import { useTarget } from "../search/navigation";
import { useEffect, useState, useRef } from "react";
import { BellRing } from "lucide-react";
import {
  categories,
  labels,
  type Configuration,
  type Reminder,
} from "../../../shared/notifications";
import { activationFailure } from "./activationDiagnostic";
import { message, notify } from "./api";
import { Devices, type Run } from "./Devices";

function Options() {
  const target = useTarget();
  const selected = target?.section === "reminders" ? target.id : undefined;
  const [data, set] = useState<Configuration>();
  const [draft, edit] = useState<Configuration["preferences"]>();
  const [reminder, choose] = useState<Reminder>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState(""),
    [status, say] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    void notify<Configuration>({ action: "settings", selected })
      .then((d) => {
        if (active) {
          set(d);
          if (selected) choose(d.reminders.find((r) => r.key === selected));
          edit(d.preferences);
          fail("");
        }
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
    };
  }, [attempt, selected]);
  useEffect(() => {
    const load = () => {
      choose(undefined);
      retry((n) => n + 1);
    };
    window.addEventListener("oscar-preferences", load);
    return () => window.removeEventListener("oscar-preferences", load);
  }, []);
  useHold(
    busy ||
      (!!data &&
        (JSON.stringify(draft) !== JSON.stringify(data.preferences) ||
          (!!reminder &&
            JSON.stringify(reminder) !==
              JSON.stringify(
                data.reminders.find((r) => r.key === reminder.key),
              )))),
  );
  if (!data || !draft)
    return error ? (
      <p role="alert">
        {error}
        <button onClick={() => retry((n) => n + 1)}>إعادة المحاولة</button>
      </p>
    ) : (
      <p>جارٍ التحميل…</p>
    );
  const run: Run = async (work, success, refreshStage) => {
    if (busy) return;
    wait(true);
    fail("");
    say("");
    try {
      const result = await work();
      const next = await notify<Configuration>(
        { action: "settings" },
        refreshStage,
      );
      set(next);
      if (
        refreshStage &&
        (!result ||
          typeof result !== "object" ||
          !("registered" in result) ||
          !next.devices.some((d) => d.current && d.id === result.registered))
      )
        throw activationFailure(
          "REFRESH",
          new DOMException("", "InvalidStateError"),
        );
      if (next.revision !== data.revision) {
        if (
          JSON.stringify(draft) !== JSON.stringify(data.preferences) &&
          JSON.stringify(draft) !== JSON.stringify(next.preferences)
        ) {
          set({
            ...next,
            revision: data.revision,
            preferences: data.preferences,
          });
          throw Error(
            "تغيّرت التفضيلات على جهاز آخر. أغلق الإعدادات وافتحها مجددًا.",
          );
        }
        edit(next.preferences);
      }
      say(success);
    } catch (e) {
      fail(message(e));
    } finally {
      wait(false);
    }
  };
  const record = async (
    cmd: Extract<Command, { action: "save" | "cancel" | "remind" }>,
  ) => {
    const finish = general.begin();
    try {
      await notify(cmd);
      if (cmd.action === "save") {
        const prior = data.preferences;
        finish({
          scope: "notice:preferences",
          before: cmd.revision,
          after: cmd.revision + 1,
          async run(redo, revision) {
            await replay("notifications", {
              action: "save",
              preferences: redo ? cmd.preferences : prior,
              revision,
            });
            return revision + 1;
          },
        });
      } else {
        const { key, revision: before } =
          cmd.action === "cancel" ? cmd : cmd.reminder;
        const prior = data.reminders.find((r) => r.key === key);
        finish({
          scope: "notice:" + key,
          before,
          after: before + 1,
          async run(redo, revision) {
            const cancel = cmd.action === "cancel" ? redo : !redo && !prior;
            const action = cancel
              ? "cancel"
              : cmd.action === "cancel" || !prior
                ? "reactivate"
                : "remind";
            const value =
              cmd.action === "remind" && redo ? cmd.reminder : prior;
            await replay(
              "notifications",
              action === "remind"
                ? { action, reminder: { ...value, revision } }
                : { action, key, revision },
            );
            return revision + 1;
          },
        });
      }
    } finally {
      finish();
    }
  };
  const quiet = draft.quiet;
  return (
    <>
      <fieldset disabled={busy}>
        <div className="notice-row">
          <label>
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => edit({ ...draft, enabled: e.target.checked })}
            />
            تفعيل الإشعارات
          </label>
        </div>
        <p>
          جميع الأوقات بتوقيت المغرب. يُرسل تذكير الموعد المحدد في يومه وقبله
          بعدد الأيام المختار.
        </p>
        {categories.map((k) => {
          const r = draft[k];
          return (
            <div className="notice-row" key={k}>
              <label>
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={(e) =>
                    edit({ ...draft, [k]: { ...r, enabled: e.target.checked } })
                  }
                />
                {labels[k]}
              </label>
              {"time" in r && (
                <input
                  type="time"
                  aria-label={"توقيت " + labels[k]}
                  value={r.time}
                  onChange={(e) =>
                    edit({ ...draft, [k]: { ...r, time: e.target.value } })
                  }
                />
              )}
              {"days" in r && (
                <label>
                  قبل{" "}
                  <input
                    aria-label={"أيام التذكير قبل " + labels[k]}
                    type="number"
                    min={1}
                    max={31}
                    value={r.days || ""}
                    onChange={(e) =>
                      edit({
                        ...draft,
                        [k]: { ...r, days: Number(e.target.value) },
                      })
                    }
                  />{" "}
                  يوم
                </label>
              )}
            </div>
          );
        })}
        <div className="notice-row">
          <label>
            <input
              type="checkbox"
              checked={quiet.enabled}
              onChange={(e) =>
                edit({
                  ...draft,
                  quiet: { ...quiet, enabled: e.target.checked },
                })
              }
            />
            ساعات الصمت
          </label>
          {quiet.enabled && (
            <>
              <label>
                من{" "}
                <input
                  type="time"
                  value={quiet.start}
                  onChange={(e) =>
                    edit({
                      ...draft,
                      quiet: { ...quiet, start: e.target.value },
                    })
                  }
                />
              </label>
              <label>
                إلى{" "}
                <input
                  type="time"
                  value={quiet.end}
                  onChange={(e) =>
                    edit({ ...draft, quiet: { ...quiet, end: e.target.value } })
                  }
                />
              </label>
            </>
          )}
        </div>
        <button
          className="notice-primary"
          onClick={() => {
            if (
              !quiet.start ||
              !quiet.end ||
              (quiet.enabled && quiet.start === quiet.end) ||
              categories.some((k) => {
                const rule = draft[k];
                return (
                  ("time" in rule && !rule.time) ||
                  ("days" in rule &&
                    (!Number.isInteger(rule.days) ||
                      rule.days < 1 ||
                      rule.days > 31))
                );
              })
            ) {
              fail("تحقّق من التوقيت وفترة الصمت وعدد الأيام من 1 إلى 31.");
              return;
            }
            void run(
              () =>
                record({
                  action: "save",
                  revision: data.revision,
                  preferences: draft,
                }),
              "تم حفظ إعدادات الإشعارات.",
            );
          }}
        >
          حفظ إعدادات الإشعارات
        </button>
        <section>
          <h3>تذكيراتي الشخصية</h3>
          {data.reminders.map((r) => (
            <div key={r.key} className="notice-row">
              <span>
                {r.title}
                <small dir="ltr">{r.at.replace("T", " ")}</small>
              </span>
              <button onClick={() => choose(r)}>تعديل</button>
              <button
                onClick={() =>
                  void run(async () => {
                    await record({
                      action: "cancel",
                      key: r.key,
                      revision: r.revision,
                    });
                    if (reminder?.key === r.key) choose(undefined);
                  }, "تم إلغاء التذكير.")
                }
              >
                إلغاء التذكير
              </button>
            </div>
          ))}
          {!reminder ? (
            <button
              className="notice-primary"
              onClick={() =>
                choose({
                  key: crypto.randomUUID(),
                  at: "",
                  title: "",
                  note: "",
                  revision: 0,
                })
              }
            >
              إضافة تذكير
            </button>
          ) : (
            <form
              className="notice-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await record({ action: "remind", reminder });
                  choose(undefined);
                }, "تم حفظ التذكير.");
              }}
            >
              <label>
                العنوان
                <input
                  type="text"
                  dir="auto"
                  required
                  maxLength={120}
                  autoFocus={reminder.key === selected}
                  value={reminder.title}
                  onChange={(e) =>
                    choose({ ...reminder, title: e.target.value })
                  }
                />
              </label>
              <label>
                التاريخ والوقت
                <input
                  type="datetime-local"
                  required
                  value={reminder.at}
                  onChange={(e) => choose({ ...reminder, at: e.target.value })}
                />
              </label>
              <label>
                الوصف (اختياري)
                <input
                  type="text"
                  dir="auto"
                  maxLength={500}
                  value={reminder.note}
                  onChange={(e) =>
                    choose({ ...reminder, note: e.target.value })
                  }
                />
              </label>
              <div className="notice-actions">
                <button type="submit">حفظ التذكير</button>
                <button type="button" onClick={() => choose(undefined)}>
                  تراجع
                </button>
              </div>
            </form>
          )}
        </section>
        <Devices data={data} run={run} />
      </fieldset>
      {(error || status) && (
        <p className="notice-result" role={error ? "alert" : "status"}>
          {error || status}
        </p>
      )}
    </>
  );
}

export function NotificationSettings() {
  const ref = useRef<HTMLDetailsElement>(null);
  const hit = useTarget();
  const [open, show] = useState(false);
  useEffect(() => {
    function navigate() {
      if (
        (location.hash === "#settings/notifications" ||
          (hit?.section === "reminders" && location.hash === "#settings")) &&
        ref.current
      ) {
        ref.current.open = true;
        ref.current.scrollIntoView({ block: "start" });
        history.replaceState(null, "", "#settings");
      }
    }
    navigate();
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, [hit]);
  return (
    <details
      className="notice-settings"
      ref={ref}
      onToggle={(e) => show(e.currentTarget.open)}
    >
      <summary>
        <BellRing size={17} />
        إعدادات الإشعارات
      </summary>
      {open && <Options />}
    </details>
  );
}
