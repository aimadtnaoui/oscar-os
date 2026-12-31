import { general } from "../history/engine";
import { replay } from "../history/request";
import type { InboxEdit } from "../../../shared/notifications";
import { Fragment, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck, Trash2, X, Settings2 } from "lucide-react";
import {
  destinations,
  labels,
  type Inbox,
} from "../../../shared/notifications";
import { localTime, notify, message } from "./api";
import "./notifications.css";

const dayLabel = new Intl.DateTimeFormat("ar-MA", {
  timeZone: "Africa/Casablanca",
  dateStyle: "long",
});
function Panel({
  close,
  update,
}: {
  close: () => void;
  update: (n: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, set] = useState<Inbox>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [reload, retry] = useState(0);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    let active = true;
    void notify<Inbox>({ action: "list" })
      .then((r) => {
        if (active) {
          set(r);
          update(r.unread);
          fail("");
        }
      })
      .catch((e) => {
        if (active) fail(message(e));
      });
    return () => {
      active = false;
    };
  }, [reload, update]);
  async function change(
    action: "readAll" | "read" | "remove" | "more",
    id: number,
  ) {
    if (!data || busy) return;
    const finish = action === "more" ? undefined : general.begin();
    wait(true);
    fail("");
    try {
      if (action === "more") {
        const r = await notify<Inbox>({ action: "list", before: id });
        set({ ...r, items: [...data.items, ...r.items] });
        update(r.unread);
      } else {
        const { edit } = await notify<{ edit?: InboxEdit }>(
          action === "readAll" ? { action, through: id } : { action, id },
        );
        if (edit)
          finish?.({
            scope: "inbox",
            before: 0,
            after: 1,
            async run(redo) {
              await replay("notifications", {
                action: "replayInbox",
                edit,
                redo,
              });
              return Number(redo);
            },
          });
        const items = data.items
          .filter((n) => action !== "remove" || n.id !== id)
          .map((n) =>
            action === "readAll" || n.id === id ? { ...n, seen: true } : n,
          );
        const unread =
          action === "readAll"
            ? 0
            : Math.max(
                0,
                data.unread -
                  Number(data.items.some((n) => n.id === id && !n.seen)),
              );
        set({ ...data, items, unread });
        update(unread);
        if (!items.length && data.more) retry((n) => n + 1);
      }
    } catch (e) {
      fail(message(e));
    } finally {
      finish?.();
      wait(false);
    }
  }
  return (
    <dialog
      className="notices"
      aria-label="مركز الإشعارات"
      ref={dialog}
      onCancel={close}
    >
      <div className="dialog-header">
        <Bell size={19} />
        <h2>مركز الإشعارات</h2>
        <button className="close" aria-label="إغلاق" onClick={close}>
          <X size={19} />
        </button>
      </div>
      <div className="notice-tools">
        <button
          disabled={busy || !data?.unread || !data.items[0]}
          onClick={() => void change("readAll", data!.items[0]!.id)}
        >
          <CheckCheck size={16} />
          تحديد الكل كمقروء
        </button>
        <a
          className="notice-link"
          href="#settings/notifications"
          onClick={close}
          aria-label="إعدادات الإشعارات"
        >
          <Settings2 size={18} />
        </a>
      </div>
      {error ? (
        <p role="alert">
          {error}
          <button onClick={() => retry((n) => n + 1)}>إعادة المحاولة</button>
        </p>
      ) : !data ? (
        <p>جارٍ التحميل…</p>
      ) : !data.items.length ? (
        <p className="notice-empty">لا توجد إشعارات بعد.</p>
      ) : null}
      {data?.items.map((n, i) => (
        <Fragment key={n.id}>
          {(!i ||
            dayLabel.format(data.items[i - 1]!.created) !==
              dayLabel.format(n.created)) && (
            <h3>{dayLabel.format(n.created)}</h3>
          )}
          <article key={n.id} className={n.seen ? "seen" : "unseen"}>
            <a
              className="notice-link"
              href={
                n.category === "goal" &&
                /^خطة [0-9]{4}-[0-9]{2} · /.test(n.detail)
                  ? "#goals/monthly/" + n.detail.slice(4, 11)
                  : (n.category === "review" || n.category === "planning") &&
                      /\d{4}-\d{2}$/.test(n.detail)
                    ? destinations[n.category] +
                      "/" +
                      n.detail.slice(-7) +
                      (n.category === "review" ? "/review" : "")
                    : destinations[n.category]
              }
              onClick={(e) => {
                if (busy || e.defaultPrevented) {
                  e.preventDefault();
                  return;
                }
                if (!n.seen) void change("read", n.id);
                close();
              }}
            >
              <b>{labels[n.category]}</b>
              <span>{n.detail}</span>
              <small>
                {localTime(n.created)} · {n.seen ? "مقروء" : "غير مقروء"}
              </small>
            </a>
            <button
              disabled={busy}
              aria-label={"حذف إشعار " + labels[n.category]}
              onClick={() => void change("remove", n.id)}
            >
              <Trash2 size={16} />
            </button>
          </article>
        </Fragment>
      ))}
      {data?.more && data.items.length > 0 && (
        <button
          disabled={busy}
          className="notice-more"
          onClick={() => void change("more", data.items.at(-1)!.id)}
        >
          عرض الأقدم
        </button>
      )}
    </dialog>
  );
}

export function Center() {
  const [unread, update] = useState(0);
  const [open, show] = useState(() => location.hash === "#notifications");
  useEffect(() => {
    if (location.hash === "#notifications")
      history.replaceState(null, "", location.pathname);
    let current = true,
      active = false;
    const refresh = async () => {
      if (active || document.hidden || !navigator.onLine) return;
      active = true;
      try {
        const r = await notify<{ unread: number }>({ action: "count" });
        if (current) update(r.unread);
      } catch {
        /* The panel reports connection errors on explicit access. */
      } finally {
        active = false;
      }
    };
    function pushed(e: MessageEvent) {
      if (e.data === "oscar-inbox-open") show(true);
      if (e.data === "oscar-inbox-refresh") void refresh();
    }
    // Refresh the badge on visible pages only. Scheduling lives entirely on the server.
    void refresh();
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    navigator.serviceWorker?.addEventListener("message", pushed);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      navigator.serviceWorker?.removeEventListener("message", pushed);
    };
  }, []);
  return (
    <>
      <button
        className="notice-bell"
        aria-label={"مركز الإشعارات، " + unread + " غير مقروء"}
        aria-haspopup="dialog"
        onClick={() => show(true)}
      >
        <Bell size={20} />
        {unread > 0 && <span>{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && <Panel close={() => show(false)} update={update} />}
    </>
  );
}
