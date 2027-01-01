import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";
import { api } from "./shelf";
import { memory } from "./lease";

// Native image URLs cannot carry the tab's proof. Never put it in a URL.
export async function mediaBlob(id: string, signal?: AbortSignal) {
  return (
    await api("/files/" + encodeURIComponent(id), signal ? { signal } : {})
  ).blob();
}
export function PrivateImage({
  file,
  ...props
}: Omit<ComponentPropsWithoutRef<"img">, "src"> & { file: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const lazy = props.loading === "lazy";
  useEffect(() => {
    const img = ref.current!,
      controller = new AbortController();
    let url = "",
      started = false;
    async function load() {
      if (started) return;
      started = true;
      try {
        const blob = await mediaBlob(file, controller.signal);
        if (!controller.signal.aborted)
          img.src = url = URL.createObjectURL(blob);
      } catch {
        if (!controller.signal.aborted) img.dispatchEvent(new Event("error"));
      }
    }
    let observer: IntersectionObserver | undefined;
    if (lazy && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect();
            void load();
          }
        },
        { rootMargin: "400px" },
      );
      observer.observe(img);
    } else void load();
    return () => {
      controller.abort();
      observer?.disconnect();
      img.removeAttribute("src");
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, lazy]);
  return <img ref={ref} {...props} />;
}
export function PrivateDownload({
  file,
  name,
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  file: string;
  name: string;
}) {
  const error = useRef<HTMLSpanElement>(null);
  return (
    <>
      <a
        {...props}
        href="#"
        download={name}
        onClick={async (e) => {
          e.preventDefault();
          const account = memory();
          try {
            const blob = await mediaBlob(file);
            if (!error.current || memory() !== account) return;
            error.current.textContent = "";
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = name;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          } catch {
            if (error.current) error.current.textContent = "تعذّر تنزيل الملف.";
          }
        }}
      >
        {children}
      </a>
      <span role="status" ref={error} />
    </>
  );
}
