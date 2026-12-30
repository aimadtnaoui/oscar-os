import { GoalImage } from "./GoalImage";
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { photoUrl } from "./common";
import type { Goal } from "../../../shared/annual/model";
export function Art({ goal: g }: { goal: Goal }) {
  if (g.photo || g.art === "car")
    return (
      <GoalImage
        className="a-art"
        src={g.photo ? photoUrl(g.photo) : "/motor.webp"}
        alt={g.name}
      />
    );
  if (g.art === "phone")
    return (
      <svg className="a-phone" viewBox="0 0 54 74" aria-label="هاتف" role="img">
        <g transform="rotate(-12 27 37)">
          <rect
            x="8"
            y="4"
            width="37"
            height="66"
            rx="7"
            stroke="#e0ceac"
            fill="#756b59"
          />
          <rect x="10" y="5" width="34" height="64" rx="6" fill="#3b3934" />
          <rect x="12" y="8" width="21" height="22" fill="#625d55" rx="5" />
          {[
            [18, 14],
            [18, 24],
            [27, 19],
          ].map(([x, y]) => (
            <circle
              key={y}
              cx={x}
              cy={y}
              r="4"
              stroke="#ad9e82"
              fill="#101316"
            />
          ))}
        </g>
      </svg>
    );
  return null;
}
export function Drawer({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="annual a-drawer"
      aria-labelledby="drawer-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="a-top">
        <h2 id="drawer-title">{title}</h2>
        <button aria-label="إغلاق" onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
