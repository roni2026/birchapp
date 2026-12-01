// Messaging between this mobile interface and the native Android wrapper.
// The wrapper relays requests to the BirchStreet portal agent and sends back
// results, progress text and events.

export type BridgeEvent = { name: string; [key: string]: unknown };
export type PortalReady = {
  page: "login" | "main" | "other";
  url: string;
  host: string;
  user?: { name: string; account: string };
  message?: string;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (text: string) => void;
  timer: number;
};

type Listener = (detail: Record<string, unknown>) => void;

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
    __bsxUi?: { receive: (message: Record<string, unknown>) => void };
  }
}

const pending = new Map<string, Pending>();
const listeners = new Map<string, Set<Listener>>();
let sequence = 0;

export const isNative = () => typeof window !== "undefined" && !!window.ReactNativeWebView;

export function post(message: Record<string, unknown>) {
  try {
    window.ReactNativeWebView?.postMessage(JSON.stringify(message));
  } catch {
    // The interface keeps working without the native wrapper (browser preview).
  }
}

export class BridgeError extends Error {
  superseded: boolean;
  constructor(message: string, superseded = false) {
    super(message);
    this.superseded = superseded;
  }
}

export function request<T = unknown>(
  op: string,
  args: Record<string, unknown> = {},
  options: { supersede?: string; timeoutMs?: number; onProgress?: (text: string) => void } = {},
): Promise<T> {
  if (!isNative()) {
    return Promise.reject(new BridgeError("Open this inside the Outrigger Birchstreet Android app."));
  }
  sequence += 1;
  const id = `u${Date.now().toString(36)}${sequence}`;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new BridgeError("BirchStreet is taking too long to answer. Pull down to try again."));
    }, options.timeoutMs ?? 180000);
    pending.set(id, {
      resolve: resolve as (value: unknown) => void,
      reject,
      onProgress: options.onProgress,
      timer,
    });
    post({ type: "request", id, op, args, supersede: options.supersede });
  });
}

export function on(name: string, listener: Listener) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name)!.add(listener);
  return () => {
    listeners.get(name)?.delete(listener);
  };
}

function emit(name: string, detail: Record<string, unknown>) {
  listeners.get(name)?.forEach((listener) => {
    try {
      listener(detail);
    } catch (error) {
      console.error(error);
    }
  });
  listeners.get("*")?.forEach((listener) => listener({ ...detail, name }));
}

function receive(message: Record<string, unknown>) {
  const type = String(message.type || "");
  const id = String(message.id || "");
  if (type === "progress") {
    pending.get(id)?.onProgress?.(String(message.text || ""));
    emit("activity", {});
    return;
  }
  if (type === "result") {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    window.clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.data);
    else entry.reject(new BridgeError(String(message.error || "BirchStreet action failed"), !!message.superseded));
    emit("activity", {});
    return;
  }
  if (type === "event") {
    emit(String(message.name || "event"), message);
    emit("activity", {});
    return;
  }
  if (type === "ready") {
    emit("ready", message);
    return;
  }
  if (type === "log") {
    emit("log", message);
    return;
  }
  if (type === "native") {
    emit(`native:${String(message.name || "")}`, message);
  }
}

declare global {
  interface Window {
    __bsxUiQueue?: Record<string, unknown>[];
  }
}

if (typeof window !== "undefined") {
  window.__bsxUi = { receive };
  // Messages that arrived before this script started.
  const early = window.__bsxUiQueue || [];
  window.__bsxUiQueue = [];
  early.forEach(receive);
}
