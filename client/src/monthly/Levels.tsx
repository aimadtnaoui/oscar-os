import { LockKeyhole, Trophy, Target } from "lucide-react";
import { levels, type Award } from "../../../shared/annual/milestones";
import { mad, number } from "../annual/common";
export function Levels({
  awards,
  current,
  kind,
}: {
  awards: Award[];
  current: string | null;
  kind: "net" | "growth";
}) {
  const active = levels.find(
    (level) => !awards.some((e) => e.kind === kind && e.level === level),
  );
  return (
    <section className="mp-levels">
      <h3>المستويات السنوية</h3>
      {current !== null && (
        <p>
          {kind === "net" ? "الرصيد النقدي" : "آخر قراءة"} ·{" "}
          <bdi>
            {kind === "net"
              ? mad(current)
              : number(BigInt(current) / 100n) + " عضو"}
          </bdi>
        </p>
      )}
      {levels.map((level) => {
        const event = awards.find((e) => e.kind === kind && e.level === level);
        const Icon = event ? Trophy : level === active ? Target : LockKeyhole;
        return (
          <div
            className="a-line"
            key={level}
            data-unlocked={!!event || level === active}
          >
            <span>
              <Icon size={17} />{" "}
              {kind === "net"
                ? mad(BigInt(level) * 100n)
                : number(level) + " عضو"}
            </span>
            <small>
              {event ? (
                <bdi>{event.day}</bdi>
              ) : level === active ? (
                "المستوى الحالي"
              ) : (
                "مقفل"
              )}
            </small>
          </div>
        );
      })}
    </section>
  );
}
