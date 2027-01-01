import { useHold } from "../history/controls";
import { useTarget } from "../search/navigation";
import {
  useLayoutEffect,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { BookOpen, LockKeyhole, Trophy, Lightbulb } from "lucide-react";
import { usePrivateTimeline } from "../history/controls";
import { activate, memory } from "./lease";
import Security from "./Security";
import { MemoryGate } from "./MemoryGate";
import { Achievements } from "./Achievements";
import { Library } from "./Library";
import { Collections } from "./Collections";
import { Shelf } from "./shelf";
import "./vault.css";

const groups = [
  ["moments", "ذكرياتي", BookOpen],
  ["security", "خزنتي الخاصة", LockKeyhole],

  ["ideas", "بنك أفكاري", Lightbulb],
  ["achievements", "إنجازاتي", Trophy],
] as const;
const bytes = (n: number) =>
  n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : (n / 1e6).toFixed(2) + " MB";
type Group = (typeof groups)[number][0];
function route() {
  const hash = location.hash.split("/")[1];
  return groups.find(([id]) => id === hash)?.[0] ?? "moments";
}
export default function Vault({ ownerPin }: { ownerPin: boolean }) {
  const target = useTarget();
  const [group, choose] = useState<Group>(
    () => groups.find(([id]) => id === target?.section)?.[0] ?? route(),
  );
  const [grant, enter] = useState("");
  useEffect(() => {
    const navigate = () => {
      const next = route();
      if (next !== "moments") enter("");
      choose(next);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  return (
    <div className={"vault v-" + group}>
      <div className="v-tabs">
        {groups.map(([id, name, Icon]) => (
          <button
            key={id}
            aria-pressed={group === id}
            onClick={() => {
              if (id === group) return;
              enter("");
              choose(id);
              history.replaceState(null, "", "#vault/" + id);
              window.scrollTo(0, 0);
            }}
          >
            <Icon />
            {name}
          </button>
        ))}
      </div>
      {group === "moments" ? (
        grant ? (
          <Opened grant={grant} enter={enter} />
        ) : (
          <MemoryGate ownerPin={ownerPin} enter={enter} />
        )
      ) : (
        <Content key={group} group={group} />
      )}
    </div>
  );
}
function Opened({
  grant,
  enter,
}: {
  grant: string;
  enter: (value: string) => void;
}) {
  const [controller] = useState(() => new AbortController());
  const stack = usePrivateTimeline(controller.signal, grant);
  const [shelf] = useState(() => new Shelf());
  useLayoutEffect(() => {
    const release = activate(grant, stack, () => enter(""));
    return () => {
      void shelf.flush();
      release();
    };
  }, [grant, stack, enter, shelf]);
  return <Content group="moments" shelf={shelf} />;
}
function Content({ group, shelf }: { group: Group; shelf?: Shelf }) {
  const [s] = useState(() => shelf ?? new Shelf());
  const target = useTarget();
  useSyncExternalStore(s.subscribe, s.snapshot);
  useHold(s.dirty || !!s.activity || !!s.loading.size, memory()?.timeline);
  useEffect(() => s.observe(), [s]);
  useEffect(() => {
    void s.load(group);
  }, [s, group]);
  useEffect(() => {
    void s.meter();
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
          "nav a,.mobile-settings,.exit button,.notice-link,.find-result,.v-tabs button",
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
      if (!shelf) void s.flush();
    };
  }, [s, shelf]);
  const { usage } = s;
  return (
    <>
      <div className="v-line v-meta">
        <span>
          {group === "security"
            ? "PRIVATE VAULT"
            : group === "ideas"
              ? "IDEA BANK"
              : group.toUpperCase()}
        </span>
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
        <Security s={s} />
      ) : group === "moments" ? (
        <Library key={target?.id ?? group} library="moments" s={s} />
      ) : group === "achievements" ? (
        <Achievements s={s} />
      ) : (
        <Collections collection="ideas" s={s} />
      )}
    </>
  );
}
