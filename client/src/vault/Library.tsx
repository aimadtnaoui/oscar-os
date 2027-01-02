import { memory } from "./lease";
import { PrivateImage, mediaBlob } from "./PrivateMedia";
import { MonthlyAlbum } from "./MonthlyAlbum";
import { useAlbums } from "./albumStore";
import { useTarget } from "../search/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  Ellipsis,
  Bold,
  Heading,
  Italic,
  Printer,
  Plus,
  ImagePlus,
} from "lucide-react";
import { libraryYears } from "./years";
import { localDay, untilTomorrow } from "../../../shared/discipline";
import {
  recordKey,
  recordBytes,
  storyLimit,
  type Of,
} from "../../../shared/vault";
import { Collage } from "./Collage";
import { renderArt } from "./art";
import { Files, Picker, imageTypes, picture } from "./media";
import { type Shelf } from "./shelf";

const months = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat("ar-MA", { month: "long" }).format(
    new Date(2024, i, 15),
  ),
);
function Prose({ text }: { text: string }) {
  return (
    <div className="v-prose">
      {text.split("\n").map((line, i) => {
        const Tag = line.startsWith("# ") ? "h3" : "p";
        return (
          <Tag key={i} dir="auto">
            {line
              .replace(/^# /, "")
              .split(/(\*\*[^*]+\*\*|\*[^*]+\*)/)
              .map((bit, n) =>
                n % 2 ? (
                  bit.startsWith("**") ? (
                    <strong key={n}>{bit.slice(2, -2)}</strong>
                  ) : (
                    <em key={n}>{bit.slice(1, -1)}</em>
                  )
                ) : (
                  bit
                ),
              )}
          </Tag>
        );
      })}
    </div>
  );
}
function Writer({ s, doc }: { s: Shelf; doc: Of<"story"> }) {
  const [pdf, expand] = useState(false);
  const [read, toggle] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const bytes = recordBytes(doc);
  const update = (story: string) => s.change({ ...doc, story });
  function mark(prefix: string) {
    const el = input.current!;
    const a = el.selectionStart,
      b = el.selectionEnd;
    const start = prefix === "# " ? doc.story.lastIndexOf("\n", a - 1) + 1 : a;
    el.setRangeText(
      prefix + doc.story.slice(start, b) + (prefix === "# " ? "" : prefix),
      start,
      b,
    );
    update(el.value);
    el.focus();
    el.setSelectionRange(a + prefix.length, b + prefix.length);
  }
  return (
    <>
      <div className="v-line">
        <h2>
          {months[doc.month - 1]} <small>{doc.year}</small>
        </h2>
        {!read && (
          <>
            <button aria-label="عنوان" onClick={() => mark("# ")}>
              <Heading />
            </button>
            <button aria-label="عريض" onClick={() => mark("**")}>
              <Bold />
            </button>
            <button aria-label="مائل" onClick={() => mark("*")}>
              <Italic />
            </button>
          </>
        )}
        <button onClick={() => toggle(!read)}>
          {read ? "تحرير" : "قراءة"}
        </button>
      </div>
      {read ? (
        <Prose text={doc.story} />
      ) : (
        <textarea
          dir="auto"
          className="v-paper"
          spellCheck={false}
          aria-label="قصة الشهر"
          value={doc.story}
          aria-invalid={bytes > storyLimit}
          placeholder="اكتب قصة هذا الشهر…"
          onChange={(e) => update(e.target.value)}
        />
      )}
      {bytes > storyLimit ? (
        <p role="alert">
          لم تُحفظ قصة الشهر. حجم النص والكولاج معًا{" "}
          {bytes.toLocaleString("en-US")} بايت، والحد{" "}
          {storyLimit.toLocaleString("en-US")} بايت. النص باقٍ هنا. اختصره أو قلّل
          عناصر اللوحة قبل المغادرة.
        </p>
      ) : (
        bytes > storyLimit * 0.8 && (
          <small>
            المتبقي للقصة والكولاج{" "}
            {(storyLimit - bytes).toLocaleString("en-US")} بايت
          </small>
        )
      )}
      <MonthlyAlbum s={s} story={doc} />
      <details
        className="ma-pdf"
        onToggle={(e) => expand(e.currentTarget.open)}
      >
        <summary>كولاج PDF</summary>
        {pdf && <Collage s={s} doc={doc} />}
      </details>
    </>
  );
}
type Sheet = { heading: string; text?: string; image?: string | undefined };
function Book({ s, volume }: { s: Shelf; volume: Of<"volume"> }) {
  const [sheets, set] = useState<Sheet[]>([]);
  const { year, library, cover } = volume;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function print() {
    const grant = memory();
    const active = () => mounted.current && grant === memory();
    const pages: Sheet[] = [
      {
        heading:
          (library === "moments" ? "ذكرياتي" : "لوحة رؤيتي") + " · " + year,
        image: cover && URL.createObjectURL(await mediaBlob(cover.id)),
      },
    ];
    try {
      const docs =
        library === "moments"
          ? s.list("story").sort((a, b) => a.month - b.month)
          : ordered(s);
      for (const d of docs) {
        if (!active()) return;
        if (
          d.year !== year ||
          (!d.layers.length && d.kind === "story" && !d.story)
        )
          continue;
        pages.push({
          heading: d.kind === "story" ? months[d.month - 1]! : d.title,
          text: d.kind === "story" ? d.story : "",
          image: d.layers.length
            ? URL.createObjectURL(await renderArt(d))
            : undefined,
        });
      }
      if (!active()) return;
      flushSync(() => set(pages));
      for (const img of document.querySelectorAll<HTMLImageElement>(
        ".v-print img",
      ))
        await img.decode();
      await document.fonts.ready;
      if (active()) window.print();
    } finally {
      set([]);
      for (const p of pages)
        if (p.image?.startsWith("blob:")) URL.revokeObjectURL(p.image);
    }
  }
  return (
    <>
      <button
        disabled={!!s.activity}
        title="اختر حفظ بتنسيق PDF من نافذة الطباعة"
        onClick={() =>
          void s.task(
            "تجهيز الكتاب… اختر حفظ بتنسيق PDF في نافذة الطباعة",
            print,
          )
        }
      >
        <Printer />
        تصدير PDF
      </button>
      {!!sheets.length &&
        createPortal(
          <div className="v-print" dir="rtl">
            {sheets.map((p, i) => (
              <article key={i}>
                <h1 dir="auto">{p.heading}</h1>
                {p.image && <img src={p.image} alt="" />}
                {p.text && <Prose text={p.text} />}
              </article>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
function ordered(s: Shelf) {
  return s
    .list("page")
    .sort((a, b) =>
      s.rows
        .get(recordKey(a))!
        .created.localeCompare(s.rows.get(recordKey(b))!.created),
    );
}
function Boards({ s, year }: { s: Shelf; year: number }) {
  const [id, choose] = useState("");
  const pages = ordered(s).filter((p) => p.year === year);
  const page = pages.find((p) => p.id === id) ?? pages[0];
  return (
    <>
      <div className="v-tools">
        {pages.map((p, i) => (
          <button
            key={p.id}
            aria-pressed={page === p}
            onClick={() => choose(p.id)}
          >
            {p.title || "صفحة " + (i + 1)}
          </button>
        ))}
        <button
          className="v-gold"
          onClick={() => {
            const id = crypto.randomUUID();
            s.change({
              kind: "page",
              year,
              id,
              title: "صفحة " + (pages.length + 1),
              photos: [],
              layers: [],
            });
            choose(id);
          }}
        >
          <Plus />
          صفحة جديدة
        </button>
      </div>
      {page ? (
        <>
          <input
            aria-label="اسم اللوحة"
            dir="auto"
            className="v-title"
            maxLength={255}
            value={page.title}
            onChange={(e) => s.change({ ...page, title: e.target.value })}
          />
          <Collage key={page.id} s={s} doc={page} />
        </>
      ) : (
        <p className="v-blank">أنشئ أول صفحة لرؤيتك في {year}</p>
      )}
    </>
  );
}
function YearForm({
  year,
  years,
  moments,
  open,
}: {
  year: number;
  years: number[];
  moments: boolean;
  open: (next: number) => void;
}) {
  const [value, change] = useState(String(year));
  const next = Number(value);
  return (
    <form
      className="v-line"
      onSubmit={(e) => {
        e.preventDefault();
        open(next);
      }}
    >
      <input
        type="number"
        aria-label="السنة"
        name="year"
        required
        min={moments ? 2024 : 1}
        max={9999}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <button>{years.includes(next) ? "فتح السنة" : "إضافة السنة"}</button>
    </form>
  );
}
export function Library({
  s,
  library,
}: {
  s: Shelf;
  library: "moments" | "vision";
}) {
  const [today, setToday] = useState(() => localDay(new Date()));
  useEffect(() => {
    let timer: number;
    function sync() {
      window.clearTimeout(timer);
      const now = new Date();
      setToday(localDay(now));
      timer = window.setTimeout(sync, untilTomorrow(now) + 50);
    }
    sync();
    window.addEventListener("focus", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", sync);
    };
  }, []);
  const current = +today.slice(0, 4),
    now = +today.slice(5, 7);
  const moments = library === "moments";
  const albumKeys = useAlbums(moments);
  const hit = useTarget();
  const initial = hit?.section === library ? hit : undefined;
  const [year, setYear] = useState(initial?.year ?? current),
    [month, setMonth] = useState(
      () =>
        Number(initial?.id.match(/^album-\d+-(\d+)/)?.[1]) ||
        (s.list("story").find((d) => recordKey(d) === initial?.id)?.month ??
          now),
    ),
    [query, search] = useState("");
  const books = useRef<HTMLDivElement>(null),
    index = useRef<HTMLDivElement>(null);
  useEffect(() => {
    for (const row of [books.current, index.current]) {
      if (!row || row.scrollWidth <= row.clientWidth) continue;
      const active = row.querySelector("[aria-pressed=true]");
      if (!active) continue;
      const inner = active.getBoundingClientRect(),
        outer = row.getBoundingClientRect();
      if (inner.right > outer.right)
        row.scrollLeft += inner.right - outer.right;
      if (inner.left < outer.left) row.scrollLeft += inner.left - outer.left;
    }
  }, [year, month, today]);
  const volumes = s.list("volume").filter((v) => v.library === library);
  const volume = s.latest<Of<"volume">>({
    kind: "volume",
    library,
    year,
    pdfs: [],
  });
  const stories = s.list("story");
  const years = libraryYears(today, [
    year,
    ...(moments ? albumKeys.map((k) => Number(k.split("-")[1])) : []),
    ...volumes.map((v) => v.year),
    ...(moments ? stories : s.list("page")).map((d) => d.year),
  ]);
  const story = s.latest<Of<"story">>({
    kind: "story",
    month,
    year,
    story: "",
    layers: [],
    photos: [],
  });
  const hits = query.trim()
    ? stories.filter((d) =>
        d.story.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : [];
  const reminder =
    moments &&
    +today.slice(8) === new Date(current, now, 0).getDate() &&
    !stories.some(
      (d) => d.month === now && d.year === current && d.story.trim(),
    );
  return (
    <>
      <div className="v-line v-library-tools">
        <YearForm
          key={year}
          year={year}
          years={years}
          moments={moments}
          open={(next) => {
            if (!years.includes(next))
              s.change({ kind: "volume", library, year: next, pdfs: [] });
            setYear(next);
          }}
        />
        {moments && (
          <input
            type="search"
            placeholder="ابحث في كل الذكريات"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        )}
        <details
          className="v-book-options"
          key={year + "-options"}
          onKeyDown={(e) => {
            if (e.key === "Escape") e.currentTarget.open = false;
          }}
        >
          <summary aria-label="خيارات الكتاب">
            <Ellipsis />
          </summary>
          <div>
            <Book s={s} volume={volume} />
            <Picker
              s={s}
              accept={imageTypes}
              take={async (f) => {
                const cover = await picture(f);
                s.change({ ...s.latest(volume), cover });
              }}
            >
              <ImagePlus />
              {volume.cover ? "تغيير الغلاف" : "غلاف السنة"}
            </Picker>
          </div>
        </details>
      </div>
      {query.trim() && (
        <div className="v-tools">
          {hits.length
            ? hits.map((d) => (
                <button
                  key={recordKey(d)}
                  onClick={() => {
                    setYear(d.year);
                    setMonth(d.month);
                    search("");
                  }}
                >
                  {months[d.month - 1]} {d.year} · {d.story.slice(0, 36)}
                </button>
              ))
            : "لا توجد نتائج"}
        </div>
      )}
      <div className="v-books" ref={books}>
        {years.map((y) => {
          const cover = volumes.find((v) => v.year === y)?.cover;
          return (
            <button
              key={y}
              aria-pressed={year === y}
              onClick={() => setYear(y)}
            >
              {cover && (
                <PrivateImage loading="lazy" alt="" file={cover.thumb} />
              )}
              <span>{y}</span>
            </button>
          );
        })}
      </div>
      {reminder && (
        <button
          className="v-gold"
          onClick={() => {
            setYear(current);
            setMonth(now);
          }}
        >
          اليوم آخر أيام {months[now - 1]} · دوّن ذكرى الشهر
        </button>
      )}
      <div className="v-spread">
        <div className="v-index">
          {moments && (
            <div className="v-months" ref={index}>
              {months.map((m, i) => (
                <button
                  key={m}
                  aria-pressed={i + 1 === month}
                  onClick={() => setMonth(i + 1)}
                >
                  <small>{String(i + 1).padStart(2, "0")}</small>
                  {m}
                  {(albumKeys.includes("album-" + year + "-" + (i + 1)) ||
                    stories.some(
                      (d) =>
                        d.year === year &&
                        d.month === i + 1 &&
                        (d.story || d.photos.length),
                    )) && <i />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div>
          {moments ? (
            <Writer key={recordKey(story)} s={s} doc={story} />
          ) : (
            <Boards key={year} s={s} year={year} />
          )}
          <h3>كتب {year}</h3>
          <Files
            s={s}
            key={year}
            pdf
            files={volume.pdfs}
            currentCount={() => s.latest(volume).pdfs.length}
            update={(fn) => {
              const v = s.latest(volume);
              s.change({ ...v, pdfs: fn(v.pdfs) });
            }}
          />
        </div>
      </div>
    </>
  );
}
