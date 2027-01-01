import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowUpLeft, Search, X, LockKeyhole } from "lucide-react";
import { sections, fold, limit, type Hit } from "../../../shared/search";
import { request } from "../access";
import { SearchNavigation } from "./navigation";
import "./search.css";

export function SearchButton() {
  const [open, set] = useState(false);
  function launch() {
    if (document.querySelector("dialog[open]")) return;
    // Only a signal, never pass a search term or decrypted data across this boundary.
    if (document.dispatchEvent(new Event("oscar-search", { cancelable: true })))
      set(true);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey ||
        e.code !== "KeyK"
      )
        return;
      e.preventDefault();
      if (!e.repeat) launch();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <button
        className="find-trigger"
        aria-label="البحث الشامل"
        aria-keyshortcuts="Meta+k Control+k"
        title="بحث · ⌘ K / Ctrl K"
        onClick={launch}
      >
        <Search size={21} />
      </button>
      {open && <SearchDialog close={() => set(false)} />}
    </>
  );
}

type Local = { render: (query: string) => ReactNode; allowExit: boolean };
export function SearchDialog({
  close,
  local,
}: {
  close: () => void;
  local?: Local;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [personal, switchMode] = useState(!!local);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="finder"
      aria-labelledby="find-label"
      onCancel={close}
    >
      <div className="dialog-header">
        {personal ? <LockKeyhole size={20} /> : <Search size={20} />}
        <h2 id="find-label">
          {personal ? "بحث خاص على هذا الجهاز" : "البحث الشامل"}
        </h2>
        <button className="close" aria-label="إغلاق البحث" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {local && local.allowExit && (
        <div className="find-modes">
          <button aria-pressed={personal} onClick={() => switchMode(true)}>
            داخل الخزنة فقط
          </button>
          <button aria-pressed={!personal} onClick={() => switchMode(false)}>
            عام دون الخزنة
          </button>
        </div>
      )}
      {personal && local ? (
        <PrivateInput render={local.render} />
      ) : (
        <General close={close} />
      )}
    </dialog>,
    document.body,
  );
}

function Input({
  value,
  change,
  placeholder,
}: {
  value: string;
  change: (v: string) => void;
  placeholder: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <input
      ref={ref}
      className="find-input"
      type="search"
      dir="auto"
      aria-label="كلمة البحث"
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="off"
      maxLength={100}
      value={value}
      onChange={(e) => change(e.target.value)}
    />
  );
}

// Separate component lifetimes: switching scope destroys the input and its state.
function PrivateInput({ render }: Pick<Local, "render">) {
  const [term, set] = useState("");
  const [ready, settle] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => settle(term), 120);
    return () => clearTimeout(timer);
  }, [term]);
  return (
    <>
      <Input
        value={term}
        change={set}
        placeholder="العنوان أو المجلد أو التصنيف أو اسم المرفق"
      />
      <div className="find-list" aria-live="polite">
        {!fold(term)
          ? "بحث محلي لا يشمل القيم السرية."
          : ready === term
            ? render(term)
            : "جارٍ البحث…"}
      </div>
    </>
  );
}
type Filter = { query: string; section: string; year: string };
function General({ close }: { close: () => void }) {
  const { jump } = useContext(SearchNavigation);
  const [filter, update] = useState<Filter>({
    query: "",
    section: "",
    year: "",
  });
  const [response, receive] = useState<{
    filter: Filter;
    hits: Hit[] | null;
  }>();
  useEffect(() => {
    const clear = () => {
      receive(undefined);
      update({ query: "", section: "", year: "" });
    };
    window.addEventListener("moments-locked", clear);
    return () => window.removeEventListener("moments-locked", clear);
  }, []);
  const { query, section, year } = filter;
  const pending = !!fold(query) && (!year || Number(year) > 0);
  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await request(
          "search",
          {
            query: filter.query,
            section: filter.section || undefined,
            year: Number(filter.year) || undefined,
          },
          controller.signal,
        );
        if (res.status === 401)
          window.dispatchEvent(new Event("oscar-expired"));
        if (!res.ok) throw new Error();
        const hits: Hit[] = await res.json();
        if (!controller.signal.aborted) receive({ filter, hits });
      } catch {
        if (!controller.signal.aborted) receive({ filter, hits: null });
      }
    }, 260);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filter, pending]);
  const hits = response?.filter === filter ? response.hits : undefined;
  const timeless = section === "ideas";
  return (
    <>
      <Input
        value={query}
        change={(query) => update({ ...filter, query })}
        placeholder="ابحث في أقسامك عبر السنوات…"
      />
      <div className="find-filters">
        <select
          value={section}
          aria-label="قسم البحث"
          onChange={(e) => {
            const section = e.target.value;
            update({
              query,
              section,
              year: section === "ideas" ? "" : year,
            });
          }}
        >
          <option value="">كل الأقسام العامة</option>
          {Object.entries(sections).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        {!timeless && (
          <input
            aria-label="سنة البحث"
            placeholder="كل السنوات"
            inputMode="numeric"
            maxLength={4}
            value={year}
            onChange={(e) =>
              update({
                ...filter,
                year: fold(e.target.value).replace(/\D/g, ""),
              })
            }
          />
        )}
      </div>
      <div
        className="find-list"
        aria-live="polite"
        key={JSON.stringify([section, year])}
      >
        {!pending ? (
          "أدخل كلمة للبحث."
        ) : hits === undefined ? (
          "جارٍ البحث…"
        ) : hits === null ? (
          "تعذّر البحث. تحقّق من الاتصال وحاول مجددًا."
        ) : !hits.length ? (
          "لا توجد نتائج."
        ) : (
          <>
            {[...new Set(hits.map((hit) => hit.section))].map((group) => (
              <section key={group} className="find-group">
                <h3>{sections[group]}</h3>
                {hits
                  .filter((hit) => hit.section === group)
                  .map((hit) => (
                    <Result
                      key={hit.section + hit.id + hit.year}
                      title={hit.title}
                      excerpt={hit.excerpt}
                      label={
                        sections[hit.section] +
                        (hit.year ? " · " + hit.year : "")
                      }
                      onClick={() => {
                        close();
                        jump({
                          id: hit.id,
                          section: hit.section,
                          ...(hit.year ? { year: hit.year } : {}),
                        });
                      }}
                    />
                  ))}
              </section>
            ))}
            {hits.length === limit && (
              <small>
                أفضل {limit} نتيجة. حدّد القسم أو السنة لتضييق البحث.
              </small>
            )}
          </>
        )}
      </div>
    </>
  );
}

export function Result({
  title,
  excerpt,
  label,
  onClick,
}: {
  title: string;
  excerpt: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button className="find-result" onClick={onClick}>
      <span>
        <small>{label}</small>
        <strong dir="auto">{title || "بلا عنوان"}</strong>
        {excerpt && <bdi>{excerpt}</bdi>}
      </span>
      <ArrowUpLeft size={17} />
    </button>
  );
}
