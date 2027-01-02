import { LockKeyhole } from "lucide-react";
import { MemoryGate } from "./vault/MemoryGate";
import { OwnerSecurity } from "./OwnerSecurity";
import "./monthly/monthly.css";
import { Arrows, useTimeline } from "./history/controls";
import { general } from "./history/engine";
import { SearchButton } from "./search/Search";
import { SearchNavigation, destination } from "./search/navigation";
import type { Target as SearchTarget } from "../../shared/search";
import { Annual } from "./annual/Annual";
import { Discipline } from "./discipline/Discipline";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  BookLock,
  Check,
  ChevronDown,
  Wallet,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Plus,
  Settings2,
  Target,
  TrendingUp,
  X,
} from "lucide-react";
import { Center } from "./notifications/Center";
import { NotificationSettings } from "./notifications/Settings";
import { InstallApp } from "./InstallApp";
import { Brand } from "./Brand";

import { SystemStatus } from "./SystemStatus";
import type { Access } from "./access";
import type { Workspace } from "../../shared/workspace";

const Monthly = lazy(() => import("./monthly/Monthly"));
const Celebration = lazy(() => import("./monthly/celebration"));
const Evolution = lazy(() => import("./evolution/Evolution"));
// Keep failures loading the private-space bundle local to this view.
// A rejected React.lazy promise otherwise persists for the lifetime of the app.
function PrivateSpace({ ownerPin }: { ownerPin: boolean }) {
  const [entry, loaded] = useState<typeof import("./vault/Vault") | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    void import("./vault/Vault").then(
      (module) => {
        if (current) loaded(module);
      },
      () => {
        if (current) loaded(null);
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);
  if (entry === null)
    return (
      <div role="alert">
        تعذّر تحميل مساحتي الخاصة. راجع الاتصال.{" "}
        <button
          type="button"
          onClick={() => {
            loaded(undefined);
            retry((n) => n + 1);
          }}
        >
          إعادة المحاولة
        </button>
      </div>
    );
  if (!entry)
    return (
      <div role="status" className="space-loading">
        جارٍ تحميل مساحتي الخاصة…
      </div>
    );
  const Vault = entry.default;
  return <Vault ownerPin={ownerPin} />;
}
const pages = [
  ["dashboard", "لوحة القيادة", "الرئيسية", LayoutDashboard],
  ["discipline", "الانضباط اليومي", "الانضباط", ListChecks],
  ["goals", "أهدافي", "أهدافي", Target],
  ["finance", "المالية", "المالية", Wallet],
  ["evolution", "تطوّري", "تطوّري", TrendingUp],
  ["vault", "مساحتي الخاصة", "مساحتي", BookLock],
  ["settings", "الإعدادات", "الإعدادات", Settings2],
] as const;

type Props = { access: Access; data: Workspace };
const currentPage = () =>
  pages.find((page) => page[0] === location.hash.slice(1).split("/")[0]) ??
  pages[0];

function YearPicker({ access, data: { settings, years } }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const next = Number(years.at(-1)) + 1;
  return (
    <>
      <button
        className="year-picker"
        aria-haspopup="dialog"
        aria-label={`اختيار السنة، ${settings.activeYear}`}
        onClick={() => dialog.current?.showModal()}
      >
        <CalendarDays size={17} />
        {settings.activeYear}
        <ChevronDown size={15} />
      </button>
      <dialog ref={dialog} aria-labelledby="years-title">
        <div className="dialog-header">
          <CalendarDays size={20} />
          <h2 id="years-title">سنواتي</h2>
          <button
            className="close"
            aria-label="إغلاق"
            onClick={() => dialog.current?.close()}
          >
            <X size={21} />
          </button>
        </div>
        <div className="years">
          {years.map((year) => (
            <button
              key={year}
              aria-pressed={year === settings.activeYear}
              disabled={access.busy}
              onClick={() => {
                if (year !== settings.activeYear)
                  void access.save({ ...settings, activeYear: year });
                dialog.current?.close();
              }}
            >
              {year}
              {year === settings.activeYear && <Check size={18} />}
            </button>
          ))}
        </div>
        {next <= 9999 && (
          <button
            className="primary"
            disabled={access.busy}
            onClick={() => {
              void access.save({ year: next, revision: settings.revision });
              dialog.current?.close();
            }}
          >
            <Plus size={18} />
            إضافة سنة {next}
          </button>
        )}
      </dialog>
    </>
  );
}

const zones = Array.from(
  new Set(["Africa/Casablanca", "UTC", ...Intl.supportedValuesOf("timeZone")]),
);
const currencies = Array.from(
  new Set(["MAD", ...Intl.supportedValuesOf("currency")]),
);
const money = new Intl.DisplayNames(["ar-MA"], { type: "currency" });

function Preferences({ data, access }: Props) {
  const p = data.settings;
  const [storage, setStorage] = useState<{
    used: number;
    capacity: number;
    available: number;
  }>();
  const bytes = (n: number) =>
    new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
      n >= 1e9 ? n / 1e9 : n / 1e6,
    ) + (n >= 1e9 ? " GB" : " MB");
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/vault/usage", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.ok) setStorage(await res.json());
      })
      .catch(() => {
        /* Storage is optional on hosts without a configured directory. */
      });
    return () => controller.abort();
  }, []);
  return (
    <section className="preferences">
      <h2>الوقت والعرض</h2>
      <label>
        المنطقة الزمنية
        <select
          dir="ltr"
          disabled={access.busy}
          value={p.timeZone}
          onChange={(e) => void access.save({ ...p, timeZone: e.target.value })}
        >
          {Array.from(new Set([...zones, p.timeZone])).map((zone) => (
            <option key={zone} value={zone}>
              {zone === "Africa/Casablanca" ? "توقيت المغرب" : zone}
            </option>
          ))}
        </select>
      </label>
      <label>
        تنسيق الساعة
        <select
          disabled={access.busy}
          value={p.hourCycle}
          onChange={(e) =>
            void access.save({
              ...p,
              hourCycle: Number(e.target.value) === 12 ? 12 : 24,
            })
          }
        >
          <option value="24">24 ساعة</option>
          <option value="12">12 ساعة</option>
        </select>
      </label>
      <label>
        عملة العرض
        <select
          disabled={access.busy}
          value={p.currency}
          onChange={(e) => void access.save({ ...p, currency: e.target.value })}
        >
          {Array.from(new Set([...currencies, p.currency])).map((code) => (
            <option key={code} value={code}>
              {money.of(code)} ({code})
            </option>
          ))}
        </select>
      </label>
      {p.currency !== "MAD" && (
        <small>
          يُحفظ تفضيل العملة فقط. الحسابات والمبالغ المعروضة بالدرهم المغربي دون
          تحويل.
        </small>
      )}
      <div className="session-row">
        <span>إدارة السنوات</span>
        <YearPicker access={access} data={data} />
      </div>
      <InstallApp />
      <OwnerSecurity access={access} />
      <MemoryGate ownerPin={access.mode.pin} />
      <NotificationSettings />
      {storage && (
        <section className="storage">
          <h2>التخزين الخاص</h2>
          <div>
            <bdi dir="ltr">
              {bytes(storage.used)} / {bytes(storage.capacity)}
            </bdi>
            <span>
              المتاح تقديريًا <bdi dir="ltr">{bytes(storage.available)}</bdi>
            </span>
          </div>
          <meter
            aria-label="المساحة المستخدمة"
            max={storage.capacity}
            value={storage.used}
          />
        </section>
      )}
      <h2>الجلسة</h2>
      <div className="session-row">
        <SystemStatus />
        <SignOut access={access} />
      </div>
    </section>
  );
}

function SignOut({ access }: { access: Access }) {
  return (
    <button
      className="logout"
      disabled={access.busy}
      onClick={() => void access.logout()}
    >
      <LogOut size={18} />
      تسجيل الخروج
    </button>
  );
}

export function Shell(props: Props) {
  const { access, data } = props;
  const [page, setPage] = useState(currentPage);
  const stack = useTimeline();
  const [updates, update] = useState({ view: 0, inbox: 0 });
  useEffect(() => {
    const clear = () => general.clear();
    window.addEventListener("pagehide", clear);
    return () => {
      window.removeEventListener("pagehide", clear);
      clear();
    };
  }, []);
  const [id, title] = page;
  const monthly = id === "goals" && location.hash.split("/")[1] === "monthly";
  const [visit, arrive] = useState<{ target?: SearchTarget; serial: number }>({
    serial: 0,
  });
  function changed(scope: string) {
    const ledger = scope === "annual" || scope === "habits";
    const settings = scope === "settings";
    const inbox = scope === "inbox";
    if (settings) void access.refresh();
    if (ledger || settings) {
      if ("BroadcastChannel" in window) {
        const c = new BroadcastChannel(
          settings
            ? "oscar-access"
            : scope === "annual"
              ? "oscar-annual"
              : "oscar-discipline",
        );
        c.postMessage(
          settings ? "refresh" : scope === "annual" ? "all" : "change",
        );
        c.close();
      }
    }
    if (scope.startsWith("notice:"))
      window.dispatchEvent(new Event("oscar-preferences"));
    if (
      ledger ||
      settings ||
      scope === "evolution" ||
      scope.startsWith("monthly:") ||
      inbox
    ) {
      update((v) => ({
        view: v.view + Number(!inbox),
        inbox: v.inbox + Number(inbox),
      }));
    }
  }
  async function jump(target: SearchTarget) {
    const route = destination(target.section);
    if (!route || access.busy) return;
    if (target.section === "monthly") {
      history.pushState(null, "", "#goals/monthly/" + target.id.split("/")[0]);
      setPage(currentPage());
      arrive((v) => ({ target, serial: v.serial + 1 }));
      window.scrollTo(0, 0);
      return;
    }
    // Annual endpoints enforce the active year. Switch through the same
    // revision-checked action as the year picker, only on explicit navigation.
    if (
      (route === "goals" || route === "finance" || route === "discipline") &&
      target.year &&
      target.year !== data.settings.activeYear
    ) {
      if (
        !data.years.includes(target.year) ||
        !(await access.save({ ...data.settings, activeYear: target.year }))
      )
        return;
    }
    if (location.hash !== "#" + route) history.pushState(null, "", "#" + route);
    setPage(currentPage());
    arrive((v) => ({
      target,
      serial: target.section === "moments" ? v.serial : v.serial + 1,
    }));
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    const navigate = () => {
      arrive((v) => ({ serial: v.serial }));
      setPage(currentPage());
      window.scrollTo(0, 0);
      document.getElementById("page-title")?.focus();
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  useEffect(() => {
    document.title = title + " | OSCAR OS";
    return () => {
      document.title = "OSCAR OS";
    };
  }, [title]);

  return (
    <div className="workspace">
      <Suspense fallback={null}>
        <Celebration year={data.settings.activeYear} />
      </Suspense>
      <aside>
        <Brand />
        <nav aria-label="التنقل الرئيسي">
          {pages.map(([key, label, short, Symbol]) => (
            <a
              key={key}
              href={"#" + key}
              aria-label={label}
              aria-current={key === id ? "page" : undefined}
            >
              <Symbol size={21} aria-hidden />
              <span>{label}</span>
              <small>{short}</small>
            </a>
          ))}
        </nav>
        {id !== "settings" && (
          <div className="exit">
            <SignOut access={access} />
          </div>
        )}
      </aside>
      <SearchNavigation.Provider value={{ target: visit.target, jump }}>
        <main className="content">
          <header>
            <Brand />
            <h1 id="page-title" tabIndex={-1}>
              {title}
            </h1>
            <div className="notice-controls">
              <Arrows stack={stack} disabled={access.busy} done={changed} />
              {access.mode.pin && (
                <button
                  className="owner-lock"
                  aria-label="قفل التطبيق"
                  title="قفل التطبيق"
                  onClick={access.lock}
                >
                  <LockKeyhole size={19} />
                </button>
              )}
              <SearchButton />
              <Center key={updates.inbox} />
              <a
                href="#settings"
                className="mobile-settings"
                aria-label="الإعدادات"
                aria-current={id === "settings" ? "page" : undefined}
              >
                <Settings2 size={21} />
              </a>
            </div>
            <div className="year-slot">
              {id !== "vault" && id !== "settings" && !monthly && (
                <YearPicker {...props} />
              )}
            </div>
          </header>
          <div className="feedback" role="status">
            {access.busy ? "جارٍ الحفظ…" : access.saved ? "تم الحفظ" : ""}
          </div>
          {stack.error && (
            <p className="warning" role="alert">
              {stack.error}
            </p>
          )}
          {access.error && (
            <p className="warning" role="alert">
              {access.error}
            </p>
          )}
          <div
            inert={stack.running}
            key={
              id +
              visit.serial +
              ":" +
              (id === "vault" || id === "settings" ? 0 : updates.view)
            }
            className="view"
          >
            {id === "dashboard" ? (
              <Annual
                key={data.settings.activeYear}
                year={data.settings.activeYear}
                refresh={access.refresh}
                dashboard={data.settings}
              />
            ) : id === "discipline" ? (
              <Discipline
                key={data.settings.activeYear}
                year={data.settings.activeYear}
                refresh={access.refresh}
              />
            ) : id === "goals" || id === "finance" ? (
              <>
                {id === "goals" && (
                  <div
                    role="navigation"
                    aria-label="خطط الأهداف"
                    className="mp-tabs"
                  >
                    <a
                      href="#goals"
                      aria-current={!monthly ? "page" : undefined}
                    >
                      الأهداف السنوية
                    </a>
                    <a
                      href="#goals/monthly"
                      aria-current={monthly ? "page" : undefined}
                    >
                      الأهداف الشهرية
                    </a>
                  </div>
                )}
                {monthly ? (
                  <Suspense fallback="جارٍ تحميل الخطة…">
                    <Monthly key={location.hash} />
                  </Suspense>
                ) : (
                  <Annual
                    key={data.settings.activeYear}
                    year={data.settings.activeYear}
                    refresh={access.refresh}
                    finance={id === "finance"}
                  />
                )}
              </>
            ) : id === "evolution" ? (
              <Suspense fallback="جارٍ تحميل المؤشرات…">
                <Evolution
                  key={data.settings.activeYear}
                  year={data.settings.activeYear}
                  refresh={access.refresh}
                />
              </Suspense>
            ) : id === "vault" ? (
              <PrivateSpace ownerPin={access.mode.pin} />
            ) : (
              <Preferences {...props} />
            )}
          </div>
        </main>
      </SearchNavigation.Provider>
    </div>
  );
}
