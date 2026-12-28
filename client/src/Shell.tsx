import { Annual } from "./annual/Annual";
import { Discipline } from "./discipline/Discipline";
import { Dial } from "./Dial";
import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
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
import { Brand } from "./Brand";
import { Landscape } from "./Landscape";
import { SystemStatus } from "./SystemStatus";
import type { Access } from "./access";
import type { Workspace, Settings } from "../../shared/workspace";
import { yearPosition } from "./calendar";

const pages = [
  ["dashboard", "لوحة القيادة", "الرئيسية", LayoutDashboard],
  ["discipline", "الانضباط اليومي", "الانضباط", ListChecks],
  ["goals", "أهدافي", "أهدافي", Target, "لا توجد أهداف مسجّلة"],
  ["finance", "المالية", "المالية", Wallet, "لا توجد معاملات مالية"],
  ["evolution", "تطوّري", "تطوّري", TrendingUp, "لا توجد إنجازات مسجّلة"],
  ["settings", "الإعدادات", "الإعدادات", Settings2],
] as const;

type Props = { access: Access; data: Workspace };
const currentPage = () =>
  pages.find((page) => page[0] === location.hash.slice(1)) ?? pages[0];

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

function Dashboard({ settings }: { settings: Settings }) {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setToday(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const { activeYear: year, timeZone } = settings;
  const { days, elapsed, currentMonth } = yearPosition(today, timeZone, year);
  const monthName = new Intl.DateTimeFormat("ar-MA", {
    month: "long",
    timeZone: "UTC",
  });
  return (
    <>
      <div className="panorama">
        <Landscape />
        <Dial settings={settings} />
      </div>
      <section className="timeline">
        <div className="timeline-title">
          <h2>
            مسار السنة <b>{year}</b>
          </h2>
          <span>
            الأيام المنقضية{" "}
            <bdi dir="ltr">
              <strong>{elapsed}</strong> / {days}
            </bdi>
          </span>
        </div>
        <progress aria-label="الأيام المنقضية" max={days} value={elapsed} />
        <ol>
          {Array.from({ length: 12 }, (_, month) => (
            <li
              key={month}
              aria-current={month === currentMonth ? "date" : undefined}
            >
              {monthName.format(new Date(Date.UTC(year, month, 1)))}
            </li>
          ))}
        </ol>
      </section>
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

function Preferences({ data: { settings: p }, access }: Props) {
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
            <option key={zone}>{zone}</option>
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
  const [id, title, , Icon, empty] = page;
  useEffect(() => {
    const navigate = () => {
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
        <div className="exit">
          <SignOut access={access} />
        </div>
      </aside>
      <main className="content">
        <header>
          <h1 id="page-title" tabIndex={-1}>
            {title}
          </h1>
          <YearPicker {...props} />
        </header>
        <div className="feedback" role="status">
          {access.busy ? "جارٍ الحفظ…" : access.saved ? "تم الحفظ" : ""}
        </div>
        {access.error && (
          <p className="warning" role="alert">
            {access.error}
          </p>
        )}
        <div key={id} className="view">
          {id === "dashboard" ? (
            <>
              <Dashboard settings={data.settings} />
              <Discipline
                overview
                key={data.settings.activeYear}
                year={data.settings.activeYear}
                refresh={access.refresh}
              />
            </>
          ) : id === "discipline" ? (
            <Discipline
              key={data.settings.activeYear}
              year={data.settings.activeYear}
              refresh={access.refresh}
            />
          ) : id === "goals" || id === "finance" ? (
            <Annual
              key={data.settings.activeYear}
              year={data.settings.activeYear}
              refresh={access.refresh}
              finance={id === "finance"}
            />
          ) : id === "settings" ? (
            <Preferences {...props} />
          ) : (
            <section className="empty">
              <div className="seal">
                <Icon size={42} strokeWidth={1.25} />
              </div>
              <h2>
                {empty} لسنة {data.settings.activeYear}
              </h2>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
