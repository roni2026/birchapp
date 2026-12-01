export type BridgeMessage = {
  type: string;
  detail?: Record<string, unknown>;
};

export const uiBridgeScript = `
  (function () {
    var events = [
      "birchstreet:login",
      "birchstreet:logout",
      "birchstreet:refresh",
      "birchstreet:sync",
      "birchstreet:search",
      "birchstreet:paginate",
      "birchstreet:open-document",
      "birchstreet:request-document-actions",
      "birchstreet:document-action",
      "birchstreet:close-portal-surface",
      "birchstreet:portal-back",
      "birchstreet:request-selectize-options",
      "birchstreet:select-selectize-option",
      "birchstreet:grid-search",
      "birchstreet:grid-clear-filter",
      "birchstreet:activity",
      "birchstreet:request-order-sheet-entries",
      "birchstreet:select-order-sheet-entry",
      "birchstreet:print-with-details"
    ];
    events.forEach(function (type) {
      window.addEventListener(type, function (event) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: type,
          detail: event.detail || {}
        }));
      });
    });
    setTimeout(function () {
      try {
        var preferredHost = localStorage.getItem("outrigger-portal-host");
        if (preferredHost) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: "birchstreet:preferred-host",
            detail: { host: preferredHost }
          }));
        }
      } catch (error) {}
    }, 0);
    true;
  })();
`;

const safe = (value: unknown) => JSON.stringify(value ?? "");

const portalHelpers = `
  function post(type, detail) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, detail: detail || {} }));
    } catch (error) {}
  }
  function norm(value) {
    return String(value == null ? "" : value).replace(/\\s+/g, " ").trim();
  }
  function windows(root) {
    var result = [root];
    try {
      for (var i = 0; i < root.frames.length; i++) {
        result = result.concat(windows(root.frames[i]));
      }
    } catch (error) {}
    return result;
  }
  function documents() {
    return windows(window).map(function (entry) {
      try { return entry.document; } catch (error) { return null; }
    }).filter(Boolean);
  }
  function welcome() {
    var hit = null;
    documents().some(function (doc) {
      hit = doc.querySelector(".WelcomeNP");
      return !!hit;
    });
    return hit ? norm(hit.textContent) : "";
  }
  function profile(raw) {
    var match = raw.match(/^\\s*(.*?)\\s*\\[([^\\]]+)\\]/);
    return {
      name: norm(match ? match[1] : raw),
      account: norm(match ? match[2] : "")
    };
  }
  function capturePopups() {
    windows(window).forEach(function (target) {
      try {
        if (target.__outriggerPopupCapture) return;
        target.__outriggerPopupCapture = true;
        target.open = function (url) {
          if (url) target.location.href = String(url);
          post("portal:log", {
            level: "info",
            message: "Opened BirchStreet popup in the mobile portal surface"
          });
          return target;
        };
      } catch (error) {}
    });
  }
`;

export const portalMonitorScript = `
  (function () {
    if (window.__outriggerPortalMonitor) return true;
    window.__outriggerPortalMonitor = true;
    ${portalHelpers}
    var lastWelcome = "";
    function wireErrors(target) {
      try {
        if (target.__outriggerErrorWired) return;
        target.__outriggerErrorWired = true;
        target.addEventListener("error", function (event) {
          post("portal:log", {
            level: "error",
            message: "Portal script error: " + norm(event.message || "Unknown error"),
            url: String(target.location && target.location.href || "")
          });
        });
        target.addEventListener("unhandledrejection", function (event) {
          post("portal:log", {
            level: "error",
            message: "Portal promise error: " + norm(event.reason && (event.reason.message || event.reason) || "Unknown error"),
            url: String(target.location && target.location.href || "")
          });
        });
      } catch (error) {}
    }
    function inspect() {
      windows(window).forEach(wireErrors);
      var raw = welcome();
      if (raw && raw !== lastWelcome) {
        lastWelcome = raw;
        post("portal:authenticated", { raw: raw, user: profile(raw), url: String(location.href) });
      }
    }
    inspect();
    window.__outriggerPortalMonitorTimer = setInterval(inspect, 750);
    true;
  })();
`;

export function portalStateScript(checkLoginFailure: boolean) {
  return `
    (function () {
      ${portalHelpers}
      setTimeout(function () {
        var raw = welcome();
        if (raw) {
          post("portal:authenticated", { raw: raw, user: profile(raw), url: String(location.href) });
          return;
        }
        if (!${checkLoginFailure ? "true" : "false"}) return;
        var loginDoc = documents().find(function (doc) {
          return doc.getElementById("loginID") && doc.getElementById("password");
        });
        if (loginDoc) {
          var candidates = loginDoc.querySelectorAll(
            ".error, .Error, .errorMessage, .validation-summary-errors, font[color='red']"
          );
          var message = "";
          Array.prototype.some.call(candidates, function (entry) {
            message = norm(entry.textContent);
            return !!message;
          });
          post("portal:login-failed", {
            message: message || "BirchStreet did not accept the login. Check your Login ID and password."
          });
        }
      }, 900);
      true;
    })();
  `;
}

export function loginScript(loginID: string, password: string) {
  return `
    (function () {
      ${portalHelpers}
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        var loginDoc = documents().find(function (doc) {
          return doc.getElementById("loginID") && doc.getElementById("password");
        });
        if (!loginDoc) {
          if (attempts >= 40) {
            clearInterval(timer);
            post("portal:login-failed", { message: "BirchStreet login form was not found." });
          }
          return;
        }
        var login = loginDoc.getElementById("loginID");
        var pass = loginDoc.getElementById("password");
        var subscriber = loginDoc.getElementById("subscriberID");
        var submit = loginDoc.getElementById("submitLogin") ||
          loginDoc.querySelector("button[type='submit'], input[type='submit']");
        if (!submit) {
          clearInterval(timer);
          post("portal:login-failed", { message: "BirchStreet login button was not found." });
          return;
        }
        clearInterval(timer);
        login.value = ${safe(loginID)};
        pass.value = ${safe(password)};
        if (subscriber) subscriber.value = "458";
        ["input", "change"].forEach(function (name) {
          login.dispatchEvent(new Event(name, { bubbles: true }));
          pass.dispatchEvent(new Event(name, { bubbles: true }));
        });
        post("portal:login-submitted", { loginID: ${safe(loginID)} });
        submit.click();
      }, 250);
      true;
    })();
  `;
}

type SearchDetail = {
  section: "requests" | "orders" | "items" | "orderList";
  view?: string;
  column?: string;
  query?: string;
  entry?: string;
  executeSearch?: boolean;
  autoSearchEmpty?: boolean;
};

export function searchPortalScript(detail: SearchDetail) {
  return `
    (function () {
      ${portalHelpers}
      var request = ${JSON.stringify(detail)};
      var finished = false;
      function finish(type, detail) {
        if (finished) return;
        finished = true;
        post(type, detail);
      }
      function value(row, prefix) {
        var el = row.querySelector('[id^="' + prefix + '"]');
        return el ? norm(el.textContent || el.getAttribute("value")) : "";
      }
      function plainAfter(row, prefix) {
        var cells = Array.prototype.slice.call(row.children || []);
        var start = cells.findIndex(function (cell) {
          return String(cell.id || "").indexOf(prefix) === 0;
        });
        for (var i = start + 1; i < cells.length; i++) {
          if (cells[i].id) continue;
          var text = norm(cells[i].textContent);
          if (text) return text;
        }
        return "";
      }
      function plainAfterAll(row, prefix) {
        var cells = Array.prototype.slice.call(row.children || []);
        var start = cells.findIndex(function (cell) {
          return String(cell.id || "").indexOf(prefix) === 0;
        });
        return cells.slice(start + 1).filter(function (cell) {
          return !cell.id && norm(cell.textContent);
        }).map(function (cell) {
          return norm(cell.textContent);
        });
      }
      function hasIndicator(cell) {
        if (!cell) return false;
        var marker = norm(cell.getAttribute("value") || cell.textContent);
        return !!(cell.querySelector("img") || (marker && marker !== "0"));
      }
      function dateValue(raw) {
        var text = norm(raw);
        var match = text.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})/);
        return match
          ? match[3] + "-" + match[1].padStart(2, "0") + "-" + match[2].padStart(2, "0")
          : text;
      }
      function rows(doc, prefix) {
        return Array.prototype.map.call(doc.querySelectorAll('td[id^="' + prefix + '"]'), function (cell) {
          return cell.closest("tr");
        }).filter(function (row, index, all) {
          return row && all.indexOf(row) === index;
        });
      }
      function findListDoc() {
        return documents().find(function (doc) {
          var url = "";
          try { url = String(doc.location.href); } catch (error) {}
          if (request.section === "requests") {
            return /ListType=REQ(?:&|$)/i.test(url) || !!doc.getElementById("REQ_NUMBER_TH");
          }
          if (request.section === "orders") {
            return /ListType=BUYER_PO/i.test(url) || !!doc.getElementById("PO_NUMBER_TH");
          }
          if (request.section === "items") {
            return /ListType=IMM_ITEM_LIST/i.test(url) || !!doc.getElementById("SUPER_SKU_CODE_TH");
          }
          return !!(doc.getElementById("FavoriteID") || doc.querySelector("select[name='FavoriteID']"));
        }) || null;
      }
      function clickPortalTab() {
        var wanted = request.section === "requests" ? "REQ" :
          request.section === "orders" ? "PO" :
          request.section === "items" ? "Item List" : "Order Sheet";
        var clicked = false;
        documents().some(function (doc) {
          var links = Array.prototype.slice.call(doc.querySelectorAll("a"));
          var link = links.find(function (entry) {
            return norm(entry.textContent).toLowerCase() === wanted.toLowerCase() &&
              entry.style.display !== "none";
          });
          if (!link) return false;
          link.click();
          clicked = true;
          post("portal:log", { level: "info", message: "Opened BirchStreet " + wanted + " tab" });
          return true;
        });
        return clicked;
      }
      function snapshot(doc) {
        var prefix = request.section === "requests" ? "REQ_NUMBER" :
          request.section === "orders" ? "PO_NUMBER" :
          request.section === "items" ? "SUPER_SKU_CODE" : "";
        if (!prefix) return norm(doc.body && doc.body.textContent).slice(-500);
        return rows(doc, prefix).map(function (row) { return value(row, prefix); }).join("|");
      }
      function pageInfo(doc) {
        var info = doc.getElementById("PageInfo");
        var text = info ? norm(info.textContent) : "";
        var match = text.match(/Page\\s+(\\d+)\\s+of\\s+(\\d+)/i);
        return {
          text: text,
          current: match ? Number(match[1]) : 1,
          total: match ? Number(match[2]) : 1
        };
      }
      function selectByText(select, text) {
        if (!select || !text) return false;
        var option = Array.prototype.find.call(select.options, function (entry) {
          return norm(entry.text).toLowerCase() === norm(text).toLowerCase();
        });
        if (!option) return false;
        if (select.value === option.value) return false;
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      function configureAndSearch(doc) {
        var frameWindow = doc.defaultView;
        var view = doc.getElementById("dropdownMultiPanels");
        if (view && request.view) {
          var current = norm(view.options[view.selectedIndex] && view.options[view.selectedIndex].text);
          if (current.toLowerCase() !== norm(request.view).toLowerCase()) {
            var option = Array.prototype.find.call(view.options, function (entry) {
              return norm(entry.text).toLowerCase() === norm(request.view).toLowerCase();
            });
            if (!option) throw new Error('REQ/PO view "' + request.view + '" was not found');
            view.value = option.value;
            if (frameWindow && typeof frameWindow.funcPanelChanged === "function") {
              frameWindow.funcPanelChanged(view);
            } else {
              view.dispatchEvent(new Event("change", { bubbles: true }));
            }
            return "view";
          }
        }
        if (request.executeSearch === false) {
          return "extract";
        }
        if (request.section === "orderList") {
          return "extract";
        }
        var field = doc.getElementById("SearchField");
        if (field && request.column) selectByText(field, request.column);
        var input = doc.getElementById("SearchValue");
        var list = doc.getElementById("SearchList");
        var button = doc.getElementById("searchButton");
        if (!button || (!input && !list)) throw new Error("BirchStreet search controls were not found");
        var usedList = list && list.options && list.options.length > 1 &&
          Array.prototype.some.call(list.options, function (option) {
            return norm(option.text).toLowerCase() === norm(request.query).toLowerCase() ||
              String(option.value) === String(request.query);
          });
        if (usedList) {
          var listOption = Array.prototype.find.call(list.options, function (option) {
            return norm(option.text).toLowerCase() === norm(request.query).toLowerCase() ||
              String(option.value) === String(request.query);
          });
          list.value = listOption.value;
          list.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (input) {
          input.focus();
          input.value = String(request.query || "");
          ["input", "keyup", "change"].forEach(function (name) {
            input.dispatchEvent(new Event(name, { bubbles: true }));
          });
        }
        button.click();
        return "search";
      }
      function findGridDoc() {
        return documents().find(function (doc) {
          var headers = Array.prototype.map.call(
            doc.querySelectorAll(".ag-header-cell-text"),
            function (entry) { return norm(entry.textContent); }
          );
          return headers.some(function (text) { return /^part\\s*#?$/i.test(text); }) &&
            headers.some(function (text) { return /^(quantity|order qty)$/i.test(text); });
        }) || null;
      }
      function gridColumnMap(doc) {
        var result = {};
        Array.prototype.forEach.call(doc.querySelectorAll(".ag-header-cell-text"), function (label) {
          var header = label.closest(".ag-header-cell");
          var id = header && header.getAttribute("col-id");
          if (id) result[norm(label.textContent).toLowerCase()] = id;
        });
        return result;
      }
      function gridText(row, map, names) {
        for (var i = 0; i < names.length; i++) {
          var id = map[names[i].toLowerCase()];
          var cell = id && row.querySelector('.ag-cell[col-id="' + id + '"]');
          if (cell) {
            var input = cell.querySelector("input, select");
            var text = norm(input ? input.value : cell.textContent);
            if (text) return text;
          }
        }
        return "";
      }
      function extractGrid(doc) {
        var map = gridColumnMap(doc);
        var records = Array.prototype.map.call(
          doc.querySelectorAll(".ag-center-cols-container .ag-row"),
          function (row) {
            return {
              part: gridText(row, map, ["Part #"]).replace(/^0+/, "") || "0",
              description: gridText(row, map, ["Description"]),
              uom: gridText(row, map, ["Req UOM", "UOM"]),
              quantity: Number(gridText(row, map, ["Quantity", "Order qty"]).replace(/[^0-9.-]/g, "")) || 0,
              source: gridText(row, map, ["Source type", "Source"]),
              location: request.entry || "",
              category: gridText(row, map, ["Category name", "Category"]),
              date: ""
            };
          }
        ).filter(function (row) { return row.part !== "0" || row.description; });
        var query = norm(request.query).toLowerCase();
        if (!query) return records;
        var key = /^part/i.test(request.column || "") ? "part" :
          /^description/i.test(request.column || "") ? "description" :
          /uom/i.test(request.column || "") ? "uom" :
          /quantity/i.test(request.column || "") ? "quantity" :
          /source/i.test(request.column || "") ? "source" :
          /category/i.test(request.column || "") ? "category" : "description";
        return records.filter(function (record) {
          return String(record[key] == null ? "" : record[key]).toLowerCase().indexOf(query) !== -1;
        });
      }
      function extract(doc) {
        if (request.section === "requests") {
          return rows(doc, "REQ_NUMBER").map(function (row) {
            var afterSubject = plainAfterAll(row, "SUBJECT");
            var attachment = row.querySelector('[id^="ATTACHMENT_COUNT"]');
            var note = row.querySelector('[id^="NOTE_COUNT"]');
            return {
              id: value(row, "REQ_NUMBER"),
              title: value(row, "SUBJECT"),
              area: afterSubject[0] || "",
              fromLocation: afterSubject[1] || "",
              toLocation: afterSubject[2] || "",
              hasAttachment: hasIndicator(attachment),
              hasNote: hasIndicator(note),
              amount: value(row, "TOTAL_LINE_HOME_AMT"),
              status: value(row, "STATUS"),
              tone: /approved|complete/i.test(value(row, "STATUS")) ? "green" :
                /pending|approval/i.test(value(row, "STATUS")) ? "amber" : "blue",
              date: dateValue(plainAfter(row, "REQ_NUMBER")),
              delivery: dateValue(value(row, "REQUIRED_DATE")),
              purchaseType: value(row, "PURCHASE_TYPE") || value(row, "REQ_TYPE")
            };
          });
        }
        if (request.section === "orders") {
          return rows(doc, "PO_NUMBER").map(function (row) {
            var subjectCell = row.querySelector('[id^="SUBJECT"]');
            var supplier = subjectCell && subjectCell.querySelector("b");
            var subject = subjectCell ? norm(
              Array.prototype.filter.call(subjectCell.childNodes, function (node) {
                return node.nodeType === 3;
              }).map(function (node) { return node.textContent; }).join(" ")
            ) : "";
            return {
              id: value(row, "PO_NUMBER"),
              supplier: supplier ? norm(supplier.textContent) : "",
              subject: subject || value(row, "SUBJECT"),
              amount: value(row, "TOTAL_HOME_AMT"),
              status: value(row, "STATUS"),
              date: dateValue(plainAfter(row, "PHASE_DESCRIPTION")),
              delivery: dateValue(value(row, "NEED_BY_DATE")),
              poType: value(row, "PO_TYPE")
            };
          });
        }
        if (request.section === "items") {
          return rows(doc, "SUPER_SKU_CODE").map(function (row) {
            return {
              part: value(row, "SUPER_SKU_CODE").replace(/^0+/, "") || "0",
              description: value(row, "SUPER_SKU_DESCRIPTION"),
              supplier: value(row, "SUPPLIER_NAME"),
              orderQty: Number(value(row, "ORDER_QTY").replace(/[^0-9.-]/g, "")) || 0
            };
          });
        }
        return extractGrid(doc);
      }
      var started = Date.now();
      var originalDoc = null;
      var beforeSnapshot = "";
      var phase = "locate";
      post("portal:search-status", { section: request.section, state: "loading" });
      var timer = setInterval(function () {
        try {
          var doc = request.section === "orderList" ? findGridDoc() : findListDoc();
          if (!doc) {
            if (phase === "locate") {
              clickPortalTab();
              phase = "opening";
            }
            if (Date.now() - started > 15000) {
              clearInterval(timer);
              finish("portal:search-error", {
                section: request.section,
                message: "BirchStreet " + request.section + " frame did not load"
              });
            }
            return;
          }
          if (phase === "locate" || phase === "opening") {
            beforeSnapshot = snapshot(doc);
            originalDoc = doc;
            var action = configureAndSearch(doc);
            phase = action === "view" ? "view-changing" :
              action === "extract" ? "extracting" : "searching";
            started = Date.now();
            return;
          }
          if (phase === "view-changing") {
            if (doc !== originalDoc || Date.now() - started > 2500) {
              beforeSnapshot = snapshot(doc);
              originalDoc = doc;
              var nextAction = configureAndSearch(doc);
              phase = nextAction === "extract" ? "extracting" : "searching";
              started = Date.now();
            }
            return;
          }
          var changed = doc !== originalDoc || snapshot(doc) !== beforeSnapshot;
          if (phase === "extracting" && Date.now() - started > 900) {
            var extracted = extract(doc);
            if (request.autoSearchEmpty && extracted.length === 0) {
              request.query = request.query || "0";
              request.column = request.section === "requests" ? "REQ number" : "PO number";
              request.executeSearch = true;
              beforeSnapshot = snapshot(doc);
              originalDoc = doc;
              configureAndSearch(doc);
              phase = "searching";
              started = Date.now();
              post("portal:log", {
                level: "info",
                message: "Panel was empty; searched BirchStreet with value 0"
              });
              return;
            }
            clearInterval(timer);
            finish("portal:search-results", {
              section: request.section,
              records: extracted,
              count: extracted.length,
              page: pageInfo(doc)
            });
            return;
          }
          if (phase === "searching" && (changed || Date.now() - started > 7000)) {
            clearInterval(timer);
            var result = extract(doc);
            finish("portal:search-results", {
              section: request.section,
              records: result,
              count: result.length,
              page: pageInfo(doc)
            });
          }
          if (Date.now() - started > 15000) {
            clearInterval(timer);
            finish("portal:search-error", {
              section: request.section,
              message: "BirchStreet search timed out while waiting for its iframe"
            });
          }
        } catch (error) {
          clearInterval(timer);
          finish("portal:search-error", {
            section: request.section,
            message: String(error && error.message || error)
          });
        }
      }, 250);
      true;
    })();
  `;
}

export const extractOrderEntriesScript = `
  (function () {
    ${portalHelpers}
    var attempts = 0;
    var timer = setInterval(function () {
      attempts += 1;
      var entries = [];
      var found = documents().some(function (doc) {
        var options = doc.querySelectorAll(".selectize-dropdown-content .option[data-value]");
        var hasEntryPlaceholder = Array.prototype.some.call(options, function (option) {
          return /^Select Entry$/i.test(norm(option.textContent));
        });
        if (!hasEntryPlaceholder) {
          var input = doc.getElementById("FavoriteID-selectized");
          var opener = input && input.closest(".selectize-input");
          if (opener) opener.click();
          return false;
        }
        entries = Array.prototype.map.call(options, function (option) {
          return { value: option.getAttribute("data-value"), label: norm(option.textContent) };
        }).filter(function (option) {
          return option.value && option.value !== "-1" && option.label &&
            !/^Select (Entry|Location)$/i.test(option.label);
        });
        return true;
      });
      if (found || attempts >= 60) {
        clearInterval(timer);
        post("portal:order-sheet-entries", { entries: entries });
        if (!found) {
          post("portal:log", {
            level: "error",
            message: "Order Sheet Select Entry control did not load"
          });
        }
      }
    }, 250);
    true;
  })();
`;

export function openPortalTabScript(label: string) {
  return `
    (function () {
      ${portalHelpers}
      var wanted = ${safe(label)};
      var wantedLabels = wanted === "Inventory" ? ["inventory", "item list"] : [wanted.toLowerCase()];
      var clicked = false;
      documents().some(function (doc) {
        var link = Array.prototype.find.call(doc.querySelectorAll("a"), function (entry) {
          return wantedLabels.indexOf(norm(entry.textContent).toLowerCase()) !== -1 &&
            entry.style.display !== "none";
        });
        if (!link) return false;
        link.click();
        clicked = true;
        return true;
      });
      post("portal:log", {
        level: clicked ? "info" : "error",
        message: clicked ? "Opened BirchStreet " + wanted + " tab" : wanted + " tab was not found"
      });
      true;
    })();
  `;
}

export function selectOrderEntryScript(entry: string) {
  return `
    (function () {
      ${portalHelpers}
      var target = ${safe(entry)};
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        var selected = documents().some(function (doc) {
          var input = doc.getElementById("FavoriteID-selectized");
          var control = input && input.closest(".selectize-control");
          var options = (control || doc).querySelectorAll(
            ".selectize-dropdown-content .option[data-value]"
          );
          var option = Array.prototype.find.call(options, function (entry) {
            return entry.getAttribute("data-value") === target || norm(entry.textContent) === target;
          });
          if (!option) {
            var opener = input && input.closest(".selectize-input");
            if (opener) opener.click();
            return false;
          }
          var original = control && control.querySelector("select");
          try {
            if (original && original.selectize) {
              original.selectize.setValue(option.getAttribute("data-value"));
            } else {
              option.click();
            }
          } catch (error) {
            option.click();
          }
          return true;
        });
        if (selected || attempts >= 30) {
          clearInterval(timer);
          post("portal:log", {
            level: selected ? "info" : "error",
            message: selected ? "Selected live Order Sheet entry" : "Order Sheet entry was not found"
          });
        }
      }, 200);
      true;
    })();
  `;
}

export function paginatePortalScript(
  section: "requests" | "orders",
  direction: "previous" | "next",
) {
  return `
    (function () {
      ${portalHelpers}
      var prefix = ${safe(section === "requests" ? "REQ_NUMBER" : "PO_NUMBER")};
      var id = ${safe(direction === "previous" ? "findprev" : "findnext")};
      var doc = documents().find(function (entry) {
        return !!entry.querySelector('td[id^="' + prefix + '"]') && !!entry.getElementById(id);
      });
      if (!doc) {
        post("portal:search-error", { section: ${safe(section)}, message: "BirchStreet page control was not found" });
        return true;
      }
      var before = norm(doc.getElementById("PageInfo") && doc.getElementById("PageInfo").textContent);
      doc.getElementById(id).click();
      var started = Date.now();
      var timer = setInterval(function () {
        var nextDoc = documents().find(function (entry) {
          return !!entry.querySelector('td[id^="' + prefix + '"]') && !!entry.getElementById("PageInfo");
        });
        var after = nextDoc && norm(nextDoc.getElementById("PageInfo").textContent);
        if (nextDoc && (after !== before || Date.now() - started > 5000)) {
          clearInterval(timer);
          post("portal:pagination-ready", { section: ${safe(section)} });
        }
      }, 250);
      true;
    })();
  `;
}

export function documentActionScript(
  section: "requests" | "orders",
  documentNumber: string,
  action: string,
) {
  return `
    (function () {
      ${portalHelpers}
      var prefix = ${safe(section === "requests" ? "REQ_NUMBER" : "PO_NUMBER")};
      var number = ${safe(documentNumber)};
      var action = ${safe(action)};
      capturePopups();
      var doc = documents().find(function (entry) {
        return Array.prototype.some.call(entry.querySelectorAll('td[id^="' + prefix + '"]'), function (cell) {
          return norm(cell.textContent) === number;
        });
      });
      if (!doc) {
        post("portal:log", { level: "error", message: "Live document row was not found for " + number });
        return true;
      }
      var cell = Array.prototype.find.call(doc.querySelectorAll('td[id^="' + prefix + '"]'), function (entry) {
        return norm(entry.textContent) === number;
      });
      var row = cell && cell.closest("tr");
      var radio = row && row.querySelector('input[type="radio"][id^="RB"]');
      if (radio) radio.click();
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        if (radio && !radio.checked && attempts < 50) return;
        var ids = {
          "Submit": ${safe(section === "requests" ? "SubmitREQ" : "SubmitPO")},
          "Print w/Details": "Print2",
          "Header Update": "HeaderValue",
          "Attachments": "Attach",
          "Approval Detail": "APPROVAL_ID",
          "Approval Details": "APPROVAL_ID",
          "Receive": "LoadReceive",
          "Fulfill REQ": "FullFill",
          "Attachment": "Attach",
          "Budget Impact": "GlImpact",
          "Notes": "Notes",
          "History": "History",
          "Receiving History": "LAUNCH_RECONCILE",
          "Checkbook": "BUDGET_DRILLDOWN",
          "Print / View / Edit": "Print/View"
        };
        var control = doc.getElementById(ids[action] || action);
        if (!control && action === "Print w/Details") {
          control = Array.prototype.find.call(doc.querySelectorAll("button,input[type='button']"), function (entry) {
            return /Print(?:REQ|PODoc)\\(true\\)/i.test(entry.getAttribute("onclick") || "");
          });
        }
        if (control) {
          clearInterval(timer);
          control.click();
          post("portal:log", { level: "info", message: action + " opened for " + number });
        } else if (attempts >= 50) {
          clearInterval(timer);
          post("portal:log", { level: "error", message: action + " is not available for " + number });
        }
      }, 100);
      true;
    })();
  `;
}

export const mobilePortalScript = `
  (function () {
    ${portalHelpers}
    var css = \`
      html,body{max-width:100%!important;min-width:0!important;overflow-x:hidden!important}
      body{margin:0!important;padding:8px!important;font:14px/1.45 Arial,sans-serif!important;background:#f4f6f5!important;color:#172534!important}
      table{width:100%!important;max-width:100%!important;table-layout:fixed!important} td,th{height:auto!important;white-space:normal!important;word-break:break-word!important}
      input:not([type=hidden]),select,textarea,button{min-height:42px!important;max-width:100%!important;font-size:16px!important;box-sizing:border-box!important}
      input[type=radio],input[type=checkbox]{min-width:24px!important;min-height:24px!important}
      button,input[type=button],input[type=submit]{padding:8px 12px!important;margin:3px!important;border-radius:8px!important}
      iframe,frame{max-width:100%!important}
      .dhtmlwindow,.ui-dialog,.ui-dialog-content,[role=dialog]{left:0!important;right:0!important;top:0!important;width:100vw!important;max-width:100vw!important;height:auto!important;max-height:92vh!important;overflow:auto!important;box-sizing:border-box!important}
      #toolDiv,#toolDiv0{position:relative!important;left:auto!important;top:auto!important;width:100%!important;height:auto!important;max-height:none!important;overflow:auto!important}
      .NavList,.CellH,.navColHead,.navColHeadC,.navColHeadR{font-size:12px!important}
      form,div{max-width:100%;box-sizing:border-box}
      @media(max-width:600px){
        table[width]{width:100%!important}
        td.Captions{display:block!important;width:100%!important;padding-top:8px!important;font-weight:700!important}
        td.Captions+td{display:block!important;width:100%!important}
        .Toolbar{position:sticky!important;top:0!important;z-index:50!important;background:#f4f6f5!important}
      }
    \`;
    function styleDoc(doc) {
      try {
        if (!doc || doc.getElementById("outrigger-mobile-portal-style")) return;
        var style = doc.createElement("style");
        style.id = "outrigger-mobile-portal-style";
        style.textContent = css;
        (doc.head || doc.documentElement).appendChild(style);
      } catch (error) {}
    }
    function apply() {
      capturePopups();
      documents().forEach(styleDoc);
    }
    apply();
    if (!window.__outriggerMobileStyleTimer) {
      window.__outriggerMobileStyleTimer = setInterval(apply, 700);
    }
    true;
  })();
`;

export function openDocumentScript(section: "requests" | "orders", documentNumber: string) {
  return `
    (function () {
      ${portalHelpers}
      var section = ${safe(section)};
      var number = ${safe(documentNumber)};
      capturePopups();
      var prefix = section === "requests" ? "REQ_NUMBER" : "PO_NUMBER";
      var doc = documents().find(function (entry) {
        return Array.prototype.some.call(entry.querySelectorAll('td[id^="' + prefix + '"]'), function (cell) {
          return norm(cell.textContent) === number;
        });
      });
      if (!doc) {
        post("portal:surface-error", { message: "The live row for " + number + " is no longer on this page." });
        return true;
      }
      var cell = Array.prototype.find.call(doc.querySelectorAll('td[id^="' + prefix + '"]'), function (entry) {
        return norm(entry.textContent) === number;
      });
      var row = cell.closest("tr");
      var radio = row && row.querySelector('input[type="radio"][id^="RB"]');
      if (radio) radio.click();
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        if (radio && !radio.checked && attempts < 50) return;
        var control = section === "requests"
          ? doc.getElementById("Print2")
          : doc.getElementById("Print/View");
        if (!control) {
          control = Array.prototype.find.call(doc.querySelectorAll("button,input[type='button']"), function (entry) {
            return section === "requests"
              ? /PrintREQ\\(true\\)/i.test(entry.getAttribute("onclick") || "")
              : /PrintPODoc\\(false\\)/i.test(entry.getAttribute("onclick") || "");
          });
        }
        if (!control) {
          if (attempts < 50) return;
          clearInterval(timer);
          post("portal:surface-error", { message: "Print w/Details is not available for " + number });
          return;
        }
        clearInterval(timer);
        control.click();
        post("portal:surface-ready", { title: number, section: section });
      }, 100);
      true;
    })();
  `;
}

export function discoverDocumentActionsScript(
  section: "requests" | "orders",
  documentNumber: string,
) {
  return `
    (function () {
      ${portalHelpers}
      var section = ${safe(section)};
      var number = ${safe(documentNumber)};
      var prefix = section === "requests" ? "REQ_NUMBER" : "PO_NUMBER";
      var doc = documents().find(function (entry) {
        return Array.prototype.some.call(entry.querySelectorAll('td[id^="' + prefix + '"]'), function (cell) {
          return norm(cell.textContent) === number;
        });
      });
      if (!doc) {
        post("portal:document-actions", { section: section, documentNumber: number, actions: [], error: "Live row not found" });
        return true;
      }
      var cell = Array.prototype.find.call(doc.querySelectorAll('td[id^="' + prefix + '"]'), function (entry) {
        return norm(entry.textContent) === number;
      });
      var row = cell.closest("tr");
      var radio = row && row.querySelector('input[type="radio"][id^="RB"]');
      if (radio) radio.click();
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        if (radio && !radio.checked && attempts < 50) return;
        clearInterval(timer);
        var allowed = section === "requests"
          ? ["SubmitREQ","Print2","APPROVAL_ID"]
          : ["SubmitPO","LoadReceive","Print/View","HeaderValue","Attach","GlImpact","APPROVAL_ID","Notes","History","LAUNCH_RECONCILE","BUDGET_DRILLDOWN"];
        var actions = [];
        function add(control, fallback) {
          if (!control || control.disabled || control.getAttribute("aria-disabled") === "true") return;
          var label = norm(control.textContent || control.value || fallback);
          if (!label || actions.some(function (entry) { return entry.label === label; })) return;
          var destructive = /submit|approve|disapprove|fulfill|receive|update|delete|reset|clear|cancel/i.test(label);
          actions.push({
            id: control.id || label,
            label: label,
            destructive: destructive,
            readOnly: !destructive,
            enabled: true
          });
        }
        allowed.forEach(function (id) { add(doc.getElementById(id), id); });
        Array.prototype.forEach.call(doc.querySelectorAll("button,input[type='button']"), function (control) {
          var onclick = control.getAttribute("onclick") || "";
          if (/Print(?:REQ|PODoc)\\(true\\)/i.test(onclick)) add(control, "Print w/Details");
        });
        post("portal:document-actions", {
          section: section,
          documentNumber: number,
          actions: actions
        });
      }, 100);
      true;
    })();
  `;
}

export function selectizeOptionsScript(kind: "inventory" | "orderSheet") {
  return `
    (function () {
      ${portalHelpers}
      var kind = ${safe(kind)};
      var placeholder = kind === "inventory" ? /^Select Location$/i : /^Select Entry$/i;
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        var payload = null;
        documents().some(function (doc) {
          var input = doc.getElementById("FavoriteID-selectized");
          if (!input) return false;
          var control = input.closest(".selectize-control") || doc;
          var opener = input.closest(".selectize-input");
          if (opener) opener.click();
          var options = control.querySelectorAll(".selectize-dropdown-content .option[data-value]");
          if (!Array.prototype.some.call(options, function (entry) { return placeholder.test(norm(entry.textContent)); })) return false;
          payload = Array.prototype.map.call(options, function (entry) {
            return { value: String(entry.getAttribute("data-value") || ""), label: norm(entry.textContent) };
          }).filter(function (entry) { return entry.value && entry.value !== "-1" && !placeholder.test(entry.label); });
          return true;
        });
        if (payload || attempts >= 60) {
          clearInterval(timer);
          post("portal:selectize-options", {
            kind: kind,
            options: payload || [],
            error: payload ? "" : "The live " + kind + " dropdown did not load"
          });
        }
      }, 250);
      true;
    })();
  `;
}

export function selectSelectizeOptionScript(
  kind: "inventory" | "orderSheet",
  value: string,
  label: string,
) {
  return `
    (function () {
      ${portalHelpers}
      var kind = ${safe(kind)};
      var wantedValue = ${safe(value)};
      var wantedLabel = ${safe(label)};
      var placeholder = kind === "inventory" ? /^Select Location$/i : /^Select Entry$/i;
      var attempts = 0;
      var timer = setInterval(function () {
        attempts += 1;
        var selected = documents().some(function (doc) {
          var input = doc.getElementById("FavoriteID-selectized");
          if (!input) return false;
          var control = input.closest(".selectize-control") || doc;
          var options = control.querySelectorAll(".selectize-dropdown-content .option[data-value]");
          if (!Array.prototype.some.call(options, function (entry) { return placeholder.test(norm(entry.textContent)); })) {
            var opener = input.closest(".selectize-input");
            if (opener) opener.click();
            return false;
          }
          var option = Array.prototype.find.call(options, function (entry) {
            return entry.getAttribute("data-value") === wantedValue || norm(entry.textContent) === wantedLabel;
          });
          if (!option) return false;
          var original = control.querySelector("select");
          if (original && original.selectize) original.selectize.setValue(option.getAttribute("data-value"));
          else option.click();
          return true;
        });
        if (selected || attempts >= 40) {
          clearInterval(timer);
          post(selected ? "portal:selectize-selected" : "portal:search-error", {
            section: kind === "inventory" ? "items" : "orderList",
            kind: kind,
            value: wantedValue,
            label: wantedLabel,
            message: selected ? "" : "The live dropdown option was not found"
          });
        }
      }, 200);
      true;
    })();
  `;
}

export function gridOperationScript(detail: {
  section: "items" | "orderList";
  entryValue?: string;
  entryLabel?: string;
  column?: string;
  query?: string;
  clear?: boolean;
}) {
  return `
    (function () {
      ${portalHelpers}
      var request = ${JSON.stringify(detail)};
      var started = Date.now();
      function visible(el) {
        if (!el) return false;
        var rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }
      function clickReal(el) {
        if (!el) return;
        var rect = el.getBoundingClientRect();
        ["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function (type) {
          var Ctor = type.indexOf("pointer") === 0 && window.PointerEvent ? window.PointerEvent : MouseEvent;
          el.dispatchEvent(new Ctor(type, {
            bubbles: true, cancelable: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            button: 0
          }));
        });
      }
      function gridDoc() {
        return documents().find(function (doc) {
          var labels = Array.prototype.map.call(doc.querySelectorAll(".ag-header-cell-text"), function (entry) {
            return norm(entry.textContent);
          });
          var hasPart = labels.some(function (text) { return /^Part\\s*#?$/i.test(text); });
          if (!hasPart) return false;
          if (request.section === "items") {
            return labels.some(function (text) { return /^Supplier name$/i.test(text); }) &&
              labels.some(function (text) { return /^Order qty$/i.test(text); });
          }
          var frameName = "";
          try { frameName = String(doc.defaultView && doc.defaultView.name || ""); } catch (error) {}
          return frameName === "OrderSheetTab" ||
            labels.some(function (text) { return /^(Quantity|Req UOM)$/i.test(text); });
        }) || null;
      }
      function headers(doc) {
        return Array.prototype.map.call(doc.querySelectorAll(".ag-header-cell-text"), function (label) {
          var head = label.closest(".ag-header-cell");
          return { label: norm(label.textContent), colId: head ? String(head.getAttribute("col-id") || "") : "" };
        }).filter(function (entry) { return entry.label && entry.colId; });
      }
      function extract(doc) {
        var hs = headers(doc);
        var rows = Array.prototype.map.call(doc.querySelectorAll(".ag-center-cols-container .ag-row"), function (row) {
          var record = {};
          hs.forEach(function (header) {
            var cell = row.querySelector('.ag-cell[col-id="' + header.colId + '"]');
            if (!cell) return;
            var input = cell.querySelector("input,select,textarea");
            record[header.label] = norm(input ? input.value : cell.textContent);
          });
          record.__rowIndex = Number(row.getAttribute("row-index") || 0);
          return record;
        }).filter(function (row) { return Object.keys(row).length > 1; });
        return { headers: hs, records: rows };
      }
      function finish(doc) {
        var viewport = doc.querySelector(".ag-body-viewport,.ag-center-cols-viewport");
        var originalScroll = viewport ? viewport.scrollTop : 0;
        var collected = {};
        var iterations = 0;
        function capture() {
          var current = extract(doc);
          current.records.forEach(function (record) {
            var key = String(record.__rowIndex) + "|" + String(record["Part #"] || "");
            collected[key] = record;
          });
          iterations += 1;
          var atBottom = !viewport ||
            viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2 ||
            iterations >= 400;
          if (!atBottom) {
            viewport.scrollTop = Math.min(
              viewport.scrollHeight,
              viewport.scrollTop + Math.max(80, Math.floor(viewport.clientHeight * 0.8))
            );
            viewport.dispatchEvent(new Event("scroll", { bubbles: true }));
            setTimeout(capture, 80);
            return;
          }
          if (viewport) {
            viewport.scrollTop = originalScroll;
            viewport.dispatchEvent(new Event("scroll", { bubbles: true }));
          }
          var result = extract(doc);
          var allRecords = Object.keys(collected).map(function (key) { return collected[key]; });
          var normalized = allRecords.map(function (record) {
            if (request.section === "items") {
              return {
                part: String(record["Part #"] || "").replace(/^0+/, "") || "0",
                description: record.Description || "",
                supplier: record["Supplier name"] || "",
                orderQty: Number(String(record["Order qty"] || "0").replace(/[^0-9.-]/g, "")) || 0
              };
            }
            return {
              part: String(record["Part #"] || "").replace(/^0+/, "") || "0",
              description: record.Description || "",
              uom: record["Req UOM"] || record.UOM || "",
              quantity: Number(String(record.Quantity || record["Order qty"] || "0").replace(/[^0-9.-]/g, "")) || 0,
              source: record["Source type"] || record.Source || "",
              location: request.entryLabel || "",
              category: record["Category name"] || record.Category || "",
              date: ""
            };
          });
          post("portal:search-results", {
            section: request.section,
            records: normalized,
            headers: result.headers,
            count: normalized.length,
            entry: { value: request.entryValue || "", label: request.entryLabel || "" }
          });
        }
        capture();
      }
      post("portal:search-status", { section: request.section, state: "loading" });
      var timer = setInterval(function () {
        try {
          var doc = gridDoc();
          if (!doc) {
            if (Date.now() - started > 18000) {
              clearInterval(timer);
              post("portal:search-error", { section: request.section, message: "The live AG Grid did not load" });
            }
            return;
          }
          if (!request.query && !request.clear) {
            clearInterval(timer);
            finish(doc);
            return;
          }
          var wanted = norm(request.column || "Part #").toLowerCase();
          var label = Array.prototype.find.call(doc.querySelectorAll(".ag-header-cell-text"), function (entry) {
            return norm(entry.textContent).toLowerCase() === wanted;
          });
          if (!label) throw new Error('Grid column "' + request.column + '" was not found');
          var header = label.closest(".ag-header-cell");
          var menu = header && header.querySelector('[ref="eMenu"],.ag-header-cell-menu-button');
          clickReal(menu);
          setTimeout(function () {
            var clear = Array.prototype.find.call(doc.querySelectorAll("button"), function (entry) {
              return visible(entry) && /clear filter/i.test(norm(entry.textContent));
            });
            if (request.clear) {
              if (clear) clear.click();
              setTimeout(function () { finish(doc); }, 900);
              return;
            }
            if (clear) clear.click();
            var input = Array.prototype.find.call(
              doc.querySelectorAll('input.ag-text-field-input[placeholder="Filter..."]'),
              visible
            );
            if (!input) throw new Error("The live grid filter input did not open");
            input.value = String(request.query || "");
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            var apply = Array.prototype.find.call(doc.querySelectorAll("button"), function (entry) {
              return visible(entry) && /^apply filter$/i.test(norm(entry.textContent));
            });
            if (!apply) throw new Error("The live Apply Filter button was not found");
            apply.click();
            setTimeout(function () { finish(doc); }, 1100);
          }, 350);
          clearInterval(timer);
        } catch (error) {
          clearInterval(timer);
          post("portal:search-error", {
            section: request.section,
            message: String(error && error.message || error)
          });
        }
      }, 250);
      true;
    })();
  `;
}

export const portalLogoutScript = `
  (function () {
    ${portalHelpers}
    var clicked = false;
    documents().some(function (doc) {
      var control = Array.prototype.find.call(doc.querySelectorAll("a,button,input[type='button']"), function (entry) {
        return /^log\\s*out$|^sign\\s*out$/i.test(norm(entry.textContent || entry.value));
      });
      if (!control) return false;
      control.click();
      clicked = true;
      return true;
    });
    try { localStorage.clear(); sessionStorage.clear(); } catch (error) {}
    post("portal:log", { level: "info", message: clicked ? "Live BirchStreet logout requested" : "Portal logout control was not found" });
    true;
  })();
`;

export function printDetailsScript(documentNumber: string) {
  return `
    (function () {
      ${portalHelpers}
      var docs = documents();
      docs.forEach(function (doc) {
        var rows = doc.querySelectorAll("tr");
        for (var i = 0; i < rows.length; i++) {
          if (norm(rows[i].textContent).indexOf(${safe(documentNumber)}) !== -1) {
            var selector = rows[i].querySelector("input[type='radio'], input[type='checkbox']");
            if (selector && !selector.checked) selector.click();
            rows[i].click();
            break;
          }
        }
      });
      setTimeout(function () {
        docs.some(function (doc) {
          var controls = doc.querySelectorAll("button, a, input[type='button']");
          for (var i = 0; i < controls.length; i++) {
            var text = norm(controls[i].textContent || controls[i].value);
            if (/print\\s*w\\/\\s*details/i.test(text) || /print\\s*\\/\\s*view\\s*\\/\\s*edit/i.test(text)) {
              controls[i].click();
              return true;
            }
          }
          return false;
        });
      }, 250);
      true;
    })();
  `;
}
