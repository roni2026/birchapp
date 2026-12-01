import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { clearLogs, readLogs, type LogEntry } from "./log";

export type IconName =
  | "file"
  | "cart"
  | "check"
  | "box"
  | "sheet"
  | "list"
  | "search"
  | "next"
  | "back"
  | "down"
  | "close"
  | "plus"
  | "minus"
  | "more"
  | "settings"
  | "logout"
  | "eye"
  | "shield"
  | "server"
  | "user"
  | "lock"
  | "refresh"
  | "alert"
  | "print"
  | "filter"
  | "link"
  | "layers"
  | "send";

const icons: Record<IconName, string[]> = {
  file: ["M6 2h8l4 4v16H6z", "M14 2v5h5M9 12h6M9 16h4"],
  cart: ["M3 4h2l2.2 10h10.6l2-7H6", "M9 19h.01M17 19h.01"],
  check: ["M21 12a9 9 0 11-18 0 9 9 0 0118 0z", "M8 12l3 3 5-6"],
  box: ["M4 7l8-4 8 4v10l-8 4-8-4z", "M4 7l8 4 8-4M12 11v10"],
  sheet: ["M5 4h14v17H5z", "M9 4V2h6v2M9 10h6M9 14h6M9 18h4"],
  list: ["M9 6h11M9 12h11M9 18h11", "M4 6h.01M4 12h.01M4 18h.01"],
  search: ["M18 11a7 7 0 11-14 0 7 7 0 0114 0z", "M20 20l-4-4"],
  next: ["M9 18l6-6-6-6"],
  back: ["M15 18l-6-6 6-6"],
  down: ["M6 9l6 6 6-6"],
  close: ["M6 6l12 12M18 6L6 18"],
  plus: ["M12 5v14M5 12h14"],
  minus: ["M5 12h14"],
  more: ["M5 12h.01M12 12h.01M19 12h.01"],
  settings: [
    "M12 8a4 4 0 100 8 4 4 0 000-8z",
    "M4 12H2m20 0h-2M12 4V2m0 20v-2M6.3 6.3L4.9 4.9m14.2 14.2l-1.4-1.4M17.7 6.3l1.4-1.4M4.9 19.1l1.4-1.4",
  ],
  logout: ["M10 4H4v16h6M14 8l4 4-4 4M8 12h10"],
  eye: [
    "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z",
    "M14.5 12a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z",
  ],
  shield: ["M12 2L4.5 5v6c0 5 3.2 8.5 7.5 11 4.3-2.5 7.5-6 7.5-11V5z", "M9 12l2 2 4-5"],
  server: ["M3 4h18v6H3zM3 14h18v6H3z", "M7 7h.01M7 17h.01"],
  user: ["M16 8a4 4 0 11-8 0 4 4 0 018 0z", "M4 21a8 8 0 0116 0"],
  lock: ["M4 10h16v11H4z", "M8 10V7a4 4 0 018 0v3"],
  refresh: ["M20 7V3l-2 2a8 8 0 101.5 9", "M20 3h-4"],
  alert: ["M12 3l10 18H2z", "M12 10v4M12 17.5h.01"],
  print: ["M7 8V3h10v5", "M7 17H4V9h16v8h-3", "M7 14h10v7H7z"],
  filter: ["M3 5h18l-7 8v6l-4 2v-8z"],
  link: ["M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1", "M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"],
  layers: ["M12 3l9 5-9 5-9-5z", "M3 13l9 5 9-5"],
  send: ["M22 2L11 13", "M22 2l-7 20-4-9-9-4z"],
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {icons[name].map((d, i) => (
        <path d={d} key={i} />
      ))}
    </svg>
  );
}

export function Logo({ size = 52 }: { size?: number }) {
  return (
    <span className="logo" style={{ width: size, height: size }}>
      <img src="/outrigger-logo.png" alt="Outrigger" />
    </span>
  );
}

export function Spinner({ size = 18 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-hidden />;
}

// ---------------------------------------------------------------------------
// Android back button: sheets register themselves; the newest closes first.
// ---------------------------------------------------------------------------

const backStack: { close: () => void }[] = [];

export function useBackLayer(active: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!active) return;
    const entry = { close: () => closeRef.current() };
    backStack.push(entry);
    return () => {
      const index = backStack.indexOf(entry);
      if (index !== -1) backStack.splice(index, 1);
    };
  }, [active]);
}

export function closeTopLayer() {
  const top = backStack[backStack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

export function Sheet({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useBackLayer(open, onClose);
  if (!open) return null;
  return (
    <div className="sheet-layer" role="dialog" aria-modal="true" aria-label={title}>
      <button className="sheet-backdrop" aria-label="Close" onClick={onClose} />
      <section className="sheet">
        <span className="sheet-grip" aria-hidden />
        <header className="sheet-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </section>
    </div>
  );
}

export function Confirm({
  open,
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <div className="button-row">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className={`btn ${danger ? "danger" : "primary"}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      }
    >
      <p className="confirm-text">{message}</p>
    </Sheet>
  );
}

export function statusTone(status: string) {
  const value = status.toLowerCase();
  if (/denied|cancel|reject|disapprov|fail|inactive|delet/.test(value)) return "red";
  if (/pending|awaiting|partial|recalled|in process|submitted|viewed|transmitted/.test(value))
    return "amber";
  if (/approved|complete|fulfilled|received|accepted|closed|paid|generated/.test(value))
    return "green";
  if (/new|draft/.test(value)) return "blue";
  return "slate";
}

export function StatusPill({ status }: { status: string }) {
  if (!status) return null;
  return <span className={`pill ${statusTone(status)}`}>{status}</span>;
}

export function ErrorCard({
  message,
  onRetry,
  retryLabel = "Try again",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="error-card" role="alert">
      <span className="error-icon">
        <Icon name="alert" size={18} />
      </span>
      <div>
        <b>BirchStreet did not finish</b>
        <p>{message}</p>
      </div>
      {onRetry && (
        <button className="btn small" onClick={onRetry}>
          {retryLabel}
        </button>
      )}
    </div>
  );
}

export function Working({ text }: { text: string }) {
  return (
    <div className="working" role="status" aria-live="polite">
      <Spinner size={16} />
      <span>{text || "Waiting for BirchStreet…"}</span>
    </div>
  );
}

export function SkeletonCards({ count = 4 }: { count?: number }) {
  return (
    <div className="skeletons" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <div className="skeleton-card" key={index}>
          <i style={{ width: "42%" }} />
          <i style={{ width: "86%" }} />
          <i style={{ width: "64%" }} />
        </div>
      ))}
    </div>
  );
}

// Tap opens, press-and-hold shows the action menu (like a long press in Android).
export function useLongPress(onTap: () => void, onHold: () => void, delay = 480) {
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  const clear = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return {
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button > 0) return;
      held.current = false;
      start.current = { x: event.clientX, y: event.clientY };
      clear();
      timer.current = window.setTimeout(() => {
        held.current = true;
        timer.current = null;
        try {
          navigator.vibrate?.(18);
        } catch {
          // Vibration is optional.
        }
        onHold();
      }, delay);
    },
    onPointerMove: (event: ReactPointerEvent) => {
      if (!start.current) return;
      if (
        Math.abs(event.clientX - start.current.x) > 10 ||
        Math.abs(event.clientY - start.current.y) > 10
      ) {
        clear();
        start.current = null;
      }
    },
    onPointerUp: () => {
      const wasTap = !!timer.current && !held.current;
      clear();
      if (wasTap && start.current) onTap();
      start.current = null;
    },
    onPointerCancel: () => {
      clear();
      start.current = null;
    },
    onContextMenu: (event: { preventDefault: () => void }) => {
      event.preventDefault();
    },
  };
}

// Pull-to-refresh for a screen's own scroll container.
export function usePullToRefresh(onRefresh: () => void, enabled: boolean) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const startY = useRef<number | null>(null);
  const [pull, setPull] = useState(0);
  const pullRef = useRef(0);
  const setDistance = (value: number) => {
    pullRef.current = value;
    setPull(value);
  };
  const onTouchStart = useCallback(
    (event: ReactTouchEvent) => {
      if (!enabled || (scroller.current && scroller.current.scrollTop > 0)) return;
      startY.current = event.touches[0].clientY;
    },
    [enabled],
  );
  const onTouchMove = useCallback((event: ReactTouchEvent) => {
    if (startY.current === null) return;
    const distance = event.touches[0].clientY - startY.current;
    if (distance <= 0 || (scroller.current && scroller.current.scrollTop > 0)) {
      setDistance(0);
      return;
    }
    setDistance(Math.min(96, distance * 0.45));
  }, []);
  const onTouchEnd = useCallback(() => {
    if (startY.current === null) return;
    startY.current = null;
    if (pullRef.current >= 60) onRefresh();
    setDistance(0);
  }, [onRefresh]);
  return { scroller, pull, handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd } };
}

export function PullIndicator({ pull, busy }: { pull: number; busy: boolean }) {
  if (pull <= 0) return null;
  return (
    <div className="pull-indicator" style={{ height: pull }}>
      <span className={pull >= 60 ? "ready" : ""} style={{ transform: `rotate(${pull * 3}deg)` }}>
        <Icon name="refresh" size={18} />
      </span>
      <small>{busy ? "BirchStreet is busy…" : pull >= 60 ? "Release to search again" : "Pull to refresh"}</small>
    </div>
  );
}

export function ActivityLog() {
  const [logs, setLogs] = useState<LogEntry[]>(readLogs);
  useEffect(() => {
    const update = () => setLogs(readLogs());
    window.addEventListener("outrigger:logs-changed", update);
    return () => window.removeEventListener("outrigger:logs-changed", update);
  }, []);
  async function copy() {
    const text = logs
      .map(
        (log) =>
          `${log.timestamp} [${log.level.toUpperCase()}] ${log.message}${log.detail ? ` ${log.detail}` : ""}`,
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }
  return (
    <div className="activity-log">
      <div className="button-row">
        <button className="btn ghost small" onClick={copy} disabled={!logs.length}>
          Copy log
        </button>
        <button className="btn ghost small" onClick={clearLogs} disabled={!logs.length}>
          Clear
        </button>
      </div>
      {logs.length === 0 && <p className="muted">No activity recorded yet.</p>}
      <ol>
        {logs.slice(0, 150).map((log) => (
          <li className={log.level} key={log.id}>
            <time>{new Date(log.timestamp).toLocaleString()}</time>
            <b>{log.message}</b>
            {log.detail && <small>{log.detail}</small>}
          </li>
        ))}
      </ol>
    </div>
  );
}
