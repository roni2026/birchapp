import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { isNative, on, post, request, type PortalReady } from "./bridge";
import { writeLog } from "./log";
import GridScreen, { type GridConfig } from "./screens/GridScreen";
import ListScreen, { type ListConfig } from "./screens/ListScreen";
import type { PortalUser } from "./types";
import { ActivityLog, Icon, Logo, Sheet, Spinner, closeTopLayer, useBackLayer, type IconName } from "./ui";

export const DEFAULT_LOGIN_URL =
  "https://app03.birchstreetsystems.com/j4/login.jsp?subscriberID=458&businessModelID=undefined";
const LOGIN_URL_KEY = "outrigger-login-url-v1";
const CREDENTIALS_KEY = "outrigger-credentials-v2";
const USER_KEY = "outrigger-portal-user-v1";
const THEME_KEY = "outrigger-theme";
const IDLE_MINUTES = 15;

type TabKey = "req" | "po" | "approvals" | "orderSheet" | "inventory" | "itemList";

const LISTS: Record<"req" | "po" | "approvals" | "itemList", ListConfig> = {
  req: {
    key: "req",
    title: "Requisitions",
    noun: "REQ",
    defaultView: "All My REQ's",
    allView: "All REQ's",
    numberField: "REQ_NUMBER",
    numberHint: "REQ number",
    primary: ["Print w/Details", "Submit", "Header Update", "Fulfill REQ", "Approval Detail"],
    openHint: "Print w/Details",
    statusColumns: ["STATUS"],
  },
  po: {
    key: "po",
    title: "Purchase orders",
    noun: "PO",
    defaultView: "All My PO's",
    allView: "All PO's",
    numberField: "PO_NUMBER",
    numberHint: "PO number",
    primary: ["Print w/Details", "Submit", "Receive", "Header Update", "Approval Details"],
    openHint: "Print w/Details",
    statusColumns: ["STATUS"],
  },
  approvals: {
    key: "approvals",
    title: "Approvals",
    noun: "Approvals",
    numberField: "DOCUMENT_NUMBER",
    numberHint: "Document number",
    primary: ["Print w/Details", "Approve", "Disapprove", "Approval Detail"],
    openHint: "Print w/Details",
    statusColumns: ["APPROVER_RESPONSE", "STATUS"],
  },
  itemList: {
    key: "itemList",
    title: "Item list",
    noun: "Local items",
    primary: ["Item Request", "Add to OS", "Remove from OS"],
    openHint: "Edit",
    titleColumn: "SUPER_SKU_DESCRIPTION",
    statusColumns: [],
  },
};

const GRIDS: Record<"inventory" | "orderSheet", GridConfig> = {
  inventory: {
    key: "inventory",
    title: "Inventory",
    noun: "Inventory master",
    pickLabel: "Select Location",
  },
  orderSheet: {
    key: "orderSheet",
    title: "Order sheet",
    noun: "Order sheet",
    pickLabel: "Select Entry",
    quantityColumn: "Quantity",
    primaryButton: { id: "btnCreateREQ", label: "Create REQ" },
  },
};

const NAV: [TabKey, string, IconName][] = [
  ["req", "REQ", "file"],
  ["po", "PO", "cart"],
  ["approvals", "Approvals", "check"],
  ["orderSheet", "Order Sheet", "sheet"],
  ["inventory", "Inventory", "box"],
  ["itemList", "Item List", "list"],
];

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) || "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function normalizeLoginUrl(value: string) {
  const text = value.trim();
  if (!text) return DEFAULT_LOGIN_URL;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return url.toString();
  } catch {
    return "";
  }
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function waitForPortal(match: (ready: PortalReady) => boolean, timeoutMs: number) {
  return new Promise<PortalReady>((resolve, reject) => {
    const stop = on("ready", (detail) => {
      const ready = detail as unknown as PortalReady;
      if (!match(ready)) return;
      stop();
      window.clearTimeout(timer);
      resolve(ready);
    });
    const timer = window.setTimeout(() => {
      stop();
      reject(new Error("BirchStreet did not load. Check the connection and the BirchStreet link."));
    }, timeoutMs);
  });
}

export default function App() {
  const [phase, setPhase] = useState<"login" | "inside">("login");
  const [session, setSession] = useState(0);
  const [user, setUser] = useState<PortalUser>(() => readJson(USER_KEY, { name: "BirchStreet user", account: "" }));
  const [loginUrl, setLoginUrl] = useState(() => localStorage.getItem(LOGIN_URL_KEY) || DEFAULT_LOGIN_URL);
  const [portal, setPortal] = useState<PortalReady | null>(null);
  const [notice, setNotice] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">(() => (localStorage.getItem(THEME_KEY) as "light" | "dark") || "light");
  const [toastText, setToastText] = useState("");
  const signingIn = useRef(false);
  const signingOut = useRef(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const portalRef = useRef<PortalReady | null>(null);
  const loadedUrl = useRef("");
  const portalFailed = useRef(false);

  const openPortal = useCallback((url: string) => {
    loadedUrl.current = url;
    post({ type: "navigate", url });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  // Load the BirchStreet login page in the background as soon as the app opens.
  useEffect(() => {
    writeLog("info", "Mobile interface started");
    loadedUrl.current = loginUrl;
    post({ type: "config", loginUrl });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enter = useCallback((next: PortalUser) => {
    setUser(next);
    localStorage.setItem(USER_KEY, JSON.stringify(next));
    setNotice("");
    setSession((value) => value + 1);
    setPhase("inside");
  }, []);

  useEffect(() => {
    const stops = [
      on("ready", (detail) => {
        const ready = detail as unknown as PortalReady;
        portalRef.current = ready;
        setPortal(ready);
        if (ready.page === "main" && ready.user && phaseRef.current === "login" && !signingIn.current && !signingOut.current) {
          // The BirchStreet session is still open (for example after the app was in the background).
          writeLog("info", `BirchStreet session still active for ${ready.user.name}`);
          enter(ready.user);
        }
        if (ready.page === "login" && phaseRef.current === "inside" && !signingIn.current && !signingOut.current) {
          writeLog("warn", "BirchStreet session ended");
          setNotice(ready.message || "Your BirchStreet session ended. Please sign in again.");
          setPhase("login");
        }
      }),
      on("login-page", (detail) => {
        if (phaseRef.current !== "inside" || signingIn.current || signingOut.current) return;
        writeLog("warn", "BirchStreet returned to the login page");
        setNotice(String(detail.message || "") || "Your BirchStreet session ended. Please sign in again.");
        setPhase("login");
      }),
      on("auth", (detail) => {
        const next = detail.user as PortalUser | undefined;
        if (next && phaseRef.current === "inside") {
          setUser(next);
          localStorage.setItem(USER_KEY, JSON.stringify(next));
        }
      }),
      on("print-request", () => showToast("Printing is not available on the phone. The document stays open to read.")),
      on("log", (detail) => {
        const level = detail.level === "error" ? "error" : detail.level === "warn" ? "warn" : "info";
        writeLog(level, String(detail.message || "BirchStreet"), detail.detail as string | undefined);
      }),
      on("native:error", (detail) => {
        portalFailed.current = true;
        writeLog("error", String(detail.message || "BirchStreet page error"), detail as Record<string, unknown>);
      }),
      on("native:load-start", () => {
        // The BirchStreet page is navigating; wait for the next announcement.
        portalRef.current = null;
        setPortal(null);
      }),
      on("native:back", () => {
        if (closeTopLayer()) return;
        window.dispatchEvent(new CustomEvent("outrigger:back"));
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [enter]);

  useEffect(() => {
    const show = (event: Event) => showToast(String((event as CustomEvent<{ text: string }>).detail?.text || ""));
    window.addEventListener("outrigger:toast", show);
    return () => window.removeEventListener("outrigger:toast", show);
  }, []);

  const toastTimer = useRef(0);
  function showToast(text: string) {
    if (!text) return;
    setToastText(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastText(""), 3600);
  }

  async function signIn(loginID: string, password: string, url: string) {
    signingIn.current = true;
    try {
      const current = portalRef.current;
      const sameUrl = loadedUrl.current === url;
      if (current?.page === "main" && current.user && sameUrl) return current.user;
      if (!current || current.page !== "login" || !sameUrl) {
        // Wait for the login page; only (re)open it when it is not already on its way.
        const loaded = waitForPortal((ready) => ready.page === "login" || ready.page === "main", 60000);
        if (!sameUrl || portalFailed.current || (current && current.page !== "login")) {
          portalFailed.current = false;
          openPortal(url);
        }
        const ready = await loaded.catch((error) => {
          portalFailed.current = true;
          throw error;
        });
        if (ready.page === "main" && ready.user) return ready.user;
      }
      writeLog("info", "Login requested", { loginID, host: hostOf(url) });
      let submittedAt = Number.MAX_SAFE_INTEGER;
      const outcome = waitForPortal(
        // A login page that shows up right after pressing Login is the same page
        // announcing itself again, not BirchStreet's answer.
        (ready) => ready.page === "main" || (ready.page === "login" && Date.now() - submittedAt > 1200),
        75000,
      );
      await request("login", { loginID, password }, { timeoutMs: 30000 });
      submittedAt = Date.now();
      const ready = await outcome;
      if (ready.page !== "main") {
        throw new Error(ready.message || "BirchStreet did not accept the Login ID or password.");
      }
      writeLog("info", `Login confirmed on ${ready.host}`, { user: ready.user?.name });
      return ready.user || { name: loginID, account: "" };
    } finally {
      signingIn.current = false;
    }
  }

  const signOut = useCallback(
    async (reason?: string) => {
      signingOut.current = true;
      writeLog("info", reason || "Signed out");
      try {
        await request("logout", {}, { timeoutMs: 8000 }).catch(() => undefined);
        const loaded = waitForPortal((ready) => ready.page === "login", 30000).catch(() => undefined);
        openPortal(loginUrl);
        await loaded;
      } finally {
        signingOut.current = false;
        setNotice(reason && reason !== "Signed out" ? reason : "");
        setPhase("login");
      }
    },
    [loginUrl, openPortal],
  );

  const saveLoginUrl = useCallback((value: string) => {
    setLoginUrl(value);
    if (value === DEFAULT_LOGIN_URL) localStorage.removeItem(LOGIN_URL_KEY);
    else localStorage.setItem(LOGIN_URL_KEY, value);
  }, []);

  return (
    <>
      {phase === "login" ? (
        <Login
          loginUrl={loginUrl}
          setLoginUrl={saveLoginUrl}
          notice={notice}
          portal={portal}
          signIn={signIn}
          onEnter={enter}
        />
      ) : (
        <Shell
          key={session}
          user={user}
          portal={portal}
          loginUrl={loginUrl}
          setLoginUrl={saveLoginUrl}
          theme={theme}
          setTheme={setTheme}
          signOut={signOut}
        />
      )}
      {toastText && (
        <div className="toast" role="status">
          {toastText}
        </div>
      )}
    </>
  );
}

function Login({
  loginUrl,
  setLoginUrl,
  notice,
  portal,
  signIn,
  onEnter,
}: {
  loginUrl: string;
  setLoginUrl: (value: string) => void;
  notice: string;
  portal: PortalReady | null;
  signIn: (loginID: string, password: string, url: string) => Promise<PortalUser>;
  onEnter: (user: PortalUser) => void;
}) {
  const saved = readJson<{ login?: string; password?: string } | null>(CREDENTIALS_KEY, null);
  const [login, setLogin] = useState(saved?.login || "");
  const [password, setPassword] = useState(saved?.password || "");
  const [remember, setRemember] = useState(Boolean(saved));
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState(loginUrl);
  const [logOpen, setLogOpen] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!login.trim() || !password) return setError("Enter your BirchStreet Login ID and password.");
    if (!isNative()) return setError("Open this inside the Outrigger Birchstreet Android app to sign in.");
    setPending(true);
    setError("");
    try {
      const user = await signIn(login.trim(), password, loginUrl);
      if (remember) localStorage.setItem(CREDENTIALS_KEY, JSON.stringify({ login: login.trim(), password }));
      else localStorage.removeItem(CREDENTIALS_KEY);
      onEnter(user);
    } catch (caught) {
      const message = (caught as Error).message || "BirchStreet login failed.";
      writeLog("error", `Login failed: ${message}`);
      setError(message);
    } finally {
      setPending(false);
    }
  }

  function saveLink() {
    const next = normalizeLoginUrl(linkDraft);
    if (!next) return setError("That BirchStreet link is not a valid web address.");
    setLoginUrl(next);
    setLinkDraft(next);
    setLinkOpen(false);
    setError("");
  }

  const portalReady = portal?.page === "login";
  return (
    <main className="login-page">
      <i className="orb one" />
      <i className="orb two" />
      <section className="login-card">
        <div className="login-brand">
          <Logo size={64} />
          <div>
            <small>BIRCHSTREET</small>
            <h1>OUTRIGGER</h1>
          </div>
        </div>
        <div className="welcome">
          <h2>Welcome back</h2>
          <p className={`portal-state ${portalReady ? "ok" : ""}`}>
            {portalReady ? (
              <>
                <span className="dot" /> BirchStreet login page ready · {portal?.host}
              </>
            ) : (
              <>
                <Spinner size={12} /> Opening BirchStreet · {hostOf(loginUrl)}
              </>
            )}
          </p>
        </div>
        {notice && <p className="notice">{notice}</p>}
        <form onSubmit={submit}>
          <label>
            <span>Login ID</span>
            <div className="field">
              <Icon name="user" />
              <input
                autoComplete="username"
                autoCapitalize="none"
                value={login}
                onChange={(event) => setLogin(event.target.value)}
                placeholder="Enter your Login ID"
              />
            </div>
          </label>
          <label>
            <span>Password</span>
            <div className="field">
              <Icon name="lock" />
              <input
                type={show ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Enter your password"
              />
              <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>
                <Icon name="eye" />
              </button>
            </div>
          </label>
          <label className="remember-login">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
            <span>Save my Login ID and password on this device</span>
          </label>
          {error && <p className="error">{error}</p>}
          <button className="sign-in" disabled={pending}>
            {pending ? (
              <>
                <Spinner size={16} /> Signing in to BirchStreet…
              </>
            ) : (
              <>
                Sign in securely <Icon name="next" />
              </>
            )}
          </button>
        </form>
        <div className="login-links">
          <button type="button" onClick={() => setLinkOpen(true)}>
            <Icon name="link" size={15} /> BirchStreet link
          </button>
          <button type="button" onClick={() => setLogOpen(true)}>
            <Icon name="server" size={15} /> Activity log
          </button>
        </div>
        <p className="secure">
          <Icon name="shield" size={16} /> Saved credentials stay on this device only.
        </p>
      </section>
      <p className="property">Outrigger Maldives Maafushivaru Resort</p>

      <Sheet
        open={linkOpen}
        title="BirchStreet link"
        subtitle="The login page the app opens. BirchStreet may move you to another server (app01, app03…) after login, just like a browser."
        onClose={() => setLinkOpen(false)}
        footer={
          <div className="button-row">
            <button className="btn ghost" onClick={() => setLinkDraft(DEFAULT_LOGIN_URL)}>
              Use default
            </button>
            <button className="btn primary" onClick={saveLink}>
              Save link
            </button>
          </div>
        }
      >
        <textarea className="link-input" value={linkDraft} onChange={(event) => setLinkDraft(event.target.value)} rows={4} spellCheck={false} />
      </Sheet>
      <Sheet open={logOpen} title="Activity & error log" subtitle="Stored on this device" onClose={() => setLogOpen(false)}>
        <ActivityLog />
      </Sheet>
    </main>
  );
}

function Shell({
  user,
  portal,
  loginUrl,
  setLoginUrl,
  theme,
  setTheme,
  signOut,
}: {
  user: PortalUser;
  portal: PortalReady | null;
  loginUrl: string;
  setLoginUrl: (value: string) => void;
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  signOut: (reason?: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<TabKey>("req");
  const [settingsOpen, setSettingsOpen] = useState(false);
  useBackLayer(settingsOpen, () => setSettingsOpen(false));

  // Android back: close sheets first, then go back to REQ, then leave the app.
  useEffect(() => {
    const back = () => {
      if (tab !== "req") setTab("req");
      else post({ type: "exit" });
    };
    window.addEventListener("outrigger:back", back);
    return () => window.removeEventListener("outrigger:back", back);
  }, [tab]);

  useEffect(() => {
    let timer = 0;
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void signOut(`Signed out after ${IDLE_MINUTES} minutes without activity.`), IDLE_MINUTES * 60000);
    };
    const events = ["pointerdown", "keydown", "touchstart"];
    events.forEach((name) => window.addEventListener(name, reset, { passive: true }));
    const stops = [on("activity", reset), on("native:activity", reset)];
    reset();
    return () => {
      window.clearTimeout(timer);
      events.forEach((name) => window.removeEventListener(name, reset));
      stops.forEach((stop) => stop());
    };
  }, [signOut]);

  const title = NAV.find((item) => item[0] === tab)?.[1] || "";
  return (
    <main className="shell">
      <header className="app-head">
        <div className="head-brand">
          <Logo size={38} />
          <div>
            <small>OUTRIGGER · BIRCHSTREET</small>
            <strong>{title}</strong>
          </div>
        </div>
        <button className="icon-button on-dark" onClick={() => setSettingsOpen(true)} aria-label="Settings">
          <Icon name="settings" />
        </button>
      </header>
      <div className="screens">
        <ListScreen config={LISTS.req} active={tab === "req"} />
        <ListScreen config={LISTS.po} active={tab === "po"} />
        <ListScreen config={LISTS.approvals} active={tab === "approvals"} />
        <GridScreen config={GRIDS.orderSheet} active={tab === "orderSheet"} />
        <GridScreen config={GRIDS.inventory} active={tab === "inventory"} />
        <ListScreen config={LISTS.itemList} active={tab === "itemList"} />
      </div>
      <nav className="tabbar">
        {NAV.map(([key, label, icon]) => (
          <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)} aria-current={tab === key}>
            <span>
              <Icon name={icon} size={20} />
            </span>
            <small>{label}</small>
          </button>
        ))}
      </nav>
      {settingsOpen && (
        <Settings
          user={user}
          portal={portal}
          loginUrl={loginUrl}
          setLoginUrl={setLoginUrl}
          theme={theme}
          setTheme={setTheme}
          close={() => setSettingsOpen(false)}
          signOut={() => void signOut()}
        />
      )}
    </main>
  );
}

function Settings({
  user,
  portal,
  loginUrl,
  setLoginUrl,
  theme,
  setTheme,
  close,
  signOut,
}: {
  user: PortalUser;
  portal: PortalReady | null;
  loginUrl: string;
  setLoginUrl: (value: string) => void;
  theme: "light" | "dark";
  setTheme: (theme: "light" | "dark") => void;
  close: () => void;
  signOut: () => void;
}) {
  const [linkDraft, setLinkDraft] = useState(loginUrl);
  const [linkSaved, setLinkSaved] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  function saveLink() {
    const next = normalizeLoginUrl(linkDraft);
    if (!next) return;
    setLoginUrl(next);
    setLinkDraft(next);
    setLinkSaved(true);
  }
  return (
    <div className="settings-page" role="dialog" aria-label="Settings">
      <header className="app-head">
        <button className="icon-button on-dark" onClick={close} aria-label="Back">
          <Icon name="back" />
        </button>
        <strong>Settings</strong>
        <span style={{ width: 40 }} />
      </header>
      <div className="settings-body">
        <section className="profile">
          <Logo size={54} />
          <div>
            <b>{user.name}</b>
            <span>{user.account || "BirchStreet"}</span>
            <small>{portal?.host ? `Connected to ${portal.host}` : "Outrigger Maldives Maafushivaru"}</small>
          </div>
        </section>

        <section className="settings-card">
          <h4>Appearance</h4>
          <div className="segmented">
            <button className={theme === "light" ? "active" : ""} onClick={() => setTheme("light")}>
              Light
            </button>
            <button className={theme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}>
              Dark
            </button>
          </div>
        </section>

        <section className="settings-card">
          <h4>BirchStreet link</h4>
          <p className="muted">Used at the next sign-in. After login the app follows whichever server BirchStreet uses.</p>
          <textarea
            className="link-input"
            value={linkDraft}
            onChange={(event) => {
              setLinkDraft(event.target.value);
              setLinkSaved(false);
            }}
            rows={3}
            spellCheck={false}
          />
          <div className="button-row">
            <button className="btn ghost small" onClick={() => setLinkDraft(DEFAULT_LOGIN_URL)}>
              Use default
            </button>
            <button className="btn primary small" onClick={saveLink} disabled={linkDraft === loginUrl}>
              {linkSaved ? "Saved" : "Save link"}
            </button>
          </div>
        </section>

        <section className="settings-card">
          <h4>Session</h4>
          <p className="muted">Signs out after {IDLE_MINUTES} minutes without activity. Each BirchStreet tab keeps its place until you sign out.</p>
          <button className="btn ghost small" onClick={() => post({ type: "show-portal" })}>
            <Icon name="eye" size={16} /> Show the BirchStreet page
          </button>
        </section>

        <section className="settings-card">
          <button className="row-button" onClick={() => setLogOpen((open) => !open)}>
            <span>
              <b>Activity & error log</b>
              <small>Stored on this device</small>
            </span>
            <Icon name={logOpen ? "down" : "next"} />
          </button>
          {logOpen && <ActivityLog />}
        </section>

        <button className="btn danger block" onClick={signOut}>
          <Icon name="logout" /> Sign out
        </button>
        <p className="version">Outrigger Birchstreet 2.0 · Subscriber 458</p>
      </div>
    </div>
  );
}
