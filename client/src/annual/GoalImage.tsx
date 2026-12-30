import { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";

// Private images share the four database connections with page requests.
// Keep two connections available and don't let off-screen galleries block the queue.
const waiting = new Set<() => void>();
let running = 0;
function pump() {
  while (running < 2 && waiting.size) {
    const next = waiting.values().next().value!;
    waiting.delete(next);
    running++;
    next();
  }
}

type Props = {
  src: string;
  alt?: string | undefined;
  className?: string;
  loading?: "lazy";
};
export function GoalImage(props: Props) {
  return <Photo key={props.src} {...props} />;
}
function Photo({ src, alt = "", className, loading }: Props) {
  const [failed, fail] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = ref.current!;
    let disposed = false,
      active = false,
      retry: number | undefined;
    function release() {
      if (!active) return;
      active = false;
      running--;
      pump();
    }
    function start() {
      active = true;
      img.onload = release;
      img.onerror = () => {
        if (retry === undefined) {
          retry = window.setTimeout(() => {
            img.src = src;
          }, 400);
          return;
        }
        fail(true);
        release();
      };
      img.src = src;
    }
    function queue() {
      if (disposed) return;
      observer?.disconnect();
      waiting.add(start);
      pump();
    }
    const observer =
      loading === "lazy" && "IntersectionObserver" in window
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) queue();
            },
            { rootMargin: "250px" },
          )
        : null;
    if (observer) observer.observe(img);
    else queue();
    return () => {
      disposed = true;
      observer?.disconnect();
      waiting.delete(start);
      window.clearTimeout(retry);
      img.onload = img.onerror = null;
      img.removeAttribute("src");
      release();
    };
  }, [src, loading]);
  return failed ? (
    <ImageOff
      className={className}
      role="img"
      aria-label={"تعذر تحميل الصورة " + alt}
    />
  ) : (
    <img ref={ref} className={className} alt="" aria-label={alt || undefined} />
  );
}
