// Helpers for the two WebViews: the mobile interface and the hidden BirchStreet
// portal. All BirchStreet automation lives in native/portal-agent.js.

export const DEFAULT_LOGIN_URL =
  "https://app03.birchstreetsystems.com/j4/login.jsp?subscriberID=458&businessModelID=undefined";

// BirchStreet is driven exactly like the desktop site the team uses in Chrome.
export const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Width of the hidden portal so BirchStreet lays out its desktop screens.
export const PORTAL_DESKTOP_WIDTH = 1280;

export const IMMEDIATE_OPS = new Set(["ping", "popupBack", "popupCloseAll", "popupState"]);

export type AgentCommand = {
  id: string;
  op: string;
  args?: Record<string, unknown>;
  supersede?: string;
};

export type PortalMessage = {
  bsx: 1;
  type: "ack" | "result" | "progress" | "event" | "ready" | "log";
  id?: string;
  name?: string;
  [key: string]: unknown;
};

function json(value: unknown) {
  return JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function agentCommandScript(command: AgentCommand) {
  return `(function(c){try{if(window.__bsx&&window.__bsx.cmd){window.__bsx.cmd(c)}else{(window.__bsxPending=window.__bsxPending||[]).push(c)}}catch(e){}})(${json(command)});true;`;
}

export function uiDeliverScript(message: Record<string, unknown>) {
  return `(function(m){if(window.__bsxUi){window.__bsxUi.receive(m)}else{(window.__bsxUiQueue=window.__bsxUiQueue||[]).push(m)}})(${json(message)});true;`;
}

export function uiInsetsScript(top: number, bottom: number) {
  return `(function(){function apply(){var s=document.documentElement&&document.documentElement.style;if(!s)return;s.setProperty('--bsx-inset-top','${Math.round(top)}px');s.setProperty('--bsx-inset-bottom','${Math.round(bottom)}px')}apply();document.addEventListener('DOMContentLoaded',apply);})();true;`;
}

export function navigateScript(url: string) {
  return `window.location.href=${json(url)};true;`;
}

export function parsePortalMessage(data: string): PortalMessage | null {
  try {
    const message = JSON.parse(data);
    return message && message.bsx === 1 && typeof message.type === "string" ? message : null;
  } catch {
    return null;
  }
}
