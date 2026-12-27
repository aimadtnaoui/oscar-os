import { useEffect, useState } from "react";
import { CalendarDays, MoonStar, Sun } from "lucide-react";
import { SystemStatus } from "./SystemStatus";
import { localTime } from "./time";
import { Dial } from "./Dial";
import { Landscape } from "./Landscape";

declare const __APP_VERSION__: string;

function Today() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const { time, date, morning, daytime } = localTime(now);
  const Icon = daytime ? Sun : MoonStar;

  return (
    <main>
      <section className="greeting">
        <div className="eyebrow">مساحتك الشخصية</div>
        <h1>
          {morning ? "صباح الخير" : "مساء الخير"}{" "}
          <Icon strokeWidth={1.25} aria-hidden />
        </h1>
        <p className="date">
          <CalendarDays size={22} strokeWidth={1.5} aria-hidden />
          {date}
        </p>
      </section>
      <Dial time={time} seconds={now.getUTCSeconds()} />
    </main>
  );
}

export function App() {
  return (
    <div className="shell">
      <Landscape />
      <header>
        <div className="brand" dir="ltr">
          <span>
            OSCAR <b>OS</b>
          </span>
          <img src="/mark.svg" alt="" width="46" height="46" />
        </div>
        <SystemStatus />
      </header>
      <Today />
      <footer dir="ltr">
        OSCAR OS <span /> V{__APP_VERSION__}
      </footer>
    </div>
  );
}
