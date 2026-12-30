import { useHold } from "../history/controls";
import { useTarget } from "../search/navigation";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BookOpen,
  LockKeyhole,
  PanelsTopLeft,
  Lightbulb,
  Compass,
} from "lucide-react";
import type { Section } from "../../../shared/vault";
import { Library } from "./Library";
import { Collections } from "./Collections";
import { Shelf } from "./shelf";
import "./vault.css";

const Security = lazy(() => import("./Security"));
const groups = [
  ["moments", "ذكرياتي", BookOpen],
  ["security", "خزنتي الخاصة", LockKeyhole],
  ["vision", "لوحة رؤيتي", PanelsTopLeft],
  ["ideas", "بنك أفكاري", Lightbulb],
  ["future", "مستقبلي", Compass],
] as const;
const bytes = (n: number) =>
  n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : (n / 1e6).toFixed(2) + " MB";
export default function Vault() {
  const [s] = useState(() => new Shelf());
  useSyncExternalStore(s.subscribe, s.snapshot);
  useHold(s.dirty || !!s.activity || !!s.loading.size);
  useEffect(() => s.observe(), [s]);
  const area = useTarget()?.section;
  const [group, choose] = useState<Section>(
    area === "ideas" || area === "future" || area === "vision"
      ? area
      : "moments",
  );
  useEffect(() => {
    void s.load(group);
  }, [s, group]);
  useEffect(() => {
    void s.meter();
    const moments = () => {
      if (location.hash === "#vault/moments") choose("moments");
    };
    window.addEventListener("hashchange", moments);
    const warn = (e: BeforeUnloadEvent) => {
      if (s.dirty || s.activity) {
        e.preventDefault();
        e.returnValue = true;
      }
    };
    const leave = (e: MouseEvent) => {
      if (
        !(e.target instanceof Element) ||
        !e.target.closest(
          "nav a,.mobile-settings,.exit button,.notice-link,.find-result",
        )
      )
        return;
      if (s.dirty || s.activity) {
        e.preventDefault();
        e.stopPropagation();
        void s.flush();
        if (!s.saveError) {
          s.report("انتظر اكتمال الحفظ ثم انتقل إلى القسم المطلوب.");
        }
      }
    };
    const flush = () => {
      if (document.hidden) void s.flush();
    };
    document.addEventListener("visibilitychange", flush);
    document.addEventListener("click", leave, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      document.removeEventListener("click", leave, true);
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("hashchange", moments);
      void s.flush();
    };
  }, [s]);
  const { usage } = s;
  return (
    <div className={"vault v-" + group}>
      <div className="v-tabs">
        {groups.map(([id, name, Icon]) => (
          <button
            key={id}
            aria-pressed={group === id}
            onClick={() => {
              choose(id);
              s.report();
            }}
          >
            <Icon />
            {name}
          </button>
        ))}
      </div>
      <div className="v-line v-meta">
        <span>{group === "vision" ? "VISION BOARD" : group.toUpperCase()}</span>
        <small role="status">{s.status}</small>
        {usage && (s.activity || s.error) && (
          <small title="المساحة مشتركة وقد يتغير المتاح الفعلي" dir="rtl">
            متاح تقديريًا <bdi dir="ltr">{bytes(usage.available)}</bdi>
            <meter min={0} max={usage.capacity} value={usage.used} />
            <bdi dir="ltr">{bytes(usage.used)} / 40 GB</bdi>
          </small>
        )}
      </div>
      {(s.saveError || s.error) && (
        <div className="v-line" role="alert">
          {s.saveError || s.error}
          {s.saveError ? (
            <button onClick={() => void s.flush()}>إعادة الحفظ</button>
          ) : !s.loaded.has(group) ? (
            <button onClick={() => void s.load(group)}>إعادة المحاولة</button>
          ) : (
            <button
              onClick={() => {
                s.report();
              }}
            >
              إغلاق
            </button>
          )}
        </div>
      )}
      {!s.loaded.has(group) ? (
        !s.error && "جارٍ التحميل…"
      ) : group === "security" ? (
        <Suspense fallback="جارٍ التحميل…">
          <Security s={s} />
        </Suspense>
      ) : group === "moments" || group === "vision" ? (
        <Library key={group} library={group} s={s} />
      ) : (
        <Collections key={group} collection={group} s={s} />
      )}
    </div>
  );
}
