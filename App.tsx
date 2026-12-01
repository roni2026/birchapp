import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import WebView, { WebViewMessageEvent } from "react-native-webview";
import { embeddedWebApp } from "./native/generatedWebApp";
import {
  BridgeMessage,
  discoverDocumentActionsScript,
  documentActionScript,
  extractOrderEntriesScript,
  gridOperationScript,
  loginScript,
  mobilePortalScript,
  openDocumentScript,
  openPortalTabScript,
  paginatePortalScript,
  portalLogoutScript,
  portalMonitorScript,
  portalStateScript,
  printDetailsScript,
  searchPortalScript,
  selectOrderEntryScript,
  selectSelectizeOptionScript,
  selectizeOptionsScript,
  uiBridgeScript,
} from "./native/bridge";

const FALLBACK_PORTAL_HOSTS = Array.from(
  { length: 12 },
  (_, index) => `app${String(index + 1).padStart(2, "0")}`,
);
const PORTAL_HOSTS = ["app03", ...FALLBACK_PORTAL_HOSTS.filter((host) => host !== "app03")];
const portalUrl = (host: string) =>
  `https://${host}.birchstreetsystems.com/j4/login.jsp?subscriberID=458&businessModelID=undefined`;

type Credentials = { loginID: string; password: string };
type PortalEntry = { value: string; label: string };
type PortalUser = { name: string; account: string };
type PortalSearchRequest = {
  section: "requests" | "orders" | "items" | "orderList";
  view?: string;
  column?: string;
  query?: string;
  entry?: string;
  executeSearch?: boolean;
  autoSearchEmpty?: boolean;
};

export default function App() {
  const ui = useRef<WebView>(null);
  const portal = useRef<WebView>(null);
  const credentialsRef = useRef<Credentials | null>(null);
  const loginPendingRef = useRef(false);
  const loginSubmittedRef = useRef(false);
  const loginTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSearchRef = useRef<Record<string, PortalSearchRequest>>({});
  const lastGridRef = useRef<
    Record<
      string,
      {
        section: "items" | "orderList";
        entryValue?: string;
        entryLabel?: string;
        column?: string;
        query?: string;
        clear?: boolean;
      }
    >
  >({});
  const [hostIndex, setHostIndex] = useState(0);
  const [portalVisible, setPortalVisible] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalTitle, setPortalTitle] = useState("BirchStreet");
  const [portalCanGoBack, setPortalCanGoBack] = useState(false);

  const sendUiEvent = useCallback((type: string, detail: Record<string, unknown> = {}) => {
    ui.current?.injectJavaScript(`
      window.dispatchEvent(new CustomEvent(${JSON.stringify(type)}, {
        detail: ${JSON.stringify(detail)}
      }));
      true;
    `);
  }, []);

  const log = useCallback(
    (level: "info" | "warn" | "error", message: string, detail: Record<string, unknown> = {}) => {
      sendUiEvent("birchstreet:log", {
        timestamp: new Date().toISOString(),
        level,
        message,
        ...detail,
      });
    },
    [sendUiEvent],
  );

  const clearLoginTimer = useCallback(() => {
    if (loginTimerRef.current) clearTimeout(loginTimerRef.current);
    loginTimerRef.current = null;
  }, []);

  useEffect(() => clearLoginTimer, [clearLoginTimer]);

  const failLogin = useCallback(
    (message: string) => {
      clearLoginTimer();
      loginPendingRef.current = false;
      loginSubmittedRef.current = false;
      sendUiEvent("birchstreet:login-result", { success: false, error: message });
      log("error", message, { host: PORTAL_HOSTS[hostIndex] });
    },
    [clearLoginTimer, hostIndex, log, sendUiEvent],
  );

  const submitLogin = useCallback(
    (credentials: Credentials) => {
      credentialsRef.current = credentials;
      loginPendingRef.current = true;
      loginSubmittedRef.current = false;
      clearLoginTimer();
      log("info", "Submitting BirchStreet login", { host: PORTAL_HOSTS[hostIndex] });
      portal.current?.injectJavaScript(portalStateScript(false));
      portal.current?.injectJavaScript(loginScript(credentials.loginID, credentials.password));
      loginTimerRef.current = setTimeout(() => {
        if (loginPendingRef.current) {
          failLogin("BirchStreet login timed out. Check the activity log and try again.");
        }
      }, 60000);
    },
    [clearLoginTimer, failLogin, hostIndex, log],
  );

  const sendEntriesToUi = useCallback(
    (entries: PortalEntry[]) => {
      sendUiEvent("birchstreet:order-sheet-entries", {
        entries: entries.map((entry) => entry.label),
      });
    },
    [sendUiEvent],
  );

  const handleUiMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let message: BridgeMessage;
      try {
        message = JSON.parse(event.nativeEvent.data);
      } catch {
        log("error", "The app sent an unreadable bridge message");
        return;
      }

      const detail = message.detail ?? {};
      switch (message.type) {
        case "birchstreet:preferred-host":
          {
            const host = String(detail.host ?? "").replace(/\.birchstreetsystems\.com$/i, "");
            const index = PORTAL_HOSTS.indexOf(host);
            if (index >= 0 && index !== hostIndex && !loginPendingRef.current) setHostIndex(index);
          }
          break;
        case "birchstreet:login":
          submitLogin({
            loginID: String(detail.loginID ?? ""),
            password: String(detail.password ?? ""),
          });
          break;
        case "birchstreet:logout":
          credentialsRef.current = null;
          loginPendingRef.current = false;
          loginSubmittedRef.current = false;
          clearLoginTimer();
          setPortalVisible(false);
          portal.current?.injectJavaScript(portalLogoutScript);
          log("info", "Signed out of the mobile interface");
          portal.current?.injectJavaScript(`
            try {
              localStorage.clear();
              sessionStorage.clear();
              location.href = ${JSON.stringify(portalUrl(PORTAL_HOSTS[hostIndex]))};
            } catch (error) {}
            true;
          `);
          break;
        case "birchstreet:open-document":
          {
            const section = String(detail.section) as "requests" | "orders";
            const documentNumber = String(detail.documentNumber ?? "");
            setPortalTitle(documentNumber || "BirchStreet document");
            setPortalLoading(true);
            setPortalVisible(true);
            portal.current?.injectJavaScript(openDocumentScript(section, documentNumber));
            portal.current?.injectJavaScript(mobilePortalScript);
          }
          break;
        case "birchstreet:request-document-actions":
          portal.current?.injectJavaScript(
            discoverDocumentActionsScript(
              String(detail.section) as "requests" | "orders",
              String(detail.documentNumber ?? ""),
            ),
          );
          break;
        case "birchstreet:refresh":
          {
            const section = String(detail.section ?? "");
            const previousSearch = lastSearchRef.current[section];
            const previousGrid = lastGridRef.current[section];
            log("info", "Refreshing live BirchStreet results", { section });
            if (previousGrid) {
              portal.current?.injectJavaScript(gridOperationScript(previousGrid));
            } else if (previousSearch) {
              portal.current?.injectJavaScript(searchPortalScript(previousSearch));
            } else {
              portal.current?.reload();
            }
          }
          break;
        case "birchstreet:sync":
          log("info", "Requested BirchStreet synchronization", {
            list: String(detail.list ?? ""),
          });
          portal.current?.injectJavaScript(portalMonitorScript);
          break;
        case "birchstreet:search":
          {
            const searchRequest: PortalSearchRequest = {
              section: String(detail.section) as PortalSearchRequest["section"],
              view: String(detail.view ?? ""),
              column: String(detail.column ?? ""),
              query: String(detail.query ?? ""),
              entry: String(detail.entry ?? ""),
              executeSearch: detail.executeSearch !== false,
              autoSearchEmpty: detail.autoSearchEmpty === true,
            };
            lastSearchRef.current[searchRequest.section] = searchRequest;
            log("info", "Started live BirchStreet search", {
              section: searchRequest.section,
              view: searchRequest.view,
              column: searchRequest.column,
              query: searchRequest.query,
            });
            portal.current?.injectJavaScript(searchPortalScript(searchRequest));
          }
          break;
        case "birchstreet:paginate":
          {
            const section = String(detail.section) as "requests" | "orders";
            const direction = String(detail.direction) as "previous" | "next";
            log("info", `Loading ${direction} BirchStreet page`, { section });
            portal.current?.injectJavaScript(paginatePortalScript(section, direction));
          }
          break;
        case "birchstreet:document-action":
          {
            const section = String(detail.section) as "requests" | "orders";
            const documentNumber = String(detail.documentNumber ?? "");
            const action = String(detail.action ?? "");
            log("info", `Opening live ${action}`, { section, documentNumber });
            setPortalTitle(`${documentNumber} · ${action}`);
            setPortalLoading(true);
            setPortalVisible(true);
            portal.current?.injectJavaScript(documentActionScript(section, documentNumber, action));
            portal.current?.injectJavaScript(mobilePortalScript);
          }
          break;
        case "birchstreet:close-portal-surface":
          setPortalVisible(false);
          setPortalLoading(false);
          break;
        case "birchstreet:portal-back":
          portal.current?.goBack();
          break;
        case "birchstreet:request-selectize-options":
          {
            const kind = String(detail.kind) as "inventory" | "orderSheet";
            const tab = kind === "inventory" ? "Inventory" : "Order Sheet";
            portal.current?.injectJavaScript(openPortalTabScript(tab));
            portal.current?.injectJavaScript(selectizeOptionsScript(kind));
          }
          break;
        case "birchstreet:select-selectize-option":
          {
            const kind = String(detail.kind) as "inventory" | "orderSheet";
            portal.current?.injectJavaScript(
              selectSelectizeOptionScript(
                kind,
                String(detail.value ?? ""),
                String(detail.label ?? ""),
              ),
            );
          }
          break;
        case "birchstreet:grid-search":
        case "birchstreet:grid-clear-filter":
          {
            const gridRequest = {
              section: String(detail.section) as "items" | "orderList",
              entryValue: String(detail.entryValue ?? ""),
              entryLabel: String(detail.entryLabel ?? ""),
              column: String(detail.column ?? "Part #"),
              query: String(detail.query ?? ""),
              clear: message.type === "birchstreet:grid-clear-filter",
            };
            lastGridRef.current[gridRequest.section] = gridRequest;
            portal.current?.injectJavaScript(gridOperationScript(gridRequest));
          }
          break;
        case "birchstreet:request-order-sheet-entries":
          log("info", "Loading Order Sheet entries");
          portal.current?.injectJavaScript(openPortalTabScript("Order Sheet"));
          setTimeout(() => portal.current?.injectJavaScript(extractOrderEntriesScript), 1800);
          break;
        case "birchstreet:select-order-sheet-entry":
          log("info", "Selected Order Sheet entry", { entry: String(detail.entry ?? "") });
          portal.current?.injectJavaScript(selectOrderEntryScript(String(detail.entry ?? "")));
          setTimeout(() => {
            const request: PortalSearchRequest = {
              section: "orderList",
              entry: String(detail.entry ?? ""),
              executeSearch: false,
            };
            lastSearchRef.current.orderList = request;
            portal.current?.injectJavaScript(searchPortalScript(request));
          }, 2200);
          break;
        case "birchstreet:print-with-details":
          log("info", "Opening Print w/Details", {
            documentNumber: String(detail.documentNumber ?? ""),
          });
          portal.current?.injectJavaScript(printDetailsScript(String(detail.documentNumber ?? "")));
          break;
      }
    },
    [clearLoginTimer, hostIndex, log, submitLogin],
  );

  const handlePortalMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const message = JSON.parse(event.nativeEvent.data) as {
          type: string;
          detail?: Record<string, unknown>;
        };
        const detail = message.detail ?? {};
        switch (message.type) {
          case "portal:login-submitted":
            loginSubmittedRef.current = true;
            log("info", "BirchStreet accepted the login form submission", {
              host: PORTAL_HOSTS[hostIndex],
            });
            break;
          case "portal:authenticated": {
            const user = (detail.user ?? {}) as PortalUser;
            const wasPending = loginPendingRef.current;
            clearLoginTimer();
            loginPendingRef.current = false;
            loginSubmittedRef.current = false;
            if (wasPending) {
              sendUiEvent("birchstreet:login-result", { success: true, user, raw: detail.raw });
            }
            try {
              const hostname = new URL(String(detail.url ?? "")).hostname;
              if (/^app\d+\.birchstreetsystems\.com$/i.test(hostname)) {
                sendUiEvent("birchstreet:portal-host", { host: hostname });
              }
            } catch {}
            log("info", `Authenticated as ${user.name || "BirchStreet user"}`, {
              account: user.account ?? "",
              host: PORTAL_HOSTS[hostIndex],
            });
            break;
          }
          case "portal:login-failed":
            if (loginPendingRef.current) {
              if (hostIndex < PORTAL_HOSTS.length - 1) {
                const nextHost = PORTAL_HOSTS[hostIndex + 1];
                loginSubmittedRef.current = false;
                log(
                  "warn",
                  `Login was not confirmed on ${PORTAL_HOSTS[hostIndex]}; trying ${nextHost}`,
                );
                setHostIndex(hostIndex + 1);
              } else {
                failLogin(String(detail.message ?? "BirchStreet login failed."));
              }
            }
            break;
          case "portal:order-sheet-entries":
            sendEntriesToUi((detail.entries as PortalEntry[]) ?? []);
            log("info", "Loaded Order Sheet entries", {
              count: Array.isArray(detail.entries) ? detail.entries.length : 0,
            });
            break;
          case "portal:selectize-options":
            sendUiEvent("birchstreet:selectize-options", detail);
            break;
          case "portal:selectize-selected":
            {
              const section = String(detail.kind) === "inventory" ? "items" : "orderList";
              const request = {
                section,
                entryValue: String(detail.value ?? ""),
                entryLabel: String(detail.label ?? ""),
              };
              lastSearchRef.current[section] = {
                section: section as PortalSearchRequest["section"],
                entry: String(detail.label ?? ""),
                executeSearch: false,
              };
              lastGridRef.current[section] = {
                section: section as "items" | "orderList",
                entryValue: request.entryValue,
                entryLabel: request.entryLabel,
              };
              portal.current?.injectJavaScript(
                gridOperationScript({
                  section: section as "items" | "orderList",
                  entryValue: request.entryValue,
                  entryLabel: request.entryLabel,
                }),
              );
            }
            break;
          case "portal:document-actions":
            sendUiEvent("birchstreet:document-actions", detail);
            break;
          case "portal:surface-ready":
            setPortalLoading(false);
            portal.current?.injectJavaScript(mobilePortalScript);
            sendUiEvent("birchstreet:portal-surface-status", { open: true, ...detail });
            break;
          case "portal:surface-error":
            setPortalLoading(false);
            setPortalVisible(false);
            sendUiEvent("birchstreet:search-error", {
              section: String(detail.section ?? ""),
              message: String(detail.message ?? "Unable to open the live BirchStreet page"),
            });
            log("error", String(detail.message ?? "Unable to open the live BirchStreet page"));
            break;
          case "portal:search-results":
            sendUiEvent("birchstreet:search-results", detail);
            log("info", "BirchStreet search completed", {
              section: String(detail.section ?? ""),
              count: Number(detail.count ?? 0),
            });
            break;
          case "portal:search-status":
            sendUiEvent("birchstreet:search-status", detail);
            break;
          case "portal:search-error":
            sendUiEvent("birchstreet:search-error", detail);
            log("error", String(detail.message ?? "BirchStreet search failed"), {
              section: String(detail.section ?? ""),
            });
            break;
          case "portal:pagination-ready":
            {
              const section = String(detail.section);
              const previous = lastSearchRef.current[section];
              if (previous) {
                portal.current?.injectJavaScript(
                  searchPortalScript({ ...previous, executeSearch: false }),
                );
              }
            }
            break;
          case "portal:log":
            log(
              detail.level === "error" ? "error" : detail.level === "warn" ? "warn" : "info",
              String(detail.message ?? "Portal event"),
              { url: String(detail.url ?? "") },
            );
            break;
        }
      } catch {
        log("error", "Received an unreadable message from BirchStreet");
      }
    },
    [clearLoginTimer, failLogin, hostIndex, log, sendEntriesToUi, sendUiEvent],
  );

  const tryNextHost = useCallback(
    (reason: string) => {
      const nextIndex = (hostIndex + 1) % PORTAL_HOSTS.length;
      log("warn", `Portal ${PORTAL_HOSTS[hostIndex]} failed; trying ${PORTAL_HOSTS[nextIndex]}`, {
        reason,
      });
      loginSubmittedRef.current = false;
      setHostIndex(nextIndex);
    },
    [hostIndex, log],
  );

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <WebView
        ref={ui}
        source={{ html: embeddedWebApp, baseUrl: "https://app.local" }}
        style={styles.ui}
        injectedJavaScriptBeforeContentLoaded={uiBridgeScript}
        onMessage={handleUiMessage}
        onError={(event) =>
          log("error", "Mobile interface WebView error", {
            description: event.nativeEvent.description,
          })
        }
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={["*"]}
        allowsBackForwardNavigationGestures
        overScrollMode="never"
      />
      <View
        pointerEvents={portalVisible ? "auto" : "none"}
        style={[styles.portalContainer, portalVisible && styles.portalContainerVisible]}
        onTouchStart={() => sendUiEvent("birchstreet:activity")}
      >
        {portalVisible && (
          <View style={styles.portalToolbar}>
            <TouchableOpacity
              disabled={!portalCanGoBack}
              onPress={() => portal.current?.goBack()}
              style={[styles.portalToolbarButton, !portalCanGoBack && styles.portalToolbarDisabled]}
            >
              <Text style={styles.portalToolbarButtonText}>Back</Text>
            </TouchableOpacity>
            <Text numberOfLines={1} style={styles.portalToolbarTitle}>
              {portalTitle}
            </Text>
            {portalLoading && <ActivityIndicator color="#31B6A6" size="small" />}
            <TouchableOpacity
              onPress={() => {
                setPortalVisible(false);
                setPortalLoading(false);
                sendUiEvent("birchstreet:portal-surface-status", { open: false });
              }}
              style={styles.portalToolbarButton}
            >
              <Text style={styles.portalToolbarButtonText}>Close</Text>
            </TouchableOpacity>
          </View>
        )}
        <WebView
          ref={portal}
          key={PORTAL_HOSTS[hostIndex]}
          source={{ uri: portalUrl(PORTAL_HOSTS[hostIndex]) }}
          injectedJavaScript={portalMonitorScript}
          onMessage={handlePortalMessage}
          onLoadStart={(event) => {
            if (portalVisible) setPortalLoading(true);
            log("info", "BirchStreet page loading", { url: event.nativeEvent.url });
          }}
          onLoadEnd={(event) => {
            log("info", "BirchStreet page loaded", { url: event.nativeEvent.url });
            portal.current?.injectJavaScript(portalMonitorScript);
            portal.current?.injectJavaScript(portalStateScript(loginSubmittedRef.current));
            if (portalVisible) {
              portal.current?.injectJavaScript(mobilePortalScript);
              setPortalLoading(false);
            }
            const credentials = credentialsRef.current;
            if (credentials && loginPendingRef.current && !loginSubmittedRef.current) {
              portal.current?.injectJavaScript(
                loginScript(credentials.loginID, credentials.password),
              );
            }
          }}
          onNavigationStateChange={(state) => {
            setPortalCanGoBack(state.canGoBack);
            try {
              const hostname = new URL(state.url).hostname;
              if (/^app\d+\.birchstreetsystems\.com$/i.test(hostname)) {
                log("info", "BirchStreet portal host active", { host: hostname });
              }
            } catch {}
          }}
          onError={(event) => tryNextHost(event.nativeEvent.description || "network error")}
          onHttpError={(event) => {
            log("error", "BirchStreet HTTP error", {
              statusCode: event.nativeEvent.statusCode,
              url: event.nativeEvent.url,
            });
            if (event.nativeEvent.statusCode >= 500) {
              tryNextHost(`HTTP ${event.nativeEvent.statusCode}`);
            }
          }}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          setSupportMultipleWindows={false}
          originWhitelist={["https://*"]}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#0D1A2D",
  },
  ui: {
    flex: 1,
    backgroundColor: "#F4F6F5",
  },
  portalContainer: {
    position: "absolute",
    width: 1,
    height: 1,
    left: -10,
    bottom: 0,
    opacity: 0.01,
    overflow: "hidden",
  },
  portalContainerVisible: {
    width: "100%",
    height: "100%",
    left: 0,
    bottom: 0,
    opacity: 1,
    backgroundColor: "#F4F6F5",
    zIndex: 20,
  },
  portalToolbar: {
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    backgroundColor: "#0D1A2D",
  },
  portalToolbarButton: {
    minWidth: 54,
    minHeight: 36,
    justifyContent: "center",
    alignItems: "center",
  },
  portalToolbarDisabled: {
    opacity: 0.35,
  },
  portalToolbarButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  portalToolbarTitle: {
    flex: 1,
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
    textAlign: "center",
  },
});
