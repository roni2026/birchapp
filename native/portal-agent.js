/*
 * BirchStreet portal agent.
 *
 * Injected into the hidden BirchStreet WebView (the real BirchStreet session).
 * It operates BirchStreet the same way a person does in a desktop browser: it
 * clicks the BirchStreet tabs, changes dropdowns, types into the search box,
 * presses the search button, ticks the radio button of a row and presses the
 * toolbar buttons. Every step waits for the iframe that BirchStreet reloads
 * before the next step starts.
 *
 * BirchStreet keeps every tab in its own iframe inside default.jsp. The agent
 * never reloads the whole page, so every tab keeps its state exactly like it
 * does in a browser.
 *
 * Popup windows (Print w/Details, Header Update, Fulfill REQ, Approval Detail,
 * Edit Line ...) open inside the same session as in-app windows with a real
 * window.opener, and are restyled for a phone screen.
 *
 * Keep this file plain ES2018 JavaScript: it runs inside Android System WebView.
 */
(function () {
  "use strict";

  var VERSION = 9;
  var root = window;
  try {
    if (window.top && window.top !== window) root = window.top;
  } catch (error) {}
  if (root.__bsx && root.__bsx.version === VERSION) {
    try {
      root.__bsx.announce();
    } catch (error) {}
    return;
  }
  if (root.__bsx && root.__bsx.dispose) {
    try {
      root.__bsx.dispose();
    } catch (error) {}
  }

  // ---------------------------------------------------------------------------
  // Messaging
  // ---------------------------------------------------------------------------

  function post(type, data) {
    var message = { bsx: 1, type: type };
    if (data) {
      for (var key in data) {
        if (Object.prototype.hasOwnProperty.call(data, key)) message[key] = data[key];
      }
    }
    var text;
    try {
      text = JSON.stringify(message);
    } catch (error) {
      text = JSON.stringify({ bsx: 1, type: "log", level: "error", message: "Unserialisable agent message" });
    }
    try {
      root.ReactNativeWebView.postMessage(text);
    } catch (error) {}
  }

  function log(level, message, detail) {
    post("log", { level: level, message: String(message), detail: detail || null });
  }

  function emit(name, data) {
    var payload = data || {};
    payload.name = name;
    post("event", payload);
  }

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function norm(value) {
    return String(value == null ? "" : value)
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function lower(value) {
    return norm(value).toLowerCase();
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function waitFor(check, timeout, interval, label) {
    var limit = timeout || 15000;
    var every = interval || 100;
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function tick() {
        var value = null;
        try {
          value = check();
        } catch (error) {
          value = null;
        }
        if (value) {
          resolve(value);
          return;
        }
        if (Date.now() - started >= limit) {
          reject(new Error((label || "BirchStreet") + " did not respond in time"));
          return;
        }
        setTimeout(tick, every);
      })();
    });
  }

  function viewOf(element) {
    return (element && element.ownerDocument && element.ownerDocument.defaultView) || root;
  }

  function fire(element, type) {
    var view = viewOf(element);
    var EventCtor = view.Event || Event;
    element.dispatchEvent(new EventCtor(type, { bubbles: true, cancelable: true }));
  }

  // A plain click, the same as a person clicking a button or link.
  function click(element) {
    if (!element) return false;
    try {
      if (element.focus) element.focus({ preventScroll: true });
    } catch (error) {}
    try {
      element.click();
      return true;
    } catch (error) {
      return false;
    }
  }

  // A full pointer sequence for widgets (selectize, AG Grid) that react to
  // mousedown instead of click.
  function mouseClick(element) {
    if (!element) return false;
    var view = viewOf(element);
    var rect = element.getBoundingClientRect();
    var x = rect.left + rect.width / 2;
    var y = rect.top + rect.height / 2;
    ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach(function (type) {
      var pointer = type.indexOf("pointer") === 0;
      var Ctor = pointer && view.PointerEvent ? view.PointerEvent : view.MouseEvent;
      try {
        element.dispatchEvent(
          new Ctor(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: view,
            clientX: x,
            clientY: y,
            button: 0,
            buttons: /down$/.test(type) ? 1 : 0,
            pointerType: "mouse",
            isPrimary: true,
          }),
        );
      } catch (error) {}
    });
    return true;
  }

  function pressKey(element, key, keyCode) {
    if (!element) return;
    var view = viewOf(element);
    ["keydown", "keypress", "keyup"].forEach(function (type) {
      try {
        element.dispatchEvent(
          new view.KeyboardEvent(type, {
            key: key,
            code: key,
            keyCode: keyCode,
            which: keyCode,
            bubbles: true,
            cancelable: true,
          }),
        );
      } catch (error) {}
    });
  }

  // Types into an input the way a person would (value + input/keyup/change).
  function typeInto(input, value) {
    var view = viewOf(input);
    var proto =
      input.tagName === "TEXTAREA"
        ? view.HTMLTextAreaElement && view.HTMLTextAreaElement.prototype
        : view.HTMLInputElement && view.HTMLInputElement.prototype;
    var descriptor = proto && Object.getOwnPropertyDescriptor(proto, "value");
    try {
      input.focus();
    } catch (error) {}
    if (descriptor && descriptor.set) descriptor.set.call(input, String(value));
    else input.value = String(value);
    fire(input, "input");
    fire(input, "keyup");
    fire(input, "change");
  }

  function chooseOption(select, option) {
    select.value = option.value;
    fire(select, "change");
  }

  function isShown(element) {
    if (!element) return false;
    var rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    var style = viewOf(element).getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
  }

  function param(url, name) {
    var match = String(url || "").match(new RegExp("[?&]" + name + "=([^&#]*)", "i"));
    return match ? decodeURIComponent(match[1].replace(/\+/g, " ")) : "";
  }

  // ---------------------------------------------------------------------------
  // Frames
  // ---------------------------------------------------------------------------

  function frameDoc(frame) {
    try {
      return frame.contentDocument || (frame.contentWindow && frame.contentWindow.document) || null;
    } catch (error) {
      return null;
    }
  }

  function allWindows() {
    var seen = [];
    var queue = [root];
    while (queue.length) {
      var win = queue.shift();
      if (seen.indexOf(win) !== -1) continue;
      try {
        void win.document;
      } catch (error) {
        continue;
      }
      seen.push(win);
      var count = 0;
      try {
        count = win.frames.length;
      } catch (error) {
        count = 0;
      }
      for (var i = 0; i < count; i++) {
        try {
          queue.push(win.frames[i]);
        } catch (error) {}
      }
    }
    return seen;
  }

  function allDocuments() {
    return allWindows()
      .map(function (win) {
        try {
          return win.document;
        } catch (error) {
          return null;
        }
      })
      .filter(Boolean);
  }

  function findFrame(name) {
    var docs = allDocuments();
    var selector =
      'iframe[name="' + name + '"],iframe[id="' + name + '"],frame[name="' + name + '"],frame[id="' + name + '"]';
    for (var i = 0; i < docs.length; i++) {
      var element = null;
      try {
        element = docs[i].querySelector(selector);
      } catch (error) {}
      if (element && !element.hasAttribute("data-bsx-popup")) return element;
    }
    return null;
  }

  function homeDoc() {
    // V7home.jsp lives in the EntryScreen frame and holds all the tab iframes.
    var docs = allDocuments();
    for (var i = 0; i < docs.length; i++) {
      try {
        if (docs[i].querySelector('a[id^="tab"].SelectedTab, a[id^="tab"].UnselectedTab')) return docs[i];
      } catch (error) {}
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Login / session detection
  // ---------------------------------------------------------------------------

  function loginDoc() {
    var docs = allDocuments();
    for (var i = 0; i < docs.length; i++) {
      if (docs[i].getElementById("loginID") && docs[i].getElementById("password")) return docs[i];
    }
    return null;
  }

  function welcomeText() {
    var docs = allDocuments();
    for (var i = 0; i < docs.length; i++) {
      var element = docs[i].querySelector(".WelcomeNP");
      if (element && norm(element.textContent)) return norm(element.textContent);
    }
    return "";
  }

  function profile(raw) {
    var match = raw.match(/^\s*(.*?)\s*\[([^\]]+)\]/);
    return { name: norm(match ? match[1] : raw), account: norm(match ? match[2] : "") };
  }

  function pageKind() {
    if (welcomeText()) return "main";
    if (loginDoc()) return "login";
    return "other";
  }

  function loginMessage(doc) {
    var candidates = doc.querySelectorAll(
      "#accorMesg, .error, .Error, .errorMessage, font[color='red'], font[color='#FF0000'], span[style*='color:red'], span[style*='color: red']",
    );
    for (var i = 0; i < candidates.length; i++) {
      var text = norm(candidates[i].textContent);
      if (text && !/caps lock/i.test(text)) return text;
    }
    return "";
  }

  // ---------------------------------------------------------------------------
  // Popup windows inside the same session
  // ---------------------------------------------------------------------------

  var popups = [];
  var popupSeq = 0;

  function popupHostDoc() {
    var entry = null;
    try {
      entry = root.document.querySelector('frame[name="EntryScreen"],frame#EntryScreen,iframe[name="EntryScreen"]');
    } catch (error) {}
    var doc = entry ? frameDoc(entry) : null;
    if (doc && doc.body && doc.body.tagName === "BODY") return doc;
    var home = homeDoc();
    if (home && home.body) return home;
    if (root.document.body && root.document.body.tagName === "BODY") return root.document;
    return null;
  }

  function popupLayer(doc) {
    var layer = doc.getElementById("bsx-popup-layer");
    if (!layer) {
      layer = doc.createElement("div");
      layer.id = "bsx-popup-layer";
      layer.setAttribute(
        "style",
        "position:fixed;left:0;top:0;right:0;bottom:0;width:100%;height:100%;margin:0;padding:0;" +
          "z-index:2147483000;background:#f4f6f5;display:none;overflow:hidden;",
      );
      doc.body.appendChild(layer);
    }
    return layer;
  }

  // While a popup is on screen the BirchStreet logo row is collapsed so the
  // popup can use the whole phone screen.
  function surface(on) {
    try {
      var frameset = root.document.querySelector("frameset#default") || root.document.querySelector("frameset");
      if (!frameset) return;
      if (on) {
        if (frameset.__bsxRows == null) frameset.__bsxRows = frameset.getAttribute("rows") || "";
        if (frameset.__bsxRows) frameset.setAttribute("rows", frameset.__bsxRows.replace(/^[^,]+/, "0"));
      } else if (frameset.__bsxRows != null) {
        frameset.setAttribute("rows", frameset.__bsxRows);
        frameset.__bsxRows = null;
      }
    } catch (error) {}
  }

  function popupForWindow(win) {
    for (var i = 0; i < popups.length; i++) {
      try {
        if (popups[i].iframe.contentWindow === win) return popups[i];
      } catch (error) {}
    }
    return null;
  }

  function popupOwning(win) {
    var current = win;
    for (var depth = 0; current && depth < 8; depth++) {
      var record = popupForWindow(current);
      if (record) return record;
      var parentWin = null;
      try {
        parentWin = current.frameElement ? current.frameElement.ownerDocument.defaultView : null;
      } catch (error) {
        parentWin = null;
      }
      if (!parentWin || parentWin === current) break;
      current = parentWin;
    }
    return null;
  }

  function describePopup(record) {
    return {
      id: record.id,
      name: record.name,
      url: record.url,
      title: record.title,
      kind: record.kind || "",
      loading: !!record.loading,
      depth: popups.indexOf(record),
    };
  }

  function stackPopups() {
    popups.forEach(function (record, index) {
      try {
        record.iframe.style.display = index === popups.length - 1 ? "block" : "none";
      } catch (error) {}
    });
  }

  function absoluteUrl(caller, url) {
    if (!url) return "about:blank";
    try {
      return new caller.URL(String(url), caller.location.href).href;
    } catch (error) {
      try {
        return new URL(String(url), caller.location.href).href;
      } catch (ignored) {
        return String(url);
      }
    }
  }

  function openPopup(caller, url, name, features) {
    var target = name == null ? "" : String(name);
    var lowerTarget = target.toLowerCase();
    var href = absoluteUrl(caller, url);
    if (lowerTarget === "_self") {
      caller.location.href = href;
      return caller;
    }
    if (lowerTarget === "_parent") {
      try {
        caller.parent.location.href = href;
        return caller.parent;
      } catch (error) {}
    }
    if (target && lowerTarget !== "_blank" && lowerTarget !== "_top") {
      for (var i = 0; i < popups.length; i++) {
        if (popups[i].name === target) {
          if (url) navigatePopup(popups[i], href);
          bringToFront(popups[i]);
          return popups[i].iframe.contentWindow;
        }
      }
      var named = findFrame(target);
      if (named) {
        try {
          if (url) named.contentWindow.location.href = href;
          return named.contentWindow;
        } catch (error) {}
      }
    }
    var doc = popupHostDoc();
    if (!doc) {
      log("error", "BirchStreet tried to open a window but no host was found", { url: href });
      return null;
    }
    popupSeq += 1;
    var owner = popupOwning(caller);
    var record = {
      id: "p" + popupSeq,
      name: target && lowerTarget !== "_blank" && lowerTarget !== "_top" ? target : "bsxpop" + popupSeq,
      opener: caller,
      url: href,
      title: "",
      kind: "",
      loading: href !== "about:blank",
      lastDoc: null,
      enhancedDoc: null,
      parentId: owner ? owner.id : null,
      features: features ? String(features) : "",
      timer: null,
    };
    var frame = doc.createElement("iframe");
    frame.name = record.name;
    frame.id = "bsx-" + record.id;
    frame.setAttribute("data-bsx-popup", record.id);
    frame.setAttribute(
      "style",
      "position:absolute;left:0;top:0;width:100%;height:100%;border:0;margin:0;padding:0;background:#ffffff;",
    );
    record.iframe = frame;
    popups.push(record);
    var layer = popupLayer(doc);
    layer.style.display = "block";
    layer.appendChild(frame);
    patchPopupWindow(record);
    if (href !== "about:blank") {
      try {
        frame.contentWindow.location.replace(href);
      } catch (error) {
        frame.src = href;
      }
    }
    stackPopups();
    surface(true);
    watchPopup(record);
    emit("popup-open", { popup: describePopup(record), count: popups.length });
    return frame.contentWindow;
  }

  function navigatePopup(record, href) {
    try {
      record.iframe.contentWindow.location.href = href;
    } catch (error) {
      record.iframe.src = href;
    }
    record.url = href;
    record.loading = true;
  }

  function bringToFront(record) {
    var index = popups.indexOf(record);
    if (index === -1 || index === popups.length - 1) return;
    popups.splice(index, 1);
    popups.push(record);
    stackPopups();
    emit("popup-front", { popup: describePopup(record), count: popups.length });
  }

  function closePopup(id, reason) {
    var record = null;
    for (var i = 0; i < popups.length; i++) if (popups[i].id === id) record = popups[i];
    if (!record) return;
    popups
      .filter(function (child) {
        return child.parentId === id;
      })
      .forEach(function (child) {
        closePopup(child.id, "parent closed");
      });
    var index = popups.indexOf(record);
    if (index !== -1) popups.splice(index, 1);
    if (record.timer) clearInterval(record.timer);
    var frame = record.iframe;
    // Remove asynchronously: the popup's own script may still be running.
    setTimeout(function () {
      try {
        frame.parentNode.removeChild(frame);
      } catch (error) {}
    }, 0);
    stackPopups();
    if (!popups.length) {
      var doc = popupHostDoc();
      var layer = doc && doc.getElementById("bsx-popup-layer");
      if (layer) layer.style.display = "none";
      surface(false);
    }
    emit("popup-close", {
      id: id,
      reason: reason || "",
      count: popups.length,
      top: popups.length ? describePopup(popups[popups.length - 1]) : null,
    });
  }

  function patchPopupWindow(record) {
    var win = null;
    try {
      win = record.iframe.contentWindow;
      void win.document;
    } catch (error) {
      return;
    }
    if (!win || win.__bsxPopupPatched) return;
    try {
      win.__bsxPopupPatched = true;
      // A real popup window has window.opener and parent === window.
      win.opener = record.opener;
      win.parent = win;
      win.close = function () {
        closePopup(record.id, "window.close");
      };
      win.focus = function () {};
      win.blur = function () {};
      win.moveTo = win.moveBy = win.resizeTo = win.resizeBy = function () {};
      win.print = function () {
        emit("print-request", { popup: describePopup(record) });
      };
    } catch (error) {}
    patchWindow(win);
  }

  function popupTitle(doc) {
    var heading = "";
    try {
      var bold = doc.querySelector("td[align=center] b, td[align=center] font b, h1, h2");
      heading = bold ? norm(bold.textContent) : "";
    } catch (error) {}
    var title = norm(doc.title);
    var number = "";
    try {
      var text = norm(doc.body ? doc.body.textContent : "").slice(0, 4000);
      var match = text.match(/\b(REQ|PO)-[A-Z]{2,5}-\d{6,}\b/);
      number = match ? match[0] : "";
    } catch (error) {}
    var base = title || heading || "BirchStreet";
    if (/^requisition$/i.test(heading) || /^purchase order$/i.test(heading)) {
      base = heading.charAt(0) + heading.slice(1).toLowerCase();
    }
    if (number && base.indexOf(number) === -1) base = number + " · " + base;
    return base.charAt(0).toUpperCase() + base.slice(1);
  }

  function watchPopup(record) {
    if (record.timer) return;
    record.timer = setInterval(function () {
      if (popups.indexOf(record) === -1) {
        clearInterval(record.timer);
        return;
      }
      var doc = null;
      try {
        doc = record.iframe.contentWindow.document;
      } catch (error) {
        return;
      }
      if (!doc) return;
      patchPopupWindow(record);
      if (doc !== record.lastDoc) {
        record.lastDoc = doc;
        record.enhancedDoc = null;
        var url = "";
        try {
          url = String(doc.location.href);
        } catch (error) {}
        if (url && url !== "about:blank") {
          // Always report "ready" for every new document, even if it loaded
          // before this watcher saw it.
          record.loading = true;
          record.url = url;
          emit("popup-loading", { popup: describePopup(record) });
        }
      }
      if (doc.body && record.enhancedDoc !== doc && doc.readyState !== "loading") {
        record.enhancedDoc = doc;
        try {
          record.kind = mobilizePopup(doc);
        } catch (error) {
          log("warn", "Could not adapt a popup for the phone: " + error.message);
        }
      }
      if (record.loading && doc.readyState === "complete") {
        record.loading = false;
        try {
          record.kind = mobilizePopup(doc);
        } catch (error) {}
        record.title = popupTitle(doc);
        emit("popup-ready", { popup: describePopup(record), count: popups.length });
      }
    }, 40);
  }

  function retargetForm(win, form) {
    if (!form || form.tagName !== "FORM") return;
    var target = form.getAttribute("target") || "";
    if (!target || /^_(self|parent)$/i.test(target)) return;
    if (!/^_(blank|top)$/i.test(target)) {
      for (var i = 0; i < popups.length; i++) if (popups[i].name === target) return;
      if (findFrame(target)) return;
    }
    var popupWin = openPopup(win, "", /^_(blank|top)$/i.test(target) ? "" : target);
    var record = popupForWindow(popupWin);
    if (record) form.setAttribute("target", record.name);
  }

  function patchWindow(win) {
    try {
      if (!win.__bsxOpen || win.open !== win.__bsxOpen) {
        var open = function (url, name, features) {
          return openPopup(win, url, name, features);
        };
        win.__bsxOpen = open;
        win.open = open;
      }
      var doc = win.document;
      if (doc && !doc.__bsxHooked) {
        doc.__bsxHooked = true;
        doc.addEventListener(
          "submit",
          function (event) {
            retargetForm(win, event.target);
          },
          true,
        );
        doc.addEventListener(
          "click",
          function (event) {
            var link = event.target && event.target.closest ? event.target.closest("a[target]") : null;
            if (!link) return;
            var target = link.getAttribute("target") || "";
            var href = link.getAttribute("href") || "";
            if (!href || /^javascript:/i.test(href) || /^#/.test(href)) return;
            if (/^_(self|parent)$/i.test(target)) return;
            if (!/^_(blank|top)$/i.test(target) && findFrame(target)) return;
            event.preventDefault();
            openPopup(win, href, /^_(blank|top)$/i.test(target) ? "" : target);
          },
          true,
        );
      }
      var formProto = win.HTMLFormElement && win.HTMLFormElement.prototype;
      if (formProto && !formProto.__bsxSubmit) {
        var original = formProto.submit;
        formProto.__bsxSubmit = original;
        formProto.submit = function () {
          retargetForm(win, this);
          return original.apply(this, arguments);
        };
      }
    } catch (error) {}
  }

  function patchAllWindows() {
    allWindows().forEach(patchWindow);
    try {
      if (!root.__bsxCloseWrapped) {
        root.__bsxCloseWrapped = true;
        root.close = function () {
          if (popups.length) closePopup(popups[popups.length - 1].id, "top.close");
        };
      }
    } catch (error) {}
  }

  // ---------------------------------------------------------------------------
  // Phone layout for BirchStreet popup windows
  // ---------------------------------------------------------------------------

  var MOBILE_CSS = [
    "html{-webkit-text-size-adjust:100%!important;background:#f4f6f5!important}",
    "body{margin:0!important;padding:14px 12px 56px!important;background:#f4f6f5!important;color:#172534!important;",
    "font:15px/1.45 Roboto,'Segoe UI',Arial,sans-serif!important;min-width:0!important;width:auto!important;",
    "height:auto!important;overflow:auto!important;position:static!important}",
    "body *{max-width:100%;box-sizing:border-box}",
    "font{font-size:inherit!important;font-family:inherit!important}",
    "td,th{word-break:normal;overflow-wrap:break-word;vertical-align:top}",
    "hr{border:0!important;border-top:1px solid #dfe5e8!important;height:0!important;margin:10px 0!important}",
    "a{color:#0b6f66}",
    "input[type=text],input[type=password],input[type=number],input[type=date],input:not([type]),select,textarea{",
    "font-size:16px!important;min-height:42px!important;padding:6px 10px!important;border:1px solid #cdd6db!important;",
    "border-radius:10px!important;background:#fff!important;color:#172534!important;width:100%!important;max-width:100%!important}",
    "input[disabled],select[disabled],input.Disabled{background:#eef2f3!important;color:#5d6b75!important}",
    "input[type=checkbox],input[type=radio]{width:22px!important;height:22px!important;margin:6px!important;accent-color:#0b6f66}",
    "button,input[type=button],input[type=submit],input[type=reset]{min-height:42px!important;padding:8px 14px!important;",
    "margin:4px!important;border-radius:11px!important;border:1px solid #d3dbe0!important;background:#fff!important;",
    "color:#0d1a2d!important;font:700 14px/1.2 Roboto,Arial,sans-serif!important;width:auto!important;height:auto!important;",
    "box-shadow:0 1px 2px rgba(13,26,45,.08)!important;text-shadow:none!important}",
    "img[src*='calendar.gif'],img[src*='zoom.gif'],img[src*='QuickView']{width:30px!important;height:30px!important;padding:5px!important;vertical-align:middle}",
    ".bsx-toolbar{position:sticky!important;top:-14px!important;z-index:50!important;display:flex!important;flex-wrap:nowrap!important;",
    "gap:4px;align-items:center;overflow-x:auto!important;margin:-14px -12px 12px!important;padding:8px!important;background:#f4f6f5!important;",
    "border-bottom:1px solid #dfe5e8!important;left:auto!important;width:auto!important;height:auto!important;max-width:none!important;",
    "scrollbar-width:none}",
    ".bsx-toolbar::-webkit-scrollbar{display:none}",
    ".bsx-toolbar table,.bsx-toolbar tbody,.bsx-toolbar tr,.bsx-toolbar td{display:contents!important}",
    ".bsx-toolbar br{display:none}",
    ".bsx-toolbar button,.bsx-toolbar input[type=button],.bsx-toolbar input[type=submit]{flex:0 0 auto!important;white-space:nowrap}",
    ".bsx-card{display:block!important;background:#fff!important;border:1px solid #e1e7ea!important;border-radius:18px!important;",
    "padding:14px!important;margin:0 0 12px!important;box-shadow:0 1px 3px rgba(13,26,45,.05)}",
    ".bsx-doc table.bsx-stack,.bsx-doc table.bsx-stack>tbody,.bsx-doc table.bsx-stack>tbody>tr,",
    ".bsx-doc table.bsx-stack>tbody>tr>td,.bsx-doc table.bsx-stack>tr>td{display:block!important;width:auto!important}",
    ".bsx-doc table.bsx-stack>tbody>tr>td{padding:4px 0!important}",
    ".bsx-doc table.bsx-kv{width:100%!important;border-collapse:collapse}",
    ".bsx-doc table.bsx-kv td{padding:3px 4px!important}",
    ".bsx-doc table.bsx-kv tr>td:first-child{width:42%;color:#5d6b75}",
    ".bsx-items{display:grid;gap:10px;margin:8px 0 12px}",
    ".bsx-item{background:#f7f9f9;border:1px solid #e1e7ea;border-radius:14px;padding:12px}",
    ".bsx-item-top{display:flex;justify-content:space-between;gap:8px;color:#6b7a85;font-size:12px;font-weight:700}",
    ".bsx-item h4{margin:4px 0 2px!important;font-size:15px!important;line-height:1.3}",
    ".bsx-item p{margin:0;color:#5d6b75;font-size:13px}",
    ".bsx-item dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:10px 0 0}",
    ".bsx-item dl div{min-width:0}",
    ".bsx-item dt{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#7a8893;margin:0}",
    ".bsx-item dd{margin:0;font-weight:700;font-size:14px}",
    ".bsx-links{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}",
    ".bsx-links a{display:inline-flex;align-items:center;min-height:36px;padding:6px 12px;border-radius:10px;background:#e3f2ef;",
    "color:#0b6f66!important;font-weight:700;text-decoration:none!important}",
    ".bsx-links a u{text-decoration:none}",
    ".bsx-totals{display:grid;gap:4px;margin:4px 0 12px;padding:12px;border-radius:14px;background:#0d1a2d;color:#fff}",
    ".bsx-totals div{display:flex;justify-content:space-between;gap:12px;font-size:14px}",
    ".bsx-totals div:last-child{font-weight:800;font-size:16px;border-top:1px solid #ffffff2b;padding-top:6px;margin-top:2px}",
    ".bsx-rows{display:grid;gap:8px;margin:8px 0 12px}",
    ".bsx-row{background:#f7f9f9;border:1px solid #e1e7ea;border-radius:14px;padding:10px 12px;display:grid;",
    "grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:2px 10px;font-size:13px}",
    ".bsx-row span:nth-child(odd){color:#6b7a85}",
    ".bsx-row span:nth-child(even){font-weight:700;text-align:right}",
    ".bsx-scroll{overflow-x:auto!important;-webkit-overflow-scrolling:touch;max-width:100%!important;margin:0 0 12px;",
    "border:1px solid #e1e7ea;border-radius:14px;background:#fff}",
    ".bsx-scroll>table{width:auto!important;max-width:none!important;min-width:100%!important;border-collapse:collapse!important}",
    ".bsx-scroll>table td,.bsx-scroll>table th{white-space:nowrap;padding:8px 10px!important;border-bottom:1px solid #edf1f3;font-size:14px}",
    ".bsx-scroll>table th,.bsx-scroll>table .navColHead,.bsx-scroll>table .navColHeadC,.bsx-scroll>table .navColHeadR{",
    "background:#0d1a2d!important;color:#fff!important;position:sticky;top:0;font-size:12px!important}",
    ".bsx-scroll>table input[type=text]{min-width:84px;width:84px!important}",
    ".bsx-form table,.bsx-form tbody{display:block!important;width:100%!important}",
    ".bsx-form tr{display:flex!important;flex-wrap:wrap;align-items:center;gap:2px 6px;padding:2px 0}",
    ".bsx-form tr[style*='display:none'],.bsx-form tr[style*='display: none'],.bsx-form table[style*='display: none'],",
    ".bsx-form table[style*='display:none']{display:none!important}",
    ".bsx-form td{display:block!important;width:auto!important;flex:0 0 auto;padding:0!important;text-align:left!important}",
    ".bsx-form td.Captions,.bsx-form td.bsx-label{flex:1 0 100%;padding:10px 2px 2px!important;font-weight:700!important;",
    "color:#41505c!important;font-size:13px!important}",
    ".bsx-form td:has(input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button])),",
    ".bsx-form td:has(select),.bsx-form td:has(textarea){flex:1 1 180px!important;min-width:0}",
    ".bsx-form img.Flag,.bsx-form img[src*='empty.gif']{display:none!important}",
    ".bsx-flow td{display:inline-block!important;width:auto!important;padding:2px 10px 2px 0!important;white-space:normal}",
    ".bsx-flow td.CellHD:empty,.bsx-flow td[width='20']{display:none!important}",
    ".bsx-abs{position:relative!important;left:auto!important;top:auto!important;right:auto!important;width:auto!important;",
    "height:auto!important;max-height:none!important;overflow:visible!important}",
    ".ui-dialog{left:2vw!important;width:96vw!important;max-width:96vw!important}",
    "#overlay{background-size:48px!important}",
    "@media print{.bsx-toolbar{display:none!important}}",
  ].join("");

  function addStyle(doc, id, css) {
    if (doc.getElementById(id)) return;
    var style = doc.createElement("style");
    style.id = id;
    style.textContent = css;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function el(doc, tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function ownRows(table) {
    return Array.prototype.filter.call(table.rows, function (row) {
      return row.closest("table") === table;
    });
  }

  // REQ / PO documents: the line items table becomes one card per item.
  function lineItemsToCards(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("table"), function (table) {
      if (table.__bsxDone) return;
      var rows = ownRows(table);
      var headIndex = -1;
      var labels = [];
      for (var r = 0; r < Math.min(rows.length, 4); r++) {
        var texts = Array.prototype.map.call(rows[r].cells, function (cell) {
          return norm(cell.textContent);
        });
        var hasQty = texts.some(function (text) {
          return /^qty$/i.test(text);
        });
        var hasMoney = texts.some(function (text) {
          return /^(price|extension)$/i.test(text);
        });
        if (hasQty && hasMoney && rows[r].querySelector("b")) {
          headIndex = r;
          labels = texts;
          break;
        }
      }
      if (headIndex === -1) return;
      table.__bsxDone = true;
      function idx(pattern) {
        for (var i = 0; i < labels.length; i++) if (pattern.test(labels[i])) return i;
        return -1;
      }
      var col = {
        line: idx(/^#$/),
        part: idx(/^(part\s*#|item\s*sku|sku)$/i),
        product: idx(/^product$/i),
        desc: idx(/^product\s*desc/i),
        pack: idx(/^pack/i),
        qty: idx(/^qty$/i),
        uom: idx(/^uom$/i),
        price: idx(/^price$/i),
        ext: idx(/^extension$/i),
      };
      var list = el(doc, "div", "bsx-items");
      var totals = el(doc, "div", "bsx-totals");
      var current = null;
      function cellOf(row, index) {
        return index >= 0 && row.cells[index] ? norm(row.cells[index].textContent) : "";
      }
      function field(dl, label, value) {
        if (!value) return;
        var pair = el(doc, "div", "");
        pair.appendChild(el(doc, "dt", "", label));
        pair.appendChild(el(doc, "dd", "", value));
        dl.appendChild(pair);
      }
      for (var i = headIndex + 1; i < rows.length; i++) {
        var row = rows[i];
        var first = cellOf(row, 0);
        var links = row.querySelectorAll("a[onclick], a[href]");
        if (/^\d{1,4}$/.test(first) && row.cells.length >= Math.min(labels.length, 5)) {
          current = el(doc, "div", "bsx-item");
          var top = el(doc, "div", "bsx-item-top");
          top.appendChild(el(doc, "span", "", "Line " + first));
          top.appendChild(el(doc, "span", "", cellOf(row, col.part)));
          current.appendChild(top);
          var product = cellOf(row, col.product) || cellOf(row, col.desc);
          current.appendChild(el(doc, "h4", "", product));
          var desc = cellOf(row, col.desc);
          if (desc && desc !== product) current.appendChild(el(doc, "p", "", desc));
          var dl = el(doc, "dl", "");
          field(dl, "Qty", [cellOf(row, col.qty), cellOf(row, col.uom)].filter(Boolean).join(" "));
          field(dl, "Price", cellOf(row, col.price));
          field(dl, "Extension", cellOf(row, col.ext));
          var pack = cellOf(row, col.pack);
          if (pack && pack !== "/") field(dl, "Pack / size", pack);
          current.appendChild(dl);
          list.appendChild(current);
        }
        if (current && links.length) {
          var box = current.querySelector(".bsx-links") || current.appendChild(el(doc, "div", "bsx-links"));
          Array.prototype.forEach.call(links, function (link) {
            box.appendChild(link);
          });
        }
        var label = row.querySelector("b");
        var labelText = label ? norm(label.textContent) : "";
        if (/(sub\s*total|freight|tax|discount|total)/i.test(labelText) && !/^\d/.test(first)) {
          var values = Array.prototype.map
            .call(row.cells, function (cell) {
              return norm(cell.textContent);
            })
            .filter(Boolean);
          var value = values.length ? values[values.length - 1] : "";
          if (value && value !== labelText) {
            var line = el(doc, "div", "");
            line.appendChild(el(doc, "span", "", labelText.replace(/:$/, "")));
            line.appendChild(el(doc, "span", "", value));
            totals.appendChild(line);
          }
        }
      }
      if (!list.children.length) return;
      table.parentNode.insertBefore(list, table);
      if (totals.children.length) table.parentNode.insertBefore(totals, table);
      table.style.display = "none";
    });
  }

  // Budget / approval routing tables inside documents become small cards.
  function dataTablesToRows(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("table.NavList"), function (table) {
      if (table.__bsxDone) return;
      var rows = ownRows(table);
      if (rows.length < 2) return;
      var head = rows[0];
      var labels = Array.prototype.map.call(head.cells, function (cell) {
        return { text: norm(cell.textContent), hidden: /display\s*:\s*none/i.test(cell.getAttribute("style") || "") };
      });
      if (!labels.some(function (label) {
        return label.text;
      })) return;
      table.__bsxDone = true;
      var list = el(doc, "div", "bsx-rows");
      for (var i = 1; i < rows.length; i++) {
        var card = el(doc, "div", "bsx-row");
        Array.prototype.forEach.call(rows[i].cells, function (cell, index) {
          var label = labels[index];
          var text = norm(cell.textContent);
          if (!label || label.hidden || !label.text || !text) return;
          if (/display\s*:\s*none/i.test(cell.getAttribute("style") || "")) return;
          card.appendChild(el(doc, "span", "", label.text));
          card.appendChild(el(doc, "span", "", text));
        });
        if (card.children.length) list.appendChild(card);
      }
      if (!list.children.length) return;
      table.parentNode.insertBefore(list, table);
      table.style.display = "none";
    });
  }

  function classifyDocTables(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("table"), function (table) {
      if (table.__bsxDone || table.style.display === "none") return;
      if (table.closest(".bsx-toolbar")) return;
      var rows = ownRows(table);
      if (!rows.length) return;
      var nested = !!table.querySelector("table");
      var maxCells = 0;
      var kv = !nested;
      rows.forEach(function (row) {
        var cells = Array.prototype.filter.call(row.cells, function (cell) {
          return norm(cell.textContent) || cell.querySelector("input,select,img");
        });
        maxCells = Math.max(maxCells, row.cells.length);
        if (cells.length > 3) kv = false;
        if (cells.length >= 2 && norm(cells[0].textContent).length > 34) kv = false;
      });
      if (kv && maxCells >= 2 && maxCells <= 3) table.classList.add("bsx-kv");
      else if (nested || maxCells >= 2) table.classList.add("bsx-stack");
    });
  }

  function wrapWideTables(doc, force) {
    var width = doc.documentElement.clientWidth || 360;
    Array.prototype.forEach.call(doc.querySelectorAll("table"), function (table) {
      if (table.__bsxDone || table.closest(".bsx-scroll") || table.closest(".bsx-form")) return;
      if (table.style.display === "none") return;
      var rows = ownRows(table);
      var dataLike =
        /NavList/.test(table.className) ||
        table.id === "dataTable" ||
        (rows.length > 1 && rows[0] && rows[0].cells.length >= 5 && !table.querySelector("table"));
      if (!dataLike) return;
      if (!force && table.scrollWidth <= width + 4) return;
      table.__bsxDone = true;
      var wrapper = doc.createElement("div");
      wrapper.className = "bsx-scroll";
      table.parentNode.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    });
  }

  function unAbsolute(doc) {
    ["toolDiv", "toolDiv0", "mainDiv", "div1", "div2", "div3", "MainTable", "buttonID"].forEach(function (id) {
      var element = doc.getElementById(id);
      if (element) element.classList.add("bsx-abs");
    });
    Array.prototype.forEach.call(doc.querySelectorAll("body > div, body > form > div, form > div[id]"), function (element) {
      if (/ui-dialog|ui-widget-overlay/.test(element.className)) return;
      if (/^(dialog|confirmDialog|overlay|reqdeliveryschedule|bsx-probe)$/i.test(element.id)) return;
      var style = element.getAttribute("style") || "";
      if (/position\s*:\s*absolute/i.test(style) && !/visibility\s*:\s*hidden|display\s*:\s*none/i.test(style)) {
        element.classList.add("bsx-abs");
      }
    });
  }

  function toolbarize(doc) {
    if (doc.querySelector(".bsx-toolbar")) return;
    var candidates = [
      doc.querySelector("body > .noprint"),
      doc.querySelector(".noprint"),
      doc.getElementById("toolDiv"),
      doc.getElementById("buttonID"),
    ];
    for (var i = 0; i < candidates.length; i++) {
      var bar = candidates[i];
      if (bar && bar.querySelectorAll("button,input[type=button],input[type=submit]").length) {
        bar.classList.add("bsx-toolbar");
        return;
      }
    }
  }

  // Header blocks made of label/value cells (Fulfill list) flow like text.
  function flowInfoTables(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("table"), function (table) {
      if (table.__bsxDone || table.id === "dataTable" || /NavList/.test(table.className)) return;
      if (table.querySelector("table")) return;
      if (table.querySelector("td.CellHD, td.CellHeader, td.CellHD1")) table.classList.add("bsx-flow");
    });
  }

  function formify(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll("form"), function (form) {
      if (form.querySelectorAll("td.Captions, td[id^='cap_FIELD']").length >= 2) {
        form.classList.add("bsx-form");
        Array.prototype.forEach.call(form.querySelectorAll("td[id^='cap_FIELD']"), function (cell) {
          cell.classList.add("bsx-label");
        });
      }
    });
    Array.prototype.forEach.call(doc.querySelectorAll("table"), function (table) {
      if (table.closest(".bsx-form") || table.closest(".bsx-scroll")) return;
      var rows = ownRows(table);
      if (!rows.length) return;
      var formRows = 0;
      rows.forEach(function (row) {
        if (row.cells.length === 2 && row.cells[1].querySelector("input:not([type=hidden]),select,textarea")) formRows++;
      });
      if (formRows >= 2 && formRows >= rows.length / 2) {
        table.classList.add("bsx-form");
        rows.forEach(function (row) {
          if (row.cells.length === 2) {
            row.cells[0].classList.add("bsx-label");
            row.cells[1].classList.add("bsx-field");
          }
        });
      }
    });
  }

  function cardify(doc) {
    var outer = doc.querySelector("body > table[border='1'], body > table[width][border]");
    if (outer && !outer.classList.contains("bsx-card")) {
      outer.classList.add("bsx-card");
      outer.removeAttribute("border");
      outer.removeAttribute("width");
    }
  }

  function mobilizePopup(doc) {
    if (!doc || !doc.body) return "";
    var head = doc.head || doc.documentElement;
    if (head && !doc.querySelector('meta[name="viewport"]')) {
      var meta = doc.createElement("meta");
      meta.name = "viewport";
      meta.content = "width=device-width, initial-scale=1";
      head.appendChild(meta);
    }
    addStyle(doc, "bsx-mobile-css", MOBILE_CSS);
    var kind = "page";
    if (doc.getElementById("doccycle") || doc.querySelector("form[name=doclife]")) kind = "document";
    else if (doc.getElementById("dataTable") && doc.getElementById("REQFullFill")) kind = "fulfill-list";
    else if (doc.getElementById("okclick") && doc.getElementById("Cancelclick")) kind = "form";
    else if (doc.querySelector("td[id^='cap_FIELD']")) kind = "form";
    unAbsolute(doc);
    toolbarize(doc);
    if (kind === "document") {
      doc.body.classList.add("bsx-doc");
      cardify(doc);
      lineItemsToCards(doc);
      dataTablesToRows(doc);
      classifyDocTables(doc);
    } else {
      formify(doc);
      flowInfoTables(doc);
      wrapWideTables(doc, kind === "fulfill-list");
    }
    return kind;
  }

  // ---------------------------------------------------------------------------
  // BirchStreet tabs
  // ---------------------------------------------------------------------------

  var TABS = {
    req: { label: "REQ", frame: "genReq", type: "list" },
    po: { label: "PO", frame: "buyerPO", type: "list" },
    approvals: { label: "Approvals", frame: "cartframe", type: "list" },
    inbox: { label: "In Box", frame: "inbox2frame", type: "list" },
    itemList: { label: "Item List", frame: "immItemListTab", type: "list" },
    inventory: { label: "Inventory", frame: "IpnOGTab", type: "grid" },
    orderSheet: { label: "Order Sheet", frame: "OrderSheetTab", type: "grid" },
  };

  function tabInfo(key) {
    var info = TABS[key];
    if (!info) throw new Error("Unknown BirchStreet section: " + key);
    return info;
  }

  function tabFrame(info) {
    var home = homeDoc();
    var frame = home ? home.querySelector('iframe[name="' + info.frame + '"],iframe[id="' + info.frame + '"]') : null;
    return frame || findFrame(info.frame);
  }

  function tabAnchor(info) {
    var home = homeDoc();
    if (!home) return null;
    // The tab number matches the div that holds the tab's iframe (tab21 -> div21).
    var frame = tabFrame(info);
    var container = frame ? frame.closest('div[id^="div"]') : null;
    var number = container ? container.id.replace(/^div/, "") : "";
    var anchor = number ? home.getElementById("tab" + number) : null;
    if (anchor) return anchor;
    var anchors = home.querySelectorAll('a[id^="tab"]');
    for (var i = 0; i < anchors.length; i++) {
      var style = anchors[i].getAttribute("style") || "";
      if (lower(anchors[i].textContent) === lower(info.label) && !/display\s*:\s*none/i.test(style)) return anchors[i];
    }
    return null;
  }

  function tabIsActive(info) {
    var anchor = tabAnchor(info);
    var frame = tabFrame(info);
    var container = frame ? frame.closest('div[id^="div"]') : null;
    var shown = container ? !/display\s*:\s*none/i.test(container.getAttribute("style") || "") : false;
    return !!(anchor && /SelectedTab/.test(anchor.className) && shown);
  }

  function overlayBusy(doc) {
    var overlay = doc.getElementById("overlay");
    if (overlay && /display\s*:\s*block/i.test(overlay.getAttribute("style") || "")) return true;
    var loader = doc.querySelector(".loader");
    if (loader && /display\s*:\s*block/i.test(loader.getAttribute("style") || "")) return true;
    return false;
  }

  function isListReady(doc) {
    return !!(
      doc &&
      doc.readyState === "complete" &&
      (doc.getElementById("PageInfo") || doc.querySelector("table.NavList")) &&
      !overlayBusy(doc)
    );
  }

  function isGridReady(doc) {
    return !!(doc && doc.readyState === "complete" && doc.querySelector("#myGrid .ag-root, #myGrid .ag-root-wrapper, .ag-root-wrapper"));
  }

  async function openTab(key, step) {
    var info = tabInfo(key);
    await waitFor(homeDoc, 30000, 200, "The BirchStreet home page");
    var anchor = await waitFor(
      function () {
        return tabAnchor(info);
      },
      15000,
      200,
      "The " + info.label + " tab",
    );
    if (!tabIsActive(info)) {
      if (step) step("Opening the BirchStreet " + info.label + " tab…");
      patchAllWindows();
      click(anchor);
      await waitFor(
        function () {
          return tabIsActive(info);
        },
        8000,
        120,
        "The " + info.label + " tab",
      ).catch(function () {
        mouseClick(anchor);
        return waitFor(
          function () {
            return tabIsActive(info);
          },
          8000,
          120,
          "The " + info.label + " tab",
        );
      });
    }
    var frame = await waitFor(
      function () {
        return tabFrame(info);
      },
      15000,
      150,
      "The " + info.label + " frame",
    );
    if (step) step("Waiting for BirchStreet to load " + info.label + "…");
    await waitFor(
      function () {
        var doc = frameDoc(frame);
        if (!doc || /about:blank/.test(String(doc.location && doc.location.href))) return false;
        return info.type === "grid" ? isGridReady(doc) : isListReady(doc);
      },
      90000,
      200,
      "BirchStreet " + info.label,
    );
    patchAllWindows();
    return { info: info, frame: frame };
  }

  // ---------------------------------------------------------------------------
  // NavList pages (REQ, PO, Approvals, Item List)
  // ---------------------------------------------------------------------------

  function cellText(cell) {
    return norm(cell.textContent);
  }

  function cellLines(cell) {
    if (!cell.querySelector("br")) return null;
    var lines = [];
    var current = "";
    Array.prototype.forEach.call(cell.childNodes, function walk(node) {
      if (node.nodeType === 3) current += node.textContent;
      else if (node.nodeType === 1 && node.tagName === "BR") {
        lines.push(norm(current));
        current = "";
      } else if (node.nodeType === 1) Array.prototype.forEach.call(node.childNodes, walk);
    });
    lines.push(norm(current));
    return lines.filter(Boolean);
  }

  function listTable(doc) {
    return doc.querySelector("#NavListDiv table.NavList") || doc.querySelector("table.NavList");
  }

  function navRows(table) {
    if (!table || !table.tBodies[0]) return [];
    return Array.prototype.filter.call(table.tBodies[0].rows, function (row) {
      return /NavRow/.test(row.className) || /^row\d+$/.test(row.id || "");
    });
  }

  function optionList(select) {
    if (!select) return [];
    return Array.prototype.filter
      .call(select.options, function (option) {
        return !/display\s*:\s*none/i.test(option.getAttribute("style") || "");
      })
      .map(function (option) {
        return { value: String(option.value), label: norm(option.text) };
      });
  }

  function selectedOption(select) {
    if (!select || select.selectedIndex < 0) return null;
    var option = select.options[select.selectedIndex];
    return option ? { value: String(option.value), label: norm(option.text) } : null;
  }

  function pageInfo(doc) {
    var element = doc.getElementById("PageInfo");
    var text = element ? norm(element.textContent) : "";
    var match = text.match(/Page\s+(\d+)\s+of\s+(\d+)(?:\s*\/\s*Rows\s+(\d+)\s*-\s*(\d+)\s+of\s+(\d+))?/i);
    return {
      text: text,
      current: match ? Number(match[1]) : 1,
      total: match ? Number(match[2]) : 1,
      from: match && match[3] ? Number(match[3]) : 0,
      to: match && match[4] ? Number(match[4]) : 0,
      count: match && match[5] ? Number(match[5]) : 0,
    };
  }

  // When "Status" is picked, BirchStreet swaps the search box for a dropdown.
  function searchListMode(doc) {
    var list = doc.getElementById("SearchList");
    if (!list) return false;
    var cell = list.closest("td");
    if (cell && /visibility\s*:\s*hidden|display\s*:\s*none/i.test(cell.getAttribute("style") || "")) return false;
    return (
      optionList(list).filter(function (option) {
        return option.value !== "nothing";
      }).length > 0
    );
  }

  function listButtons(doc) {
    var buttons = [];
    function add(element, group) {
      var label = norm(element.textContent || element.value);
      if (!label) return;
      for (var i = 0; i < buttons.length; i++) if (buttons[i].label === label) return;
      buttons.push({ id: element.id || "", label: label, group: group, disabled: !!element.disabled });
    }
    Array.prototype.forEach.call(doc.querySelectorAll("#toolDiv button, #toolDiv input[type=button]"), function (element) {
      add(element, "Toolbar");
    });
    Array.prototype.forEach.call(doc.querySelectorAll("#fpDropDownMenu > li"), function (item) {
      var link = item.querySelector(".top_link");
      var group = norm(link ? link.textContent : "").replace(/[▼\s]+$/, "") || "More";
      Array.prototype.forEach.call(item.querySelectorAll("ul.sub button"), function (element) {
        add(element, group);
      });
    });
    return buttons;
  }

  function listType(doc) {
    var input = doc.getElementById("ListType");
    return (input && input.value) || param(doc.location.href, "ListType") || "";
  }

  function keyColumn(columns, type) {
    var preferred = {
      REQ: "REQ_NUMBER",
      BUYER_PO: "PO_NUMBER",
      APPROVAL: "DOCUMENT_NUMBER",
      MAILBOX: "DOCUMENT_NUMBER",
      IMM_ITEM_LIST: "SUPER_SKU_CODE",
    }[type];
    var keys = columns.map(function (column) {
      return column.key;
    });
    if (preferred && keys.indexOf(preferred) !== -1) return preferred;
    for (var i = 0; i < columns.length; i++) {
      if (!columns[i].hidden && /(_NUMBER|SKU_CODE)$/.test(columns[i].key)) return columns[i].key;
    }
    return "";
  }

  function readList(doc) {
    var table = listTable(doc);
    var columns = [];
    var rows = [];
    if (table) {
      var headRow = table.tHead && table.tHead.rows[0];
      if (headRow) {
        // Header cells and row cells line up one to one, so cells without an
        // id (REQ date, Dept name, PO date ...) are read by position.
        columns = Array.prototype.map.call(headRow.cells, function (cell, index) {
          var key = String(cell.id || "").replace(/_TH$/, "");
          return {
            index: index,
            key: key || "c" + index,
            label: cellText(cell),
            hidden: /display\s*:\s*none/i.test(cell.getAttribute("style") || ""),
          };
        });
      }
      navRows(table).forEach(function (row) {
        var cells = {};
        var raw = {};
        var lines = {};
        var flags = {};
        Array.prototype.forEach.call(row.cells, function (cell, index) {
          var column = columns[index] || { key: "c" + index, hidden: false };
          var text = cellText(cell);
          var value = cell.getAttribute("value");
          if (column.hidden && !text) return;
          cells[column.key] = text;
          if (value != null && value !== text) raw[column.key] = value;
          var split = cellLines(cell);
          if (split && split.length > 1) lines[column.key] = split;
          if (cell.querySelector("img")) flags[column.key] = true;
        });
        var selector = row.querySelector('input[type=radio][id^="RB"], input[type=radio], input[type=checkbox]');
        rows.push({
          index: rows.length,
          rowId: row.id || "",
          cells: cells,
          raw: raw,
          lines: lines,
          flags: flags,
          selector: selector ? selector.id || "" : "",
          checked: selector ? !!selector.checked : false,
        });
      });
    }
    var type = listType(doc);
    var views = doc.getElementById("dropdownMultiPanels");
    var fields = doc.getElementById("SearchField");
    var search = doc.getElementById("SearchValue");
    var list = doc.getElementById("SearchList");
    var listMode = searchListMode(doc);
    return {
      type: type,
      title: norm(doc.title),
      url: String(doc.location.href),
      views: optionList(views),
      view: selectedOption(views),
      fields: optionList(fields),
      field: selectedOption(fields),
      listMode: listMode,
      listOptions: listMode
        ? optionList(list).filter(function (option) {
            return option.value !== "nothing" && option.value !== "";
          })
        : [],
      listValue: listMode ? selectedOption(list) : null,
      searchValue: search ? String(search.value || "") : "",
      columns: columns.filter(function (column) {
        return !/^c\d+$/.test(column.key) || column.label;
      }),
      keyColumn: keyColumn(columns, type),
      rows: rows,
      page: pageInfo(doc),
      buttons: listButtons(doc),
      canPrev: !!doc.getElementById("findprev"),
      canNext: !!doc.getElementById("findnext"),
    };
  }

  function listSignature(doc) {
    if (!doc) return "";
    var info = doc.getElementById("PageInfo");
    var rows = navRows(listTable(doc));
    var first = rows.length ? norm(rows[0].textContent).slice(0, 120) : "";
    var last = rows.length ? norm(rows[rows.length - 1].textContent).slice(0, 120) : "";
    return [info ? norm(info.textContent) : "", rows.length, first, last, norm(doc.title)].join("|");
  }

  // Waits until BirchStreet finished reloading the list iframe after a click.
  async function waitListReload(frame, beforeDoc, beforeSig, quietMs, step) {
    var sawChange = false;
    var started = Date.now();
    var quiet = quietMs || 9000;
    await waitFor(
      function () {
        var doc = frameDoc(frame);
        if (!doc) return false;
        if (doc !== beforeDoc) sawChange = true;
        else if (doc.readyState === "complete" && listSignature(doc) !== beforeSig) sawChange = true;
        if (!sawChange) {
          if (Date.now() - started > quiet && isListReady(doc)) return "unchanged";
          return false;
        }
        return isListReady(doc) ? "changed" : false;
      },
      120000,
      150,
      "BirchStreet results",
    );
    if (step) step("Reading BirchStreet results…");
    await sleep(250);
    patchAllWindows();
    return sawChange;
  }

  function matchOption(select, wanted) {
    if (!select || wanted == null) return null;
    var value = typeof wanted === "object" ? wanted.value : null;
    var label = typeof wanted === "object" ? wanted.label : wanted;
    var options = Array.prototype.slice.call(select.options);
    if (value != null) {
      var byValue = options.filter(function (option) {
        return String(option.value) === String(value);
      })[0];
      if (byValue) return byValue;
    }
    if (label == null) return null;
    var byLabel = options.filter(function (option) {
      return lower(option.text) === lower(label);
    })[0];
    if (byLabel) return byLabel;
    return (
      options.filter(function (option) {
        return String(option.value) === String(label);
      })[0] || null
    );
  }

  async function listContext(key, step) {
    var opened = await openTab(key, step);
    return {
      key: key,
      info: opened.info,
      frame: opened.frame,
      doc: function () {
        return frameDoc(opened.frame);
      },
    };
  }

  async function selectView(ctx, wanted, step) {
    var doc = ctx.doc();
    var select = doc.getElementById("dropdownMultiPanels");
    if (!select) return false;
    var option = matchOption(select, wanted);
    if (!option) throw new Error('The view "' + (wanted && wanted.label ? wanted.label : wanted) + '" is not available');
    if (String(select.value) === String(option.value)) return false;
    if (step) step("Selecting " + norm(option.text) + "…");
    var beforeDoc = doc;
    var beforeSig = listSignature(doc);
    chooseOption(select, option);
    var started = await waitFor(
      function () {
        var current = ctx.doc();
        return current !== beforeDoc || listSignature(current) !== beforeSig;
      },
      4000,
      120,
      "View change",
    ).catch(function () {
      return false;
    });
    if (!started) {
      // The onchange handler did not start a reload: call BirchStreet's own handler.
      try {
        var handler = viewOf(select).funcPanelChanged;
        if (typeof handler === "function") handler.call(viewOf(select), select);
      } catch (error) {}
    }
    if (step) step("Waiting for BirchStreet to load " + norm(option.text) + "…");
    await waitListReload(ctx.frame, beforeDoc, beforeSig, 15000, step);
    return true;
  }

  async function setSearchField(ctx, wanted, optional) {
    var doc = ctx.doc();
    var select = doc.getElementById("SearchField");
    if (!select || wanted == null || wanted === "") return;
    var option = matchOption(select, wanted);
    if (!option) {
      if (optional) return;
      throw new Error('The search field "' + (wanted.label || wanted.value || wanted) + '" is not available');
    }
    if (String(select.value) !== String(option.value)) {
      chooseOption(select, option);
      await sleep(450);
    }
  }

  async function pressSearch(ctx, step) {
    var doc = ctx.doc();
    var button = doc.getElementById("searchButton");
    if (!button) throw new Error("The BirchStreet search button was not found");
    var beforeDoc = doc;
    var beforeSig = listSignature(doc);
    if (step) step("Searching BirchStreet…");
    patchAllWindows();
    click(button);
    var changed = await waitListReload(ctx.frame, beforeDoc, beforeSig, 9000, step);
    if (!changed) {
      try {
        var handler = viewOf(button).DoQuickSearchDataType;
        if (ctx.doc() === beforeDoc && typeof handler === "function") {
          handler.call(viewOf(button), button);
          await waitListReload(ctx.frame, beforeDoc, beforeSig, 6000, step);
        }
      } catch (error) {}
    }
  }

  async function searchList(ctx, args, step) {
    await setSearchField(ctx, args.field, !!args.optionalField);
    var doc = ctx.doc();
    if (searchListMode(doc)) {
      var list = doc.getElementById("SearchList");
      var option = matchOption(list, args.listValue != null ? args.listValue : args.value);
      if (!option) throw new Error('"' + (args.value || "") + '" is not one of the BirchStreet choices');
      chooseOption(list, option);
      await sleep(200);
    } else {
      var input = doc.getElementById("SearchValue");
      if (!input) throw new Error("The BirchStreet search box was not found");
      typeInto(input, args.value == null ? "" : args.value);
    }
    await pressSearch(ctx, step);
  }

  function findViewOption(doc, pattern) {
    var options = optionList(doc.getElementById("dropdownMultiPanels"));
    for (var i = 0; i < options.length; i++) if (pattern.test(options[i].label)) return options[i];
    return null;
  }

  function findRowElement(doc, rowKey) {
    var table = listTable(doc);
    if (!table) return null;
    var snapshot = readList(doc);
    var column = snapshot.keyColumn;
    var wanted = norm(rowKey && rowKey.number);
    var index = -1;
    if (wanted && column) {
      for (var i = 0; i < snapshot.rows.length; i++) {
        if (norm(snapshot.rows[i].cells[column]) === wanted) {
          index = i;
          break;
        }
      }
    }
    if (index === -1 && rowKey && rowKey.index != null && !wanted) index = Number(rowKey.index);
    if (index === -1) return null;
    return navRows(table)[index] || null;
  }

  async function selectRow(ctx, rowKey, step) {
    var doc = ctx.doc();
    var row = findRowElement(doc, rowKey);
    if (!row) {
      throw new Error(
        (rowKey && rowKey.number ? rowKey.number : "This row") + " is no longer on the BirchStreet page. Pull down to refresh.",
      );
    }
    var selector = row.querySelector('input[type=radio][id^="RB"], input[type=radio], input[type=checkbox]');
    if (selector) {
      if (step) step("Selecting " + (rowKey.number || "the row") + " in BirchStreet…");
      if (selector.type === "checkbox") {
        // Checkbox lists act on every ticked row: untick the others first.
        var table = listTable(doc);
        Array.prototype.forEach.call(table ? table.querySelectorAll("tbody input[type=checkbox]") : [], function (other) {
          if (other !== selector && other.checked) click(other);
        });
      }
      if (!selector.checked || selector.type === "radio") click(selector);
      await waitFor(
        function () {
          return selector.checked;
        },
        3000,
        80,
        "Row selection",
      ).catch(function () {
        selector.checked = true;
        fire(selector, "click");
      });
      await sleep(150);
    }
    return row;
  }

  function findButton(doc, action) {
    if (!action) return null;
    var element = action.id ? doc.getElementById(action.id) : null;
    if (element) return element;
    var label = lower(action.label);
    var candidates = doc.querySelectorAll("button, input[type=button], input[type=submit]");
    for (var i = 0; i < candidates.length; i++) {
      if (lower(candidates[i].textContent || candidates[i].value) === label) return candidates[i];
    }
    if (/print\s*w\/\s*details/i.test(action.label || "")) {
      for (var j = 0; j < candidates.length; j++) {
        if (/Print(REQ|PODoc)\(\s*true/i.test(candidates[j].getAttribute("onclick") || "")) return candidates[j];
      }
    }
    return null;
  }

  function defaultOpenAction(type, doc) {
    var candidates =
      {
        REQ: [{ id: "Print2", label: "Print w/Details" }],
        BUYER_PO: [
          { id: "", label: "Print w/Details" },
          { id: "Print/View", label: "Print / View / Edit" },
        ],
        APPROVAL: [
          { id: "PRINT_WITH_DETAIL", label: "Print w/Details" },
          { id: "PrintView", label: "Print / View / Edit" },
        ],
        MAILBOX: [{ id: "", label: "Print w/Details" }],
        IMM_ITEM_LIST: [{ id: "", label: "Edit", rowLink: true }],
      }[type] || [{ id: "", label: "Print w/Details" }];
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i].rowLink) return candidates[i];
      if (findButton(doc, candidates[i])) return candidates[i];
    }
    return candidates[0];
  }

  // Tick the row's radio button first, then press the BirchStreet button.
  // BirchStreet sometimes asks a question in an in-page dialog (jQuery UI or the
  // older #confirmDialog box) instead of a popup window. The page is hidden in the
  // app, so the dialog is reported back and answered like a person would.
  function inPopupDocument(doc) {
    var win = doc && doc.defaultView;
    for (var depth = 0; win && depth < 8; depth++) {
      var frame = null;
      try {
        frame = win.frameElement;
      } catch (error) {
        return false;
      }
      if (!frame) return false;
      if (frame.hasAttribute("data-bsx-popup")) return true;
      win = frame.ownerDocument.defaultView;
    }
    return false;
  }

  function pageDialogs() {
    var found = [];
    allDocuments().forEach(function (doc) {
      if (inPopupDocument(doc)) return;
      var nodes = [];
      try {
        nodes = doc.querySelectorAll(".ui-dialog, #confirmDialog");
      } catch (error) {}
      Array.prototype.forEach.call(nodes, function (node) {
        if (isShown(node) && found.indexOf(node) === -1) found.push(node);
      });
    });
    return found;
  }

  function describeDialog(node) {
    var title = node.querySelector(".ui-dialog-title");
    var content = node.querySelector(".ui-dialog-content") || node;
    var buttons = [];
    Array.prototype.forEach.call(node.querySelectorAll("button, input[type=button], input[type=submit]"), function (button) {
      if (button.classList.contains("ui-dialog-titlebar-close")) return;
      var label = norm(button.textContent || button.value);
      if (label && isShown(button) && buttons.indexOf(label) === -1) buttons.push(label);
    });
    var clone = content.cloneNode(true);
    Array.prototype.forEach.call(
      clone.querySelectorAll("button, input, select, script, style, .ui-dialog-buttonpane, .ui-dialog-titlebar"),
      function (element) {
        element.parentNode.removeChild(element);
      },
    );
    return {
      title: norm(title ? title.textContent : ""),
      text: norm(clone.textContent).slice(0, 800),
      buttons: buttons,
      closable: !!node.querySelector(".ui-dialog-titlebar-close"),
      form: !!content.querySelector("input:not([type=hidden]):not([type=button]):not([type=submit]), select, textarea, .ag-root"),
    };
  }

  // Wait to see what the press did: a popup window, a reloaded list, a dialog,
  // or nothing visible.
  async function awaitOutcome(ctx, before, timeout) {
    var outcome = await waitFor(
      function () {
        if (popups.length > before.popups) return "popup";
        var dialogs = pageDialogs();
        for (var i = 0; i < dialogs.length; i++) if (before.dialogs.indexOf(dialogs[i]) === -1) return "dialog";
        if (before.doc) {
          var current = ctx.doc();
          if (current !== before.doc) return "reload";
          if (current && listSignature(current) !== before.sig) return "reload";
        }
        return false;
      },
      timeout || 4500,
      100,
      "Action",
    ).catch(function () {
      return "done";
    });
    var result = { outcome: outcome, popups: popups.length };
    if (outcome === "dialog") {
      var shown = pageDialogs().filter(function (node) {
        return before.dialogs.indexOf(node) === -1;
      });
      result.dialog = describeDialog(shown[shown.length - 1]);
    }
    return result;
  }

  function outcomeBaseline(ctx, withList) {
    var doc = withList ? ctx.doc() : null;
    return { popups: popups.length, dialogs: pageDialogs(), doc: doc, sig: doc ? listSignature(doc) : "" };
  }

  async function answerDialog(ctx, args, withList, step) {
    var dialogs = pageDialogs();
    var dialog = dialogs[dialogs.length - 1];
    if (!dialog) throw new Error("The BirchStreet question is no longer open");
    var control = null;
    if (args.label === "__close") {
      control = dialog.querySelector(".ui-dialog-titlebar-close");
    } else {
      var buttons = dialog.querySelectorAll("button, input[type=button], input[type=submit]");
      for (var i = 0; i < buttons.length; i++) {
        if (lower(buttons[i].textContent || buttons[i].value) === lower(args.label) && isShown(buttons[i])) control = buttons[i];
      }
    }
    if (!control) throw new Error('"' + args.label + '" is not in the BirchStreet dialog');
    var before = outcomeBaseline(ctx, withList);
    before.dialogs = before.dialogs.filter(function (node) {
      return node !== dialog;
    });
    patchAllWindows();
    if (step) step("Pressing " + (args.label === "__close" ? "Close" : args.label) + " in BirchStreet…");
    click(control);
    var result = await awaitOutcome(ctx, before, 4500);
    if (result.outcome === "reload") await waitListReload(ctx.frame, before.doc, before.sig, 2000, step);
    return result;
  }

  async function runListAction(ctx, args, step) {
    var doc = ctx.doc();
    var action = args.action || defaultOpenAction(listType(doc), doc);
    var row = await selectRow(ctx, args.row || {}, step);
    doc = ctx.doc();
    var control = action.rowLink ? row.querySelector("span.NavListHyperLinks, a") : findButton(doc, action);
    if (!control) throw new Error('"' + action.label + '" is not available on this BirchStreet page');
    if (control.disabled) throw new Error('"' + action.label + '" is disabled in BirchStreet for this document');
    var before = outcomeBaseline(ctx, true);
    patchAllWindows();
    if (step) step("Pressing " + action.label + " in BirchStreet…");
    click(control);
    var result = await awaitOutcome(ctx, before, 4500);
    if (result.outcome === "reload") await waitListReload(ctx.frame, before.doc, before.sig, 2000, step);
    result.list = result.outcome === "reload" ? readList(ctx.doc()) : null;
    return result;
  }

  // ---------------------------------------------------------------------------
  // AG Grid pages (Inventory, Order Sheet)
  // ---------------------------------------------------------------------------

  function selectizeParts(doc) {
    var input = doc.getElementById("FavoriteID-selectized");
    var control = input ? input.closest(".selectize-control") : doc.querySelector(".selectize-control");
    return {
      doc: doc,
      input: input,
      control: control,
      box: control ? control.querySelector(".selectize-input") : null,
      select: doc.getElementById("FavoriteID"),
    };
  }

  function selectizeDropdowns(parts) {
    var list = [];
    if (parts.control) {
      var own = parts.control.querySelector(".selectize-dropdown");
      if (own) list.push(own);
    }
    Array.prototype.forEach.call(parts.doc.querySelectorAll("body > .selectize-dropdown"), function (element) {
      list.push(element);
    });
    return list;
  }

  function selectizeOptions(parts) {
    var options = [];
    selectizeDropdowns(parts).forEach(function (dropdown) {
      Array.prototype.forEach.call(dropdown.querySelectorAll(".option[data-value]"), function (option) {
        options.push({ value: String(option.getAttribute("data-value")), label: norm(option.textContent), element: option });
      });
    });
    return options;
  }

  function selectizeCurrent(parts) {
    var item = parts.control ? parts.control.querySelector(".selectize-input .item") : null;
    if (item) return { value: String(item.getAttribute("data-value")), label: norm(item.textContent) };
    return parts.select ? selectedOption(parts.select) : null;
  }

  function selectizeOpen(parts) {
    return selectizeDropdowns(parts).some(function (dropdown) {
      return !/display\s*:\s*none/i.test(dropdown.getAttribute("style") || "") && isShown(dropdown);
    });
  }

  function isPlaceholder(option) {
    return !option || option.value === "-1" || option.value === "" || /^select (entry|location)s?$/i.test(option.label);
  }

  // BirchStreet only loads the choices while the dropdown is open.
  async function openSelectize(parts, step) {
    if (!parts.box) throw new Error("The BirchStreet dropdown was not found");
    if (step) step("Opening the BirchStreet dropdown…");
    if (!selectizeOpen(parts)) mouseClick(parts.box);
    var opened = await waitFor(
      function () {
        return selectizeOpen(parts);
      },
      2500,
      80,
      "Dropdown",
    ).catch(function () {
      return false;
    });
    if (!opened) {
      try {
        if (parts.input) parts.input.focus();
        var api = parts.select && parts.select.selectize;
        if (api) {
          api.focus();
          api.open();
        }
      } catch (error) {}
    }
    if (step) step("Waiting for BirchStreet to load the choices…");
    await waitFor(
      function () {
        return selectizeOptions(parts).filter(function (option) {
          return !isPlaceholder(option);
        }).length;
      },
      30000,
      120,
      "The dropdown choices",
    );
    await sleep(150);
  }

  function closeSelectize(parts) {
    try {
      var api = parts.select && parts.select.selectize;
      if (api) {
        api.close();
        api.blur();
        return;
      }
    } catch (error) {}
    if (parts.input) {
      pressKey(parts.input, "Escape", 27);
      try {
        parts.input.blur();
      } catch (error) {}
    }
  }

  function gridDoc(ctx) {
    return frameDoc(ctx.frame);
  }

  function gridHeaders(doc) {
    var headers = [];
    Array.prototype.forEach.call(doc.querySelectorAll(".ag-header-cell[col-id]"), function (cell) {
      var label = cell.querySelector(".ag-header-cell-text");
      var text = label ? norm(label.textContent) : "";
      var id = String(cell.getAttribute("col-id"));
      if (!text) return;
      for (var i = 0; i < headers.length; i++) if (headers[i].colId === id) return;
      headers.push({ colId: id, label: text, filtered: /ag-header-cell-filtered/.test(cell.className) });
    });
    return headers;
  }

  function gridApi(doc) {
    var win = doc.defaultView;
    if (!win) return null;
    if (doc.__bsxGridKey && win[doc.__bsxGridKey] && win[doc.__bsxGridKey].api) return win[doc.__bsxGridKey];
    var names = [];
    try {
      names = Object.getOwnPropertyNames(win);
    } catch (error) {
      names = [];
    }
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      if (/^(on|webkit|chrome|__bsx)/.test(name)) continue;
      var value = null;
      try {
        value = win[name];
      } catch (error) {
        continue;
      }
      if (
        value &&
        typeof value === "object" &&
        value.api &&
        typeof value.api.getDisplayedRowCount === "function" &&
        typeof value.api.getDisplayedRowAtIndex === "function"
      ) {
        doc.__bsxGridKey = name;
        return value;
      }
    }
    return null;
  }

  function gridRowCountBadge(doc) {
    var badge = doc.querySelector(".rowCount");
    return badge ? norm(badge.textContent) : "";
  }

  function gridBusy(doc) {
    if (overlayBusy(doc)) return true;
    var loading = doc.querySelector(".ag-overlay-loading-wrapper, .ag-overlay-loading-center");
    if (loading && isShown(loading)) return true;
    var spinner = doc.querySelector(".spinner-border, .loading-overlay");
    return !!(spinner && isShown(spinner));
  }

  function gridSignature(doc) {
    if (!doc) return "";
    var grid = doc.querySelector(".ag-root");
    var first = doc.querySelector(".ag-center-cols-container .ag-row");
    return [
      gridRowCountBadge(doc),
      grid ? grid.getAttribute("aria-rowcount") : "",
      first ? norm(first.textContent).slice(0, 80) : "",
      doc.querySelectorAll(".ag-center-cols-container .ag-row").length,
    ].join("|");
  }

  // "After selecting one the iframe loads for some time": wait for the grid to
  // start loading, then for it to stay unchanged for a moment.
  async function waitGridSettled(ctx, beforeDoc, beforeSig, step, expectChange) {
    var started = Date.now();
    if (expectChange) {
      await waitFor(
        function () {
          var doc = gridDoc(ctx);
          if (!doc) return false;
          if (doc !== beforeDoc || gridBusy(doc) || gridSignature(doc) !== beforeSig) return true;
          return Date.now() - started > 6000;
        },
        8000,
        120,
        "Grid",
      ).catch(function () {});
    }
    if (step) step("Waiting for BirchStreet to finish loading…");
    var last = "";
    var stableSince = Date.now();
    await waitFor(
      function () {
        var doc = gridDoc(ctx);
        if (!isGridReady(doc) || gridBusy(doc)) {
          stableSince = Date.now();
          return false;
        }
        var signature = gridSignature(doc);
        if (signature !== last) {
          last = signature;
          stableSince = Date.now();
          return false;
        }
        return Date.now() - stableSince > 1100;
      },
      180000,
      150,
      "The BirchStreet grid",
    );
  }

  function formatValue(value) {
    if (value == null) return "";
    if (typeof value === "number") return String(value);
    if (typeof value === "object") {
      if (value.label != null) return norm(value.label);
      if (value.name != null) return norm(value.name);
      return "";
    }
    return norm(value);
  }

  function rowsFromApi(grid) {
    var api = grid.api;
    var columnApi = grid.columnApi;
    var columns = [];
    try {
      columns = columnApi && columnApi.getAllDisplayedColumns ? columnApi.getAllDisplayedColumns() : [];
    } catch (error) {
      columns = [];
    }
    if (!columns.length) return null;
    var headers = columns
      .map(function (column) {
        var def = column.getColDef ? column.getColDef() : {};
        return { colId: column.getColId(), label: norm(def.headerName || def.field || ""), column: column };
      })
      .filter(function (header) {
        return header.label;
      });
    var total = api.getDisplayedRowCount();
    var rows = [];
    for (var i = 0; i < total; i++) {
      var node = api.getDisplayedRowAtIndex(i);
      if (!node || node.group) continue;
      if (!node.data) return null;
      var cells = {};
      headers.forEach(function (header) {
        var value;
        try {
          value = api.getValue(header.column, node);
        } catch (error) {
          value = node.data ? node.data[header.column.getColDef().field] : "";
        }
        cells[header.label] = formatValue(value);
      });
      rows.push({ rowIndex: node.rowIndex != null ? node.rowIndex : i, cells: cells });
    }
    return {
      headers: headers.map(function (header) {
        return { colId: header.colId, label: header.label };
      }),
      rows: rows,
      source: "grid",
    };
  }

  // Same idea as the Tampermonkey script: scroll the grid and collect every
  // rendered row, because AG Grid only draws the rows that are on screen.
  async function rowsFromDom(doc) {
    var headers = gridHeaders(doc);
    var viewport = doc.querySelector(".ag-body-viewport");
    var collected = {};
    function capture() {
      Array.prototype.forEach.call(doc.querySelectorAll(".ag-center-cols-container .ag-row[row-index]"), function (row) {
        var index = Number(row.getAttribute("row-index"));
        var record = collected[index] || { rowIndex: index, cells: {} };
        headers.forEach(function (header) {
          var cell = row.querySelector('.ag-cell[col-id="' + header.colId + '"]');
          if (!cell) return;
          var input = cell.querySelector("input,select,textarea");
          var text = norm(input ? input.value : cell.textContent);
          if (text || record.cells[header.label] == null) record.cells[header.label] = text;
        });
        collected[index] = record;
      });
    }
    var original = viewport ? viewport.scrollTop : 0;
    if (viewport) {
      viewport.scrollTop = 0;
      fire(viewport, "scroll");
      await sleep(160);
    }
    capture();
    for (var i = 0; viewport && i < 600; i++) {
      var before = viewport.scrollTop;
      if (before + viewport.clientHeight >= viewport.scrollHeight - 2) break;
      viewport.scrollTop = before + Math.max(80, Math.floor(viewport.clientHeight * 0.85));
      fire(viewport, "scroll");
      await sleep(140);
      capture();
      if (viewport.scrollTop === before) break;
    }
    if (viewport) {
      viewport.scrollTop = original;
      fire(viewport, "scroll");
    }
    var rows = Object.keys(collected)
      .map(function (key) {
        return collected[key];
      })
      .sort(function (a, b) {
        return a.rowIndex - b.rowIndex;
      });
    return {
      headers: headers.map(function (header) {
        return { colId: header.colId, label: header.label };
      }),
      rows: rows,
      source: "screen",
    };
  }

  function gridButtons(doc) {
    var buttons = [];
    Array.prototype.forEach.call(
      doc.querySelectorAll("#primaryButtons button, #moreButtons .dropdown-menu button, #moreButtons .dropdown-menu a"),
      function (element) {
        var label = norm(element.textContent);
        if (label) buttons.push({ id: element.id || "", label: label, disabled: !!element.disabled });
      },
    );
    return buttons;
  }

  async function readGrid(ctx) {
    var doc = gridDoc(ctx);
    var grid = gridApi(doc);
    var result = null;
    if (grid) {
      try {
        result = rowsFromApi(grid);
      } catch (error) {
        result = null;
      }
    }
    if (!result) result = await rowsFromDom(doc);
    var current = selectizeCurrent(selectizeParts(doc));
    result.entry = current && !isPlaceholder(current) ? current : null;
    result.filtered = gridHeaders(doc)
      .filter(function (header) {
        return header.filtered;
      })
      .map(function (header) {
        return header.label;
      });
    result.badge = gridRowCountBadge(doc);
    result.buttons = gridButtons(doc);
    return result;
  }

  async function gridContext(key, step) {
    var opened = await openTab(key, step);
    return { key: key, info: opened.info, frame: opened.frame };
  }

  function headerCell(doc, label) {
    var cells = doc.querySelectorAll(".ag-header-cell[col-id]");
    for (var i = 0; i < cells.length; i++) {
      var text = cells[i].querySelector(".ag-header-cell-text");
      if (text && lower(text.textContent) === lower(label)) return cells[i];
    }
    return null;
  }

  function visibleFilterInput(doc) {
    var inputs = doc.querySelectorAll(
      ".ag-popup input.ag-text-field-input, .ag-menu input.ag-text-field-input, input.ag-text-field-input[placeholder='Filter...'], .ag-filter input[type=text]",
    );
    for (var i = 0; i < inputs.length; i++) {
      if (isShown(inputs[i]) && !inputs[i].closest(".ag-floating-filter")) return inputs[i];
    }
    return null;
  }

  function visibleButton(doc, pattern) {
    var buttons = doc.querySelectorAll(".ag-popup button, .ag-menu button, .ag-filter button, button.ag-standard-button");
    for (var i = 0; i < buttons.length; i++) {
      if (isShown(buttons[i]) && pattern.test(norm(buttons[i].textContent))) return buttons[i];
    }
    return null;
  }

  // Same as the person: press the column's menu icon to open its filter.
  async function openColumnFilter(doc, label) {
    var header = headerCell(doc, label);
    if (!header) throw new Error('The "' + label + '" column is not in the BirchStreet grid');
    for (var attempt = 0; attempt < 4; attempt++) {
      var menu = header.querySelector('[ref="eMenu"], .ag-header-cell-menu-button');
      if (!menu) throw new Error('The "' + label + '" column has no filter button');
      mouseClick(menu);
      var input = await waitFor(
        function () {
          return visibleFilterInput(doc);
        },
        1200,
        60,
        "Filter",
      ).catch(function () {
        return null;
      });
      if (input) return input;
      // Tabbed column menu: switch to its filter tab.
      var tab = doc.querySelector(".ag-menu .ag-tab .ag-icon-filter, .ag-tabs-header .ag-icon-filter");
      if (tab) {
        mouseClick(tab.closest(".ag-tab") || tab);
        input = await waitFor(
          function () {
            return visibleFilterInput(doc);
          },
          1200,
          60,
          "Filter",
        ).catch(function () {
          return null;
        });
        if (input) return input;
      }
      await sleep(250);
    }
    throw new Error('The "' + label + '" filter did not open in BirchStreet');
  }

  function closeColumnMenu(doc) {
    var popup = doc.querySelector(".ag-popup .ag-menu, .ag-popup .ag-filter");
    if (!popup || !isShown(popup)) return;
    pressKey(doc.activeElement || doc.body, "Escape", 27);
    if (isShown(popup)) {
      var body = doc.querySelector(".ag-body-viewport") || doc.body;
      ["mousedown", "mouseup", "click"].forEach(function (type) {
        try {
          body.dispatchEvent(new (viewOf(body).MouseEvent)(type, { bubbles: true, cancelable: true, view: viewOf(body) }));
        } catch (error) {}
      });
    }
  }

  async function clearColumnFilter(ctx, label, step) {
    var doc = gridDoc(ctx);
    if (step) step("Clearing the " + label + " filter…");
    var beforeSig = gridSignature(doc);
    var input = await openColumnFilter(doc, label);
    var clear = visibleButton(doc, /^clear( filter)?$/i) || visibleButton(doc, /^reset( filter)?$/i);
    if (clear) click(clear);
    await sleep(200);
    function stillFiltered() {
      var cell = headerCell(gridDoc(ctx), label);
      return !!(cell && /ag-header-cell-filtered/.test(cell.className));
    }
    // "Clear Filter" only empties the filter form when an Apply button exists,
    // so press Apply Filter afterwards like a person would.
    if (stillFiltered()) {
      var box = visibleFilterInput(doc) || input;
      if (box && box.value) typeInto(box, "");
      var apply = visibleButton(doc, /^apply( filter)?$/i);
      if (apply) click(apply);
      else if (box) pressKey(box, "Enter", 13);
    }
    await sleep(300);
    closeColumnMenu(doc);
    if (stillFiltered()) {
      var grid = gridApi(doc);
      var cell = headerCell(doc, label);
      try {
        if (grid && cell) {
          var instance = grid.api.getFilterInstance(cell.getAttribute("col-id"));
          if (instance && instance.setModel) instance.setModel(null);
          grid.api.onFilterChanged();
        }
      } catch (error) {}
    }
    await waitGridSettled(ctx, doc, beforeSig, step, false);
  }

  async function applyColumnFilter(ctx, label, value, step) {
    var doc = gridDoc(ctx);
    // "If I need a different search like description I have to clear the
    // Part # filter first."
    var others = gridHeaders(doc).filter(function (header) {
      return header.filtered && lower(header.label) !== lower(label);
    });
    for (var i = 0; i < others.length; i++) {
      await clearColumnFilter(ctx, others[i].label, step);
      doc = gridDoc(ctx);
    }
    if (step) step("Opening the " + label + " filter…");
    var beforeSig = gridSignature(doc);
    var input = await openColumnFilter(doc, label);
    typeInto(input, value);
    await sleep(120);
    var apply = visibleButton(doc, /^apply( filter)?$/i);
    if (step) step("Applying the filter in BirchStreet…");
    if (apply) click(apply);
    else pressKey(input, "Enter", 13);
    await sleep(300);
    closeColumnMenu(doc);
    await waitGridSettled(ctx, doc, beforeSig, step, true);
  }

  function rowByPart(doc, part) {
    var header = headerCell(doc, "Part #");
    if (!header) return null;
    var colId = header.getAttribute("col-id");
    var wanted = String(part).replace(/\D/g, "").replace(/^0+/, "");
    var rows = doc.querySelectorAll(".ag-center-cols-container .ag-row[row-index]");
    for (var i = 0; i < rows.length; i++) {
      var cell = rows[i].querySelector('.ag-cell[col-id="' + colId + '"]');
      var text = cell ? norm(cell.textContent).replace(/\D/g, "").replace(/^0+/, "") : "";
      if (text && text === wanted) return rows[i];
    }
    return null;
  }

  // Scroll the grid like a person until the part's row is drawn.
  async function scrollToPart(doc, part) {
    var viewport = doc.querySelector(".ag-body-viewport");
    if (!viewport) return null;
    viewport.scrollTop = 0;
    fire(viewport, "scroll");
    await sleep(120);
    for (var guard = 0; guard < 600; guard++) {
      var row = rowByPart(doc, part);
      if (row) return row;
      if (viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2) break;
      viewport.scrollTop += Math.max(120, Math.floor(viewport.clientHeight * 0.8));
      fire(viewport, "scroll");
      await sleep(70);
    }
    return rowByPart(doc, part);
  }

  async function revealColumn(doc, colId) {
    var header = doc.querySelector('.ag-header-cell[col-id="' + colId + '"]');
    if (!header) return;
    var left = parseFloat(header.style.left || "0") || 0;
    [doc.querySelector(".ag-center-cols-viewport"), doc.querySelector(".ag-body-horizontal-scroll-viewport")].forEach(
      function (element) {
        if (!element) return;
        element.scrollLeft = Math.max(0, left - 40);
        fire(element, "scroll");
      },
    );
    await sleep(200);
  }

  // Order Sheet quantity, the Tampermonkey way: click the Quantity cell, type
  // into the editor, press Enter and check the value stuck.
  async function setOrderQuantity(ctx, args, step) {
    var doc = gridDoc(ctx);
    var qtyHeader = headerCell(doc, "Quantity");
    if (!headerCell(doc, "Part #") || !qtyHeader) throw new Error("This BirchStreet grid has no Part # / Quantity columns");
    var qtyColId = qtyHeader.getAttribute("col-id");
    var usedFilter = false;
    if (!rowByPart(doc, args.part)) {
      if (step) step("Scrolling to Part # " + args.part + "…");
      if (!(await scrollToPart(doc, args.part))) {
        await applyColumnFilter(ctx, "Part #", String(args.part), step);
        usedFilter = true;
      }
    }
    var wanted = String(args.quantity);
    for (var attempt = 1; attempt <= 3; attempt++) {
      doc = gridDoc(ctx);
      var row = rowByPart(doc, args.part);
      if (!row) throw new Error("Part # " + args.part + " is not in this Order Sheet");
      var cell = row.querySelector('.ag-cell[col-id="' + qtyColId + '"]');
      if (!cell) {
        await revealColumn(doc, qtyColId);
        cell = row.querySelector('.ag-cell[col-id="' + qtyColId + '"]');
      }
      if (!cell) throw new Error("The Quantity cell is not visible");
      try {
        row.scrollIntoView({ block: "center" });
      } catch (error) {}
      if (step) step("Typing quantity " + wanted + " for Part # " + args.part + "…");
      var rowIndex = row.getAttribute("row-index");
      var before = Array.prototype.slice.call(doc.querySelectorAll("input,textarea"));
      click(cell);
      mouseClick(cell);
      var editor = await waitFor(
        function () {
          var byId = doc.getElementById("QUANTITY" + rowIndex);
          if (byId && isShown(byId)) return byId;
          var inside = cell.querySelector("input,textarea");
          if (inside && isShown(inside)) return inside;
          var all = doc.querySelectorAll("input,textarea");
          for (var k = 0; k < all.length; k++) if (before.indexOf(all[k]) === -1 && isShown(all[k])) return all[k];
          return null;
        },
        2500,
        60,
        "Quantity editor",
      ).catch(function () {
        return null;
      });
      if (!editor) {
        try {
          cell.dispatchEvent(new (viewOf(cell).MouseEvent)("dblclick", { bubbles: true, cancelable: true, view: viewOf(cell) }));
        } catch (error) {}
        await sleep(300);
        editor = cell.querySelector("input,textarea") || doc.getElementById("QUANTITY" + rowIndex);
      }
      if (!editor) continue;
      typeInto(editor, wanted);
      await sleep(80);
      pressKey(editor, "Enter", 13);
      try {
        editor.blur();
      } catch (error) {}
      var ok = await waitFor(
        function () {
          var current = rowByPart(gridDoc(ctx), args.part);
          var currentCell = current && current.querySelector('.ag-cell[col-id="' + qtyColId + '"]');
          if (!currentCell) return false;
          var input = currentCell.querySelector("input");
          var text = norm(input ? input.value : currentCell.textContent).replace(/,/g, "");
          return text !== "" && Math.abs(parseFloat(text) - parseFloat(wanted)) < 1e-9;
        },
        2500,
        80,
        "Quantity",
      ).catch(function () {
        return false;
      });
      if (ok) return { ok: true, filtered: usedFilter };
    }
    throw new Error("BirchStreet did not accept the quantity for Part # " + args.part);
  }

  // ---------------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------------

  var queue = [];
  var running = null;

  var OPS = {
    ping: async function () {
      return { page: pageKind(), url: String(root.location.href), popups: popups.map(describePopup) };
    },

    login: async function (args) {
      var doc = await waitFor(loginDoc, 20000, 200, "The BirchStreet login form");
      var subscriber = doc.getElementById("subscriberID");
      typeInto(doc.getElementById("loginID"), args.loginID || "");
      typeInto(doc.getElementById("password"), args.password || "");
      if (subscriber && !subscriber.value) {
        var subscriberID = args.subscriberID || param(doc.location.href, "subscriberID");
        if (subscriberID) typeInto(subscriber, subscriberID);
      }
      var button = doc.getElementById("submitLogin") || doc.querySelector("input[type=submit],button[type=submit]");
      if (!button) throw new Error("The BirchStreet login button was not found");
      root.__bsxLoginSubmitted = Date.now();
      setTimeout(function () {
        click(button);
      }, 60);
      return { submitted: true };
    },

    logout: async function () {
      var docs = allDocuments();
      for (var i = 0; i < docs.length; i++) {
        var control = docs[i].querySelector(
          "#logout, #Logout, [title='Logout'], [title='Log out'], [title='Log Out'], img[src*='ogout']",
        );
        if (control) {
          click(control);
          return { clicked: true };
        }
      }
      return { clicked: false };
    },

    listLoad: async function (args, step) {
      var ctx = await listContext(args.key, step);
      var view = args.view;
      if (view && args.optionalView && !matchOption(ctx.doc().getElementById("dropdownMultiPanels"), view)) view = null;
      if (view) {
        await selectView(ctx, view, step);
        // "If I select All REQ's the result becomes empty and I have to put 0
        // in the search box and click the search button."
        if (args.autoZero && navRows(listTable(ctx.doc())).length === 0) {
          if (step) step("This view is empty until searched — searching with 0…");
          await searchList(ctx, { field: args.zeroField ? { value: args.zeroField } : null, optionalField: true, value: "0" }, step);
        }
      }
      return readList(ctx.doc());
    },

    listRead: async function (args, step) {
      var ctx = await listContext(args.key, step);
      return readList(ctx.doc());
    },

    // Picking a search field such as Status turns BirchStreet's search box into
    // a dropdown; return the page so the app can show the same choices.
    listField: async function (args, step) {
      var ctx = await listContext(args.key, step);
      if (step) step("Choosing the search field in BirchStreet…");
      await setSearchField(ctx, args.field, false);
      return readList(ctx.doc());
    },

    listSearch: async function (args, step) {
      var ctx = await listContext(args.key, step);
      if (args.allView) {
        // "If I want to search for a REQ I have to select All REQ's first."
        var doc = ctx.doc();
        var wantedAll = lower(args.allView);
        var allOption = optionList(doc.getElementById("dropdownMultiPanels")).filter(function (option) {
          return lower(option.label) === wantedAll;
        })[0];
        if (!allOption) allOption = findViewOption(doc, /^All (REQ|PO)'?s$/i);
        if (allOption) await selectView(ctx, allOption, step);
      }
      await searchList(ctx, args, step);
      return readList(ctx.doc());
    },

    listRefresh: async function (args, step) {
      var ctx = await listContext(args.key, step);
      var doc = ctx.doc();
      var hasSearch = searchListMode(doc)
        ? !!(doc.getElementById("SearchList") && doc.getElementById("SearchList").value)
        : !!(doc.getElementById("SearchValue") && norm(doc.getElementById("SearchValue").value));
      if (hasSearch) {
        // "If I pull down it will click this search button again."
        await pressSearch(ctx, step);
      } else {
        var refresh = doc.getElementById("Refresh");
        var beforeDoc = doc;
        var beforeSig = listSignature(doc);
        if (step) step("Refreshing the BirchStreet list…");
        if (refresh) click(refresh);
        else {
          var views = doc.getElementById("dropdownMultiPanels");
          if (views) fire(views, "change");
        }
        await waitListReload(ctx.frame, beforeDoc, beforeSig, 8000, step);
      }
      return readList(ctx.doc());
    },

    listPage: async function (args, step) {
      var ctx = await listContext(args.key, step);
      var doc = ctx.doc();
      var control = doc.getElementById(args.direction === "prev" ? "findprev" : "findnext");
      if (!control) throw new Error("BirchStreet has no page buttons here");
      var beforeDoc = doc;
      var beforeSig = listSignature(doc);
      if (step) step(args.direction === "prev" ? "Opening the previous page…" : "Opening the next page…");
      click(control);
      await waitListReload(ctx.frame, beforeDoc, beforeSig, 9000, step);
      return readList(ctx.doc());
    },

    listAction: async function (args, step) {
      var ctx = await listContext(args.key, step);
      return runListAction(ctx, args, step);
    },

    listDialog: async function (args, step) {
      var ctx = await listContext(args.key, step);
      var result = await answerDialog(ctx, args, true, step);
      result.list = readList(ctx.doc());
      return result;
    },

    gridRead: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var doc = gridDoc(ctx);
      var current = selectizeCurrent(selectizeParts(doc));
      if (isPlaceholder(current)) {
        return {
          entry: null,
          headers: gridHeaders(doc).map(function (header) {
            return { colId: header.colId, label: header.label };
          }),
          rows: [],
          filtered: [],
          buttons: gridButtons(doc),
        };
      }
      await waitGridSettled(ctx, doc, gridSignature(doc), step, false);
      if (step) step("Reading the BirchStreet items…");
      return readGrid(ctx);
    },

    gridEntries: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var parts = selectizeParts(gridDoc(ctx));
      await openSelectize(parts, step);
      var options = selectizeOptions(parts)
        .filter(function (option) {
          return !isPlaceholder(option);
        })
        .map(function (option) {
          return { value: option.value, label: option.label };
        });
      var current = selectizeCurrent(parts);
      closeSelectize(parts);
      return { options: options, current: isPlaceholder(current) ? null : current };
    },

    gridSelectEntry: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var doc = gridDoc(ctx);
      var parts = selectizeParts(doc);
      var current = selectizeCurrent(parts);
      var beforeSig = gridSignature(doc);
      if (!current || current.value !== String(args.value)) {
        await openSelectize(parts, step);
        var option = selectizeOptions(parts).filter(function (entry) {
          return entry.value === String(args.value) || (args.label && entry.label === norm(args.label));
        })[0];
        if (!option) {
          closeSelectize(parts);
          throw new Error('"' + (args.label || args.value) + '" is not in the BirchStreet dropdown');
        }
        if (step) step("Selecting " + option.label + "…");
        mouseClick(option.element);
        var picked = await waitFor(
          function () {
            var now = selectizeCurrent(selectizeParts(gridDoc(ctx)));
            return now && now.value === option.value;
          },
          3000,
          80,
          "Selection",
        ).catch(function () {
          return false;
        });
        if (!picked) {
          try {
            var api = parts.select && parts.select.selectize;
            if (api) api.setValue(option.value);
          } catch (error) {}
        }
        if (step) step("BirchStreet is loading " + option.label + "…");
        await waitGridSettled(ctx, doc, beforeSig, step, true);
      } else {
        await waitGridSettled(ctx, doc, beforeSig, step, false);
      }
      if (step) step("Reading the BirchStreet items…");
      return readGrid(ctx);
    },

    gridFilter: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      await applyColumnFilter(ctx, args.column, args.value, step);
      if (step) step("Reading the filtered items…");
      return readGrid(ctx);
    },

    gridClearFilter: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var labels = args.column
        ? [args.column]
        : gridHeaders(gridDoc(ctx))
            .filter(function (header) {
              return header.filtered;
            })
            .map(function (header) {
              return header.label;
            });
      for (var i = 0; i < labels.length; i++) await clearColumnFilter(ctx, labels[i], step);
      if (step) step("Reading the BirchStreet items…");
      return readGrid(ctx);
    },

    gridReload: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var doc = gridDoc(ctx);
      var reload = doc.getElementById("reload");
      if (reload && !isPlaceholder(selectizeCurrent(selectizeParts(doc)))) {
        var beforeSig = gridSignature(doc);
        if (step) step("Reloading the BirchStreet grid…");
        click(reload);
        await waitGridSettled(ctx, doc, beforeSig, step, true);
      }
      return readGrid(ctx);
    },

    gridSetQuantity: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      return setOrderQuantity(ctx, args, step);
    },

    gridButton: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var doc = gridDoc(ctx);
      var button = (args.id && doc.getElementById(args.id)) || null;
      if (!button) {
        var candidates = doc.querySelectorAll("button");
        for (var i = 0; i < candidates.length; i++) {
          if (lower(candidates[i].textContent) === lower(args.label)) button = candidates[i];
        }
      }
      if (!button) throw new Error('"' + (args.label || args.id) + '" is not available in BirchStreet');
      var before = outcomeBaseline(ctx, false);
      patchAllWindows();
      if (step) step("Pressing " + norm(button.textContent) + " in BirchStreet…");
      click(button);
      return awaitOutcome(ctx, before, 4500);
    },

    gridDialog: async function (args, step) {
      var ctx = await gridContext(args.key, step);
      var result = await answerDialog(ctx, args, false, step);
      if (result.outcome === "done") result.grid = await readGrid(ctx);
      return result;
    },

    popupBack: async function () {
      if (popups.length) closePopup(popups[popups.length - 1].id, "back");
      return { count: popups.length };
    },

    popupCloseAll: async function () {
      while (popups.length) closePopup(popups[0].id, "close all");
      return { count: 0 };
    },

    popupState: async function () {
      return { popups: popups.map(describePopup) };
    },
  };

  function runNext() {
    if (running || !queue.length) return;
    var command = queue.shift();
    running = command;
    var op = OPS[command.op];
    var step = function (text) {
      post("progress", { id: command.id, text: String(text) });
    };
    var promise;
    try {
      if (!op) throw new Error("Unknown command " + command.op);
      promise = Promise.resolve(op(command.args || {}, step));
    } catch (error) {
      promise = Promise.reject(error);
    }
    promise
      .then(function (data) {
        post("result", { id: command.id, ok: true, data: data == null ? null : data });
      })
      .catch(function (error) {
        var message = error && error.message ? error.message : String(error);
        log("error", command.op + ": " + message);
        post("result", { id: command.id, ok: false, error: message });
      })
      .then(function () {
        running = null;
        setTimeout(runNext, 0);
      });
  }

  // One BirchStreet action at a time, exactly like one person at a browser.
  function command(input) {
    if (!input || !input.id || !input.op) return;
    post("ack", { id: input.id });
    var immediate = { popupBack: 1, popupCloseAll: 1, popupState: 1, ping: 1 };
    if (immediate[input.op]) {
      Promise.resolve(OPS[input.op](input.args || {}, function () {}))
        .then(function (data) {
          post("result", { id: input.id, ok: true, data: data });
        })
        .catch(function (error) {
          post("result", { id: input.id, ok: false, error: String(error && error.message ? error.message : error) });
        });
      return;
    }
    if (input.supersede) {
      // A newer request for the same screen replaces requests that did not start yet.
      queue = queue.filter(function (pending) {
        if (pending.supersede === input.supersede) {
          post("result", { id: pending.id, ok: false, error: "superseded", superseded: true });
          return false;
        }
        return true;
      });
    }
    queue.push(input);
    runNext();
  }

  // ---------------------------------------------------------------------------
  // Monitor
  // ---------------------------------------------------------------------------

  var lastWelcome = "";
  var lastKind = "";
  var monitorTimer = null;

  function announce() {
    var kind = pageKind();
    var detail = { page: kind, url: String(root.location.href), host: String(root.location.host) };
    if (kind === "main") {
      var raw = welcomeText();
      detail.user = profile(raw);
      detail.raw = raw;
    }
    if (kind === "login") {
      var doc = loginDoc();
      detail.message = doc ? loginMessage(doc) : "";
    }
    post("ready", detail);
  }

  function monitor() {
    patchAllWindows();
    var kind = pageKind();
    if (kind === "main") {
      var raw = welcomeText();
      if (raw !== lastWelcome) {
        lastWelcome = raw;
        emit("auth", { user: profile(raw), raw: raw, host: String(root.location.host), url: String(root.location.href) });
      }
    }
    if (kind !== lastKind) {
      lastKind = kind;
      if (kind === "login") {
        var doc = loginDoc();
        emit("login-page", { message: doc ? loginMessage(doc) : "", host: String(root.location.host) });
      }
    }
  }

  root.__bsx = {
    version: VERSION,
    cmd: command,
    announce: announce,
    dispose: function () {
      if (monitorTimer) clearInterval(monitorTimer);
    },
  };

  monitorTimer = setInterval(monitor, 700);
  monitor();
  announce();
  var pending = root.__bsxPending || [];
  root.__bsxPending = [];
  pending.forEach(command);
})();
