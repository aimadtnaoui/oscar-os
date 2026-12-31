import { useEffect, useRef, useState } from "react";
import { Trophy, X } from "lucide-react";
import { levels, type Award } from "../../../shared/annual/milestones";
import { mad, number } from "../annual/common";
import { replay } from "../history/request";
import "./celebration.css";

function sound() {
  if (localStorage.getItem("oscar-chime") !== "yes" || !window.AudioContext)
    return;
  const ctx = new AudioContext();
  const gain = ctx.createGain(),
    tone = ctx.createOscillator();
  tone.frequency.value = 880;
  gain.gain.setValueAtTime(0.05, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
  tone.connect(gain).connect(ctx.destination);
  tone.start();
  tone.stop(ctx.currentTime + 0.42);
  tone.onended = () => void ctx.close();
}
export default function Celebration({ year }: { year: number }) {
  const [awards, set] = useState<Award[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let live = true;
    const claim = () => {
      if (!document.hidden)
        void replay<Award[]>("annual/awards", {})
          .then((fresh) => {
            if (live && fresh.length) {
              set((prev) => [...prev, ...fresh]);
              sound();
            }
          })
          .catch(() => {});
    };
    const timer = setTimeout(claim, 150);
    window.addEventListener("oscar-achievements", claim);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("oscar-achievements", claim);
    };
  }, [year]);
  useEffect(() => {
    if (awards.length) dialog.current?.showModal();
  }, [awards]);
  if (!awards.length) return null;
  return (
    <dialog
      className="oscar-win"
      ref={dialog}
      onClose={() => set([])}
      aria-label="إنجاز جديد"
    >
      <button
        className="close"
        aria-label="إغلاق الاحتفال"
        onClick={() => dialog.current?.close()}
      >
        <X size={21} />
      </button>
      <div aria-hidden className="oscar-sparks">
        {Array.from({ length: 21 }, (_, i) => (
          <i
            key={i}
            style={{
              left: i * 5 + "%",
              animationDelay: ((i * 7) % 11) * 0.055 + "s",
            }}
          />
        ))}
      </div>
      <Trophy size={42} />
      <h2>أحسنت، إنجاز يستحق الفخر!</h2>
      {awards.map((e) => (
        <div key={e.key}>
          <strong>
            {e.kind === "pay"
              ? "سدّدت جميع الديون"
              : (e.kind === "net" ? "الرصيد" : "الأعضاء") +
                " · مستوى " +
                e.level.toLocaleString("de-DE")}
          </strong>
          <p>
            <bdi>{e.day}</bdi> ·{" "}
            {e.kind === "growth"
              ? number(BigInt(e.value) / 100n) + " عضو"
              : mad(e.value)}
          </p>
          {e.level > 0 &&
            e.level < 200000 &&
            !awards.some((a) => a.kind === e.kind && a.level > e.level) && (
              <small>
                فُتح تحدّي{" "}
                {levels[
                  levels.indexOf(e.level as (typeof levels)[number]) + 1
                ]!.toLocaleString("de-DE")}
              </small>
            )}
        </div>
      ))}
      <label>
        <input
          type="checkbox"
          defaultChecked={localStorage.getItem("oscar-chime") === "yes"}
          onChange={(e) => {
            localStorage.setItem(
              "oscar-chime",
              e.target.checked ? "yes" : "no",
            );
            sound();
          }}
        />{" "}
        صوت الاحتفال
      </label>
    </dialog>
  );
}
