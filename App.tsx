import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Dimensions,
  Keyboard,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import WebView, { type WebViewMessageEvent } from "react-native-webview";
import { embeddedWebApp } from "./native/generatedWebApp";
import { portalAgentScript } from "./native/generatedPortalAgent";
import {
  DEFAULT_LOGIN_URL,
  DESKTOP_USER_AGENT,
  IMMEDIATE_OPS,
  PORTAL_DESKTOP_WIDTH,
  agentCommandScript,
  navigateScript,
  parsePortalMessage,
  uiDeliverScript,
  uiInsetsScript,
  type AgentCommand,
} from "./native/bridge";

type Outgoing = AgentCommand & { acked: boolean };
type Surface = { mode: "popup" | "page"; title: string; loading: boolean; depth: number };
type PopupInfo = { title?: string; name?: string; loading?: boolean };

const NAVY = "#0D1A2D";
const AQUA = "#4BA69E";

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const ui = useRef<WebView>(null);
  const portal = useRef<WebView>(null);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const portalUrlRef = useRef<string | null>(null);
  const [surface, setSurface] = useState<Surface | null>(null);
  const surfaceRef = useRef<Surface | null>(null);
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [keyboard, setKeyboard] = useState(0);
  const outbox = useRef(new Map<string, Outgoing>());
  surfaceRef.current = surface;

  const toUi = useCallback((message: Record<string, unknown>) => {
    ui.current?.injectJavaScript(uiDeliverScript(message));
  }, []);

  const native = useCallback(
    (name: string, detail: Record<string, unknown> = {}) => toUi({ type: "native", name, ...detail }),
    [toUi],
  );

  const sendToAgent = useCallback((command: AgentCommand) => {
    portal.current?.injectJavaScript(agentCommandScript(command));
  }, []);

  const agentNow = useCallback(
    (op: string) => sendToAgent({ id: `n${Date.now().toString(36)}`, op }),
    [sendToAgent],
  );

  // Keep the interface clear of the status bar and the gesture bar.
  useEffect(() => {
    ui.current?.injectJavaScript(uiInsetsScript(insets.top, insets.bottom));
  }, [insets.bottom, insets.top]);

  // With edge-to-edge Android the window may not shrink for the keyboard;
  // pad the WebViews so the focused field scrolls into view.
  useEffect(() => {
    let baseline = Dimensions.get("window").height;
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      const now = Dimensions.get("window").height;
      const resized = baseline - now > 80;
      setKeyboard(resized ? 0 : event.endCoordinates.height);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboard(0);
      baseline = Dimensions.get("window").height;
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const closeSurface = useCallback(() => {
    if (surfaceRef.current?.mode === "popup") agentNow("popupCloseAll");
    setSurface(null);
  }, [agentNow]);

  const backSurface = useCallback(() => {
    if (surfaceRef.current?.mode === "popup") agentNow("popupBack");
    else setSurface(null);
  }, [agentNow]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (fallbackUrl) {
        setFallbackUrl(null);
        return true;
      }
      if (surfaceRef.current) {
        backSurface();
        return true;
      }
      native("back");
      return true;
    });
    return () => subscription.remove();
  }, [backSurface, fallbackUrl, native]);

  const openPortal = useCallback((url: string) => {
    if (portalUrlRef.current !== url) {
      portalUrlRef.current = url;
      setPortalUrl(url);
    } else {
      portal.current?.injectJavaScript(navigateScript(url));
    }
  }, []);

  const handleUiMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      switch (message.type) {
        case "config": {
          const url = String(message.loginUrl || DEFAULT_LOGIN_URL);
          if (!portalUrlRef.current) {
            portalUrlRef.current = url;
            setPortalUrl(url);
          }
          break;
        }
        case "navigate":
          setSurface(null);
          openPortal(String(message.url || DEFAULT_LOGIN_URL));
          break;
        case "request": {
          const command: Outgoing = {
            id: String(message.id),
            op: String(message.op),
            args: (message.args as Record<string, unknown>) || {},
            supersede: message.supersede ? String(message.supersede) : undefined,
            acked: false,
          };
          if (!IMMEDIATE_OPS.has(command.op)) outbox.current.set(command.id, command);
          sendToAgent(command);
          break;
        }
        case "show-portal":
          setSurface({ mode: "page", title: "BirchStreet", loading: false, depth: 0 });
          break;
        case "exit":
          BackHandler.exitApp();
          break;
      }
    },
    [openPortal, sendToAgent],
  );

  const handlePortalMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const message = parsePortalMessage(event.nativeEvent.data);
      if (!message) return;
      const { bsx: _marker, ...forward } = message;
      switch (message.type) {
        case "ack": {
          const entry = outbox.current.get(String(message.id));
          if (entry) entry.acked = true;
          return;
        }
        case "result":
          outbox.current.delete(String(message.id));
          break;
        case "ready":
          // A fresh page: send again whatever the previous page never received.
          outbox.current.forEach((entry) => {
            if (!entry.acked) sendToAgent(entry);
          });
          if (message.page === "login" && surfaceRef.current) setSurface(null);
          break;
        case "event": {
          const name = String(message.name || "");
          if (name.startsWith("popup-")) {
            const count = Number(message.count || 0);
            const top = (message.top || message.popup || {}) as PopupInfo;
            if (name === "popup-close" && count === 0) {
              setSurface((current) => (current?.mode === "popup" ? null : current));
            } else if (count > 0) {
              setSurface({
                mode: "popup",
                title: top.title || top.name || "BirchStreet",
                loading: !!top.loading,
                depth: count,
              });
            }
          }
          break;
        }
      }
      toUi(forward);
    },
    [sendToAgent, toUi],
  );

  const injectAgent = useCallback(() => {
    portal.current?.injectJavaScript(portalAgentScript);
  }, []);

  const visible = !!surface;
  const portalFrame = visible
    ? [styles.surface, { paddingBottom: insets.bottom + keyboard }]
    : [styles.hiddenPortal, { width: PORTAL_DESKTOP_WIDTH, height: Math.max(height, 900) }];

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View
        style={portalFrame}
        pointerEvents={visible ? "auto" : "none"}
        onTouchStart={() => native("activity")}
      >
        {visible && (
          <View style={[styles.toolbar, { paddingTop: insets.top + 6 }]}>
            <Pressable onPress={backSurface} style={styles.toolbarButton} hitSlop={8}>
              <Text style={styles.toolbarButtonText}>Back</Text>
            </Pressable>
            <View style={styles.toolbarTitleWrap}>
              {surface?.loading && <ActivityIndicator color={AQUA} size="small" />}
              <Text numberOfLines={1} style={styles.toolbarTitle}>
                {surface?.loading ? "Loading…" : surface?.title}
              </Text>
            </View>
            <Pressable onPress={closeSurface} style={styles.toolbarButton} hitSlop={8}>
              <Text style={styles.toolbarButtonText}>{surface && surface.depth > 1 ? "Close all" : "Close"}</Text>
            </Pressable>
          </View>
        )}
        {portalUrl && (
          <WebView
            ref={portal}
            source={{ uri: portalUrl }}
            style={styles.portal}
            userAgent={DESKTOP_USER_AGENT}
            injectedJavaScript={portalAgentScript}
            onLoadStart={(event) => {
              // The whole BirchStreet page is navigating (login, logout, session
              // end). Commands that already started cannot finish on that page.
              outbox.current.forEach((entry, id) => {
                if (!entry.acked || entry.op === "login" || entry.op === "logout") return;
                outbox.current.delete(id);
                toUi({ type: "result", id, ok: false, error: "BirchStreet reloaded the page. Please try again." });
              });
              native("load-start", { url: event.nativeEvent.url });
            }}
            onLoadEnd={injectAgent}
            onMessage={handlePortalMessage}
            onError={(event) =>
              native("error", {
                message: `BirchStreet could not load: ${event.nativeEvent.description}`,
                url: event.nativeEvent.url,
              })
            }
            onHttpError={(event) =>
              native("error", {
                message: `BirchStreet answered ${event.nativeEvent.statusCode}`,
                url: event.nativeEvent.url,
              })
            }
            onRenderProcessGone={() => {
              native("error", { message: "The BirchStreet page stopped. It is being restarted." });
              portal.current?.reload();
            }}
            onShouldStartLoadWithRequest={(request) => {
              if (/^(https?|about|data|blob|javascript):/i.test(request.url)) return true;
              Linking.openURL(request.url).catch(() => undefined);
              return false;
            }}
            // Windows BirchStreet opens are shown inside the app (see portal-agent.js);
            // anything that still asks for a new window opens in the in-app viewer.
            setSupportMultipleWindows
            onOpenWindow={(event) => setFallbackUrl(event.nativeEvent.targetUrl)}
            javaScriptEnabled
            javaScriptCanOpenWindowsAutomatically
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            cacheEnabled
            scalesPageToFit={false}
            setBuiltInZoomControls
            setDisplayZoomControls={false}
            textZoom={100}
            mixedContentMode="compatibility"
            originWhitelist={["*"]}
            overScrollMode="never"
          />
        )}
      </View>
      <View
        style={[styles.uiWrap, { paddingBottom: keyboard }, visible && styles.behind]}
        pointerEvents={visible ? "none" : "auto"}
      >
        <WebView
          ref={ui}
          source={{ html: embeddedWebApp, baseUrl: "https://app.local" }}
          style={styles.ui}
          injectedJavaScriptBeforeContentLoaded={uiInsetsScript(insets.top, insets.bottom)}
          onLoadEnd={() => ui.current?.injectJavaScript(uiInsetsScript(insets.top, insets.bottom))}
          onMessage={handleUiMessage}
          onShouldStartLoadWithRequest={(request) => {
            if (/^(https:\/\/app\.local|about:|data:|blob:)/i.test(request.url)) return true;
            Linking.openURL(request.url).catch(() => undefined);
            return false;
          }}
          javaScriptEnabled
          domStorageEnabled
          originWhitelist={["*"]}
          textZoom={100}
          overScrollMode="never"
        />
      </View>
      {fallbackUrl && (
        <View style={[styles.surface, styles.fallback, { paddingBottom: insets.bottom + keyboard }]}>
          <View style={[styles.toolbar, { paddingTop: insets.top + 6 }]}>
            <View style={styles.toolbarButton} />
            <View style={styles.toolbarTitleWrap}>
              <Text numberOfLines={1} style={styles.toolbarTitle}>
                BirchStreet window
              </Text>
            </View>
            <Pressable onPress={() => setFallbackUrl(null)} style={styles.toolbarButton} hitSlop={8}>
              <Text style={styles.toolbarButtonText}>Close</Text>
            </Pressable>
          </View>
          <WebView
            source={{ uri: fallbackUrl }}
            style={styles.portal}
            userAgent={DESKTOP_USER_AGENT}
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            domStorageEnabled
            javaScriptEnabled
            setSupportMultipleWindows={false}
            setBuiltInZoomControls
            setDisplayZoomControls={false}
            originWhitelist={["*"]}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: NAVY,
    overflow: "hidden",
  },
  // The BirchStreet page always stays loaded behind the interface, laid out
  // at desktop width so its screens behave like they do in Chrome.
  hiddenPortal: {
    position: "absolute",
    left: 0,
    top: 0,
    zIndex: 0,
  },
  surface: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 3,
    elevation: 3,
    backgroundColor: "#F4F6F5",
  },
  fallback: {
    zIndex: 4,
    elevation: 4,
  },
  portal: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  uiWrap: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2,
    elevation: 2,
  },
  behind: {
    zIndex: 1,
    elevation: 1,
  },
  ui: {
    flex: 1,
    backgroundColor: "#F4F6F5",
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingBottom: 8,
    backgroundColor: NAVY,
  },
  toolbarButton: {
    minWidth: 72,
    minHeight: 40,
    paddingHorizontal: 10,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  toolbarButtonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
  toolbarTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  toolbarTitle: {
    flexShrink: 1,
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },
});
