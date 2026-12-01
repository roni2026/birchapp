export type LogLevel = "info" | "warn" | "error";
export type LogEntry = {
  id: string;
  timestamp: string;
  level: LogLevel;
  message: string;
  detail?: string;
};

export const LOG_KEY = "outrigger-activity-log-v1";

export function readLogs(): LogEntry[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeLog(
  level: LogLevel,
  message: string,
  detail?: Record<string, unknown> | string,
  timestamp = new Date().toISOString(),
) {
  try {
    const detailText =
      typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : undefined;
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp,
      level,
      message,
      detail: detailText,
    };
    localStorage.setItem(LOG_KEY, JSON.stringify([entry, ...readLogs()].slice(0, 500)));
    window.dispatchEvent(new CustomEvent("outrigger:logs-changed"));
  } catch {
    // Storage can be full or unavailable; logging must never break the app.
  }
}

export function clearLogs() {
  localStorage.removeItem(LOG_KEY);
  window.dispatchEvent(new CustomEvent("outrigger:logs-changed"));
}
