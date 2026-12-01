// Minimal BirchStreet look-alike used to test the portal agent end to end.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4777);
const PAGE_SIZE = 25;

const statuses = [
  ["12", "Approval pending"],
  ["40", "Document generated"],
  ["87", "Completely fulfilled"],
  ["85", "Awaiting fulfillment"],
  ["14", "Approved"],
  ["1", "New"],
];
const depts = ["MAM ACCOUNTING", "MAM MAINTENANCE", "MAM HUMAN RESOURCES", "MAM MAIN KITCHEN"];
const locations = ["MAM STORE MAIN- GENERAL", "MAM STORE MAIN- FOOD", "MAM STORE MAIN- BEVERAGE"];

const reqs = Array.from({ length: 60 }, (_, i) => {
  const [code, status] = statuses[i % statuses.length];
  const day = String(28 - (i % 27)).padStart(2, "0");
  return {
    REQ_NUMBER: `REQ-MAM-0000${40100 - i}`,
    REQ_DATE: `11/${day}/2026 1${i % 10}:0${i % 6}:00`,
    REQUIRED_DATE: `11/${day}/2026`,
    REQ_TYPE: i % 3 ? "Storeroom" : "Standard",
    STATUS: status,
    STATUS_CODE: code,
    PURCHASE_TYPE: ["General", "Food", "Beverage"][i % 3],
    SUBJECT: `Store order ${i + 1} - ${["linen", "produce", "soft drinks", "spare parts"][i % 4]}`,
    DEPARTMENT_NAME: depts[i % depts.length],
    LOCATION_NAME: locations[i % locations.length],
    TO_LOCATION_NAME: depts[(i + 1) % depts.length],
    TOTAL_LINE_HOME_AMT: `$${(59.21 + i * 13.7).toFixed(2)}`,
    mine: i % 2 === 0,
  };
});

const pos = Array.from({ length: 40 }, (_, i) => {
  const day = String(28 - (i % 27)).padStart(2, "0");
  return {
    PO_NUMBER: `PO-MAM-0000${22650 - i}`,
    PO_TYPE: i % 2 ? "Storeroom" : "Standard",
    STATUS: ["Approval pending", "Approved", "Receiving Complete", "Transmitted to supplier"][i % 4],
    SUBJECT: `Store order ${i + 1}`,
    SUPPLIER: ["AIRSEAFOODS GMBH", "LYCORN MALDIVES PVT LTD", "CHEF 2 CHEF LLC"][i % 3],
    PO_DATE: `11/${day}/2026`,
    NEED_BY_DATE: `11/${day}/2026`,
    TOTAL_TRX_AMT: `€${(300.6 + i * 20).toFixed(2)}`,
    TOTAL_HOME_AMT: `$${(335.53 + i * 22).toFixed(2)}`,
    mine: i % 3 !== 0,
  };
});

const items = Array.from({ length: 80 }, (_, i) => ({
  SUPER_SKU_CODE: `0000000000${13205 + i}`,
  BASE_UOM: ["EA", "KG", "LTR", "BOX"][i % 4],
  SUPER_SKU_DESCRIPTION: `${["ALMOND", "WHITE ENVELOP", "GREEN TEA", "ROCK SALT", "BOSCH GRINDER"][i % 5]} ITEM ${i + 1}`,
  PART_CATEGORY_ID: String(1000150 + (i % 7)),
  CATEGORY_NAME: ["Food", "Stationery", "Beverage", ""][i % 4],
  PART_COMMODITY: "",
}));

const approvals = Array.from({ length: 6 }, (_, i) => ({
  APPROVER_RESPONSE: "Approval pending",
  DOCUMENT_TYPE: i % 2 ? "PO" : "REQ",
  DOCUMENT_NUMBER: i % 2 ? `PO-MAM-0000${22700 + i}` : `REQ-MAM-0000${40200 + i}`,
  DOCUMENT_DATE: "11/20/2026",
  NEED_BY_DATE: "11/22/2026",
  FULL_NAME: "Hansika Thilakarathna",
  SUBJECT: `Approval request ${i + 1}`,
  TOTAL_APPROVAL_TRX_AMT: `$${(120 + i * 5).toFixed(2)}`,
}));

const LISTS = {
  REQ: {
    title: "REQ",
    key: "REQ_NUMBER",
    data: reqs,
    panels: [
      ["11810", "All My REQ's", (r) => r.mine],
      ["11843", "My In Process REQ's", (r) => r.mine && r.STATUS_CODE === "12"],
      ["11859", "All Approved REQ's", (r) => r.STATUS_CODE === "14"],
      ["11844", "My Completed REQ's", (r) => r.mine && r.STATUS_CODE === "87"],
      ["12273", "Awaiting Fulfillment", (r) => r.STATUS_CODE === "85"],
      ["11846", "All REQ's", () => true, true],
    ],
    fields: [
      ["DEPARTMENT_NAME", "Dept name"],
      ["REQ_NUMBER", "REQ number"],
      ["STATUS", "Status"],
      ["SUBJECT", "Subject"],
    ],
    columns: [
      ["REQ_NUMBER", "REQ number", true],
      ["REQ_DATE", "REQ date", false],
      ["REQUIRED_DATE", "Req delivery", true],
      ["REQ_TYPE", "Type", true],
      ["STATUS", "Status", true],
      ["PURCHASE_TYPE", "Purchase type", true],
      ["PROJECT_CODE", "Project code", true, true],
      ["SUBJECT", "Subject", true],
      ["DEPARTMENT_NAME", "Dept name", false],
      ["LOCATION_NAME", "From location", false],
      ["TO_LOCATION_NAME", "To location", false],
      ["TOTAL_LINE_HOME_AMT", "Home cur.", true],
    ],
    toolbar: [
      ["SubmitREQ", "Submit", "DocSubmit(this)"],
      ["Print2", "Print w/Details", "PrintREQ(true)"],
      ["Attach", "Attachment", "Attachment(this)"],
      ["HeaderValue", "Header Update", "REQHeaderUpdate(this)"],
      ["FullFill", "Fulfill REQ", "FullFillREQ(this)"],
    ],
    menus: [
      ["Actions", [["COPY_REQ", "Copy REQ", "CopyREQ()"], ["DELETE_REQ", "Delete REQ", "DeleteREQ()"]]],
      ["Info", [["APPROVAL_ID", "Approval Detail", "ApprovalREQHist()"], ["History", "History", "ShowHistory()"]]],
    ],
  },
  BUYER_PO: {
    title: "PO",
    key: "PO_NUMBER",
    data: pos,
    panels: [
      ["12179", "My Last 30 Days PO's", (r) => r.mine],
      ["11809", "All My PO's", (r) => r.mine],
      ["11841", "All PO's", () => true, true],
    ],
    fields: [
      ["PO_NUMBER", "PO number"],
      ["SUPPLIER_NAME", "Supplier name"],
    ],
    columns: [
      ["PO_NUMBER", "PO number", true],
      ["PO_TYPE", "PO Type", true, true],
      ["STATUS", "PO Status", true],
      ["SUBJECT", "Subj / Supplier", true],
      ["PO_DATE", "PO date", false],
      ["NEED_BY_DATE", "Req delivery", true],
      ["TOTAL_TRX_AMT", "PO Total", false],
      ["TOTAL_HOME_AMT", "Home cur.", true],
    ],
    toolbar: [
      ["SubmitPO", "Submit", "DocSubmit(this)"],
      ["LoadReceive", "Receive", "Receive(this)"],
      ["", "Print w/Details", "PrintPODoc(true)"],
      ["HeaderValue", "Header Update", "HeaderUpdate(this)"],
    ],
    menus: [["Info", [["Print/View", "Print / View / Edit", "PrintPODoc(false)"], ["APPROVAL_ID", "Approval Details", "ApprovalPOHist()"]]]],
  },
  APPROVAL: {
    title: "Approvals",
    key: "DOCUMENT_NUMBER",
    data: approvals,
    panels: [
      ["11811", "Pending approval", () => true],
      ["11848", "Approved", () => false],
    ],
    fields: [
      ["DOCUMENT_NUMBER", "Doc number"],
      ["SUBJECT", "Subj / Supplier"],
    ],
    columns: [
      ["APPROVER_RESPONSE", "Status", true],
      ["DOCUMENT_TYPE", "Doc type", true],
      ["DOCUMENT_NUMBER", "Doc number", true],
      ["DOCUMENT_DATE", "Doc Date", true],
      ["NEED_BY_DATE", "Req deliv date", true],
      ["FULL_NAME", "Submitter / Property", true],
      ["SUBJECT", "Subj / Supplier", true],
      ["TOTAL_APPROVAL_TRX_AMT", "Total amount", true],
    ],
    toolbar: [
      ["ApprovalToolTab", "Approve", "ApproveDoc()"],
      ["DisApprovalToolTab", "Disapprove", "DisapproveDoc()"],
    ],
    menus: [["Info", [["PRINT_WITH_DETAIL", "Print w/Details", "PrintApproval()"], ["Approval Detail", "Approval Detail", "ApprovalHist()"]]]],
  },
  IMM_ITEM_LIST: {
    title: "Local items",
    key: "SUPER_SKU_CODE",
    data: items,
    panels: [],
    fields: [
      ["BASE_UOM", "Base UOM"],
      ["CATEGORY_NAME", "Category name"],
      ["SUPER_SKU_DESCRIPTION", "Description"],
      ["SUPER_SKU_CODE", "Part #"],
    ],
    columns: [
      ["SUBSCRIBER_ID", "Subscriber ID", true, true],
      ["SUPER_SKU_CODE", "Part #", true],
      ["BASE_UOM", "Base UOM", true],
      ["SUPER_SKU_DESCRIPTION", "Description", true],
      ["PART_CATEGORY_ID", "Category ID", true],
      ["CATEGORY_NAME", "Category name", true],
      ["PART_COMMODITY", "Commodity", true],
    ],
    toolbar: [
      ["immItemRequestForm", "Item Request", "ItemRequest()"],
      ["addItem", "Add to OS", "AddToOS()"],
    ],
    menus: [],
    checkbox: true,
  },
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

function cookies(req) {
  return Object.fromEntries(
    String(req.headers.cookie || "")
      .split(/;\s*/)
      .filter(Boolean)
      .map((part) => part.split("=")),
  );
}

function loginPage(message = "") {
  return `<html><head><title>Login Window</title></head><body id="mainBody">
<form name="LoginForm" id="SaveForm" method="post" action="login.jsp" enctype="application/x-www-form-urlencoded">
<table><tr><td id="loginIDMesg">Login ID:</td><td><input type="text" maxlength="40" value="" name="loginID" id="loginID"></td></tr>
<tr><td id="passwordMesg">Password:</td><td><input type="password" maxlength="32" value="" name="password" id="password"></td></tr>
<tr id="subscriberIDTR" style="display: none;"><td>Subscriber ID:</td><td><input type="text" value="" name="subscriberID" id="subscriberID"></td></tr>
<tr><td></td><td><input type="submit" value="Login" name="submitLogin" id="submitLogin"></td></tr></table>
<div id="accorMesg" style="color:red">${esc(message)}</div>
</form></body></html>`;
}

const frameset = `<!DOCTYPE html><html><head><title>Birch Street</title></head>
<frameset rows="45,*" name="default" id="default">
<frame frameborder="0" src="JSPPanel.jsp" name="Logo" id="Logo" scrolling="no">
<frameset cols="0,100%,*" name="MainScreen" id="MainScreen">
<frame frameborder="0" name="NavList" id="NavList" src="NavList.jsp">
<frame frameborder="0" src="V7home.jsp" name="EntryScreen" id="EntryScreen" scrolling="no">
<frameset rows="0,*"><frame frameborder="0" src="about:blank" name="process" id="process"></frameset>
</frameset></frameset></html>`;

const logo = `<html><head></head><body class="Logo"><table><tr>
<td style="padding-left:10px;" class="WelcomeNP"> Test User Example [Mktplc 458/2754 (45)]</td>
<td><img title="Logout" src="logout.png" onclick="top.location.href='login.jsp?subscriberID=458&businessModelID=undefined'"></td>
</tr></table></body></html>`;

const TABDEFS = [
  [4, "REQ", "genReq", "V7FrontPageNavList.jsp?ListType=REQ&PanelID=11810", true],
  [5, "PO", "buyerPO", "V7FrontPageNavList.jsp?ListType=BUYER_PO&PanelID=12179", true],
  [7, "Approvals", "cartframe", "V7FrontPageNavList.jsp?ListType=APPROVAL&PanelID=11811", true],
  [20, "Inventory", "InvOGTab", "about:blank", false],
  [21, "Inventory", "IpnOGTab", "agfrontpage.jsp?screenid=11393", true],
  [37, "Order Sheet", "OrderSheetTab", "agfrontpage.jsp?screenid=10810", true],
  [45, "Item List", "immItemListTab", "V7FrontPageNavList.jsp?ListType=IMM_ITEM_LIST&PanelID=14853", true],
];

function home() {
  const tabs = TABDEFS.map(
    ([n, label, , , visible]) =>
      `<li><a id="tab${n}" href="#" style="${visible ? "display: table-cell;" : "display:none"}" class="${n === 4 ? "SelectedTab" : "UnselectedTab"}">${label}</a></li>`,
  ).join("");
  const divs = TABDEFS.map(
    ([n, , frame]) =>
      `<div id="div${n}" style="position:absolute; left: 0px; top: 30px; width: 600px; height: 10px; display: ${n === 4 ? "block" : "none"}"><table><tr><td><div id="tabtitle${n}" class="tabtitle"></div><iframe src="${n === 4 ? TABDEFS[0][3] : "about:blank"}" id="${frame}" name="${frame}" style="height: 496px; width: 1101px; border: 0" frameborder="0"></iframe></td></tr></table></div>`,
  ).join("");
  const srcs = JSON.stringify(Object.fromEntries(TABDEFS.map(([n, , , src]) => [n, src])));
  return `<html><head><title></title></head><body style="margin:0">
<ul style="display:flex;gap:8px;list-style:none;margin:0;padding:4px">${tabs}</ul>${divs}
<script>
var SRC = ${srcs}; var loaded = {4: true};
function size() {
  var w = Math.max(320, window.innerWidth - 10), h = Math.max(260, window.innerHeight - 50);
  Array.prototype.forEach.call(document.querySelectorAll('iframe:not([data-bsx-popup])'), function (f) { f.style.width = w + 'px'; f.style.height = h + 'px'; });
}
window.addEventListener('resize', size); size();
Array.prototype.forEach.call(document.querySelectorAll('a[id^=tab]'), function (a) {
  a.onclick = function (e) {
    e.preventDefault();
    var n = a.id.slice(3);
    Array.prototype.forEach.call(document.querySelectorAll('a[id^=tab]'), function (o) { o.className = 'UnselectedTab'; });
    Array.prototype.forEach.call(document.querySelectorAll('div[id^=div]'), function (d) { d.style.display = 'none'; });
    a.className = 'SelectedTab';
    document.getElementById('div' + n).style.display = 'block';
    if (!loaded[n]) { loaded[n] = true; var f = document.querySelector('#div' + n + ' iframe'); setTimeout(function () { f.src = SRC[n]; }, 300); }
    return false;
  };
});
</script></body></html>`;
}

function navList(query) {
  const type = query.get("ListType") || "REQ";
  const def = LISTS[type];
  const panelId = query.get("PanelID") || (def.panels[0] && def.panels[0][0]) || "";
  const field = query.get("Searchfield") || def.key;
  const value = query.get("SearchValue") || "";
  const page = Math.max(1, Number(query.get("page") || 1));
  const panel = def.panels.find((p) => p[0] === panelId) || def.panels[0];
  let rows = def.data.filter((row) => (panel ? panel[2](row) : true));
  const hasSearch = query.has("Searchfield") && value !== "";
  if (panel && panel[3] && !hasSearch) rows = [];
  if (hasSearch) {
    rows = rows.filter((row) => {
      if (field === "STATUS") return row.STATUS_CODE === value;
      const cell = field === "SUPPLIER_NAME" ? row.SUPPLIER : row[field];
      return String(cell ?? "").toLowerCase().includes(value.toLowerCase());
    });
  }
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const from = total ? (current - 1) * PAGE_SIZE + 1 : 0;
  const to = total ? from + shown.length - 1 : 0;
  const panelOptions = def.panels.map(([id, label]) => `<option value="${id}"${id === panelId ? " selected" : ""}>${esc(label)}\n</option>`).join("");
  const fieldOptions = def.fields.map(([id, label]) => `<option value="${id}"${id === field ? " selected" : ""}>${esc(label)}</option>`).join("");
  const listMode = field === "STATUS";
  const statusOptions = `<option value="">Select Entry</option>${statuses.map(([code, label]) => `<option value="${code}"${listMode && code === value ? " selected" : ""}>${label}</option>`).join("")}`;
  const ths = [
    def.checkbox ? `<th class="navColHead" width="50"><input type="checkbox" id="ALL">All</th>` : `<th class="navColHead" width="26"><img id="B23" src="empty.gif"></th>`,
    type === "BUYER_PO" || def.checkbox ? `<th class="navColHead" width="30"></th>` : "",
    def.checkbox ? "" : `<th class="navColHead" width="25"><img id="AttachmentImage" src="AttachmentOff.gif"></th>`,
    ...def.columns.map(([id, label, , hidden]) => `<th id="${id}_TH" name="${id}_TH" class="navColHead" style="${hidden ? "display:none;" : ""}max-width:80">${esc(label)}</th>`),
  ].join("\n");
  const body = shown
    .map((row, i) => {
      const select = def.checkbox
        ? `<td class="navCell"><input type="checkbox" name="CH" id="CH${i}"></td>`
        : `<td class="navCell"><input type="radio" value="V1" id="RB${i}" name="R1" onclick="setSelectedData(this)"${i === 0 ? " checked" : ""}></td>`;
      const edit = type === "BUYER_PO" || def.checkbox ? `<td class="navCellC"><span class="NavListHyperLinks" id="POLD${i}" name="POLOAD" onclick="LinkToDocument(this)">Edit</span></td>` : "";
      const attach = def.checkbox ? "" : `<td id="ATTACHMENT_COUNT${i}" class="navCell">${i % 5 === 0 ? '<img src="Attachment.gif">' : "&nbsp;"}</td>`;
      const cells = def.columns
        .map(([id, , hasId, hidden]) => {
          let content = esc(row[id] ?? "");
          if (type === "BUYER_PO" && id === "SUBJECT") content = `${esc(row.SUBJECT)}<br><b>${esc(row.SUPPLIER)}</b>`;
          const attrs = hasId ? ` id="${id}${i}" name="${id}${i}" value="${esc(row[id] ?? "")}"` : "";
          return `<td class="navCell" style="${hidden ? "display:none;" : ";"}"${attrs}>${content || "&nbsp;"}</td>`;
        })
        .join("");
      return `<tr class="NavRow" id="row${i}" name="row${i}">${select}${edit}${attach}${cells}</tr>`;
    })
    .join("\n");
  const toolbar = def.toolbar.map(([id, label, onclick]) => `<button ${id ? `id="${id}" name="${id}"` : ""} onclick="${onclick}" style="width:125;font-size:11">${label}</button>`).join("");
  const menus = def.menus
    .map(([label, buttons]) => `<li class="top"><a href="#nogo2" class="top_link"><span class="down">${label} ▼</span></a><ul class="sub">${buttons.map(([id, text, onclick]) => `<li><button id="${id}" onclick="${onclick}"><span>${text}</span></button></li>`).join("")}</ul></li>`)
    .join("");
  const params = { ListType: type, PanelID: panelId, Searchfield: field, SearchValue: value, page: current };
  return `<html><head><title>${esc(panel ? panel[1].trim() : def.title)}</title></head>
<body style="overflow:hidden">
<div id="overlay" class="overlay" style="position:absolute;width:100%;height:100%;z-index:999;display:none;background:#fff8"></div>
<form name="theForm" method="POST" onsubmit="DoQuickSearchDataType(); return false;">
<div id="NavButtons"><table><tbody><tr><td>${def.panels.length ? `<select id="dropdownMultiPanels" class="dropdownlist" onchange="funcPanelChanged(this)">${panelOptions}</select>` : ""}</td></tr></tbody></table></div>
<div id="NavSearch"><table id="NavSearchTable"><tbody><tr>
<td colspan="4" nowrap id="r0c0"><select id="SearchField" class="searchtextbox" onchange="updateMenusTxt(this)">${fieldOptions}</select></td>
<td nowrap id="r1c4" style="padding-top: 2px; padding-left: 5px; visibility: ${listMode ? "hidden" : "visible"};"><input type="text" class="searchtextbox1" id="SearchValue" onchange="CheckDateSearchValue(this)" placeholder="Enter Search Value" value="${listMode ? "" : esc(value)}"></td>
<td nowrap id="r1c1"><div class="images NavListHyperLinks" onclick="DoQuickSearchDataType(this)" id="searchButton" style="cursor:pointer;width:23px;height:23px;display:inline-block;background:#ccc"></div></td>
<td style="width: 115px; padding-left: 5px; visibility: ${listMode ? "visible" : "hidden"};" id="r1c0"><select id="SearchList" class="searchtextbox" size="1" onchange="updateSearchList(this)">${listMode ? statusOptions : '<option value="nothing">TextField</option>'}</select></td>
</tr></tbody></table>
<table id="NavButtonsTable"><tbody><tr><td onclick="FirstPage()" id="findfirst">|&lt;</td><td onclick="PageUp()" id="findprev">&lt;</td><td onclick="PageDown()" id="findnext">&gt;</td><td onclick="LastPage()" id="findlast">&gt;|</td><td class="NavListHyperLinks" onclick="refresh()" id="Refresh">R</td></tr></tbody></table>
<div class="NavListSearchCaptions" id="PageInfo">Page ${current} of ${pages} / Rows ${from}-${to} of ${total} found</div>
</div></form>
<div id="NavListDiv" style="position:relative;width:530px;height:378px;overflow:scroll"><table border="1" class="NavList"><thead><tr title="Click on column header to sort list">${ths}</tr></thead><tfoot></tfoot><tbody>${body}</tbody></table></div>
<div id="FP_MENU_1" style="position:absolute;top:4px;right:0"><ul id="fpDropDownMenu">${menus}</ul></div>
<div id="toolDiv" style="position: absolute; left: 320px; top: 5px;">${toolbar}</div>
<form name="SaveForm" id="SaveForm" action="V7FrontPageNavList.jsp" method="post"><input type="hidden" value="${type}" name="ListType" id="ListType"></form>
<script>
var P = ${JSON.stringify(params)}; var pages = ${pages};
function go(next) { document.getElementById('overlay').style.display = 'block'; setTimeout(function () { location.href = 'V7FrontPageNavList.jsp?' + new URLSearchParams(next).toString(); }, 350); }
function funcPanelChanged(sel) { go({ ListType: P.ListType, PanelID: sel.value }); }
var STATUS_OPTIONS = ${JSON.stringify(statusOptions)};
function updateMenusTxt(sel) { var list = sel.value === 'STATUS'; document.getElementById('r1c4').style.visibility = list ? 'hidden' : 'visible'; document.getElementById('r1c0').style.visibility = list ? 'visible' : 'hidden'; document.getElementById('SearchList').innerHTML = list ? STATUS_OPTIONS : '<option value="nothing">TextField</option>'; }
function updateSearchList(sel) {}
function CheckDateSearchValue(el) {}
function DoQuickSearchDataType() { var f = document.getElementById('SearchField').value; var v = f === 'STATUS' ? document.getElementById('SearchList').value : document.getElementById('SearchValue').value; go({ ListType: P.ListType, PanelID: P.PanelID, Searchfield: f, SearchValue: v, page: 1 }); }
function PageUp() { if (P.page > 1) go(Object.assign({}, P, { page: P.page - 1 })); }
function PageDown() { if (P.page < pages) go(Object.assign({}, P, { page: P.page + 1 })); }
function FirstPage() { go(Object.assign({}, P, { page: 1 })); }
function LastPage() { go(Object.assign({}, P, { page: pages })); }
function refresh() { go({ ListType: P.ListType, PanelID: P.PanelID }); }
var selectedRow = 0;
function setSelectedData(r) { selectedRow = Number(r.id.replace('RB', '')); }
function selectedNumber() { var c = document.getElementById('${def.key}' + selectedRow); return c ? c.textContent : ''; }
function PrintREQ(d) { window.open('REQReport.jsp?REQNumber=' + selectedNumber() + '&WithBudget=' + d, '', 'height=550,width=800'); }
function PrintPODoc(d) { window.open('POReport.jsp?PONumber=' + selectedNumber() + '&details=' + d, ''); }
function PrintApproval() { window.open('REQReport.jsp?REQNumber=' + selectedNumber()); }
function REQHeaderUpdate() { window.open('REQHeaderUpdate.jsp?REQNumber=' + selectedNumber(), 'HeaderUpdate', 'height=600'); }
function HeaderUpdate() { REQHeaderUpdate(); }
function FullFillREQ() { window.open('FulFillREQ.jsp?REQNumber=' + selectedNumber(), 'FulFill'); }
function ApprovalREQHist() { window.open('ApprovalHist.jsp?Doc=' + selectedNumber()); }
function ApprovalPOHist() { ApprovalREQHist(); }
function ApprovalHist() { ApprovalREQHist(); }
function LinkToDocument(el) { window.open('ItemMaint.jsp?Row=' + el.id); }
function DocSubmit() { top.__lastSubmitted = selectedNumber(); go(P); }
function Receive() {} function Attachment() {} function CopyREQ() {} function ShowHistory() {}
function DeleteREQ() { var n = selectedNumber(); var d = document.createElement('div'); d.className = 'ui-dialog ui-widget'; d.setAttribute('role', 'dialog'); d.style.cssText = 'position:absolute;left:200px;top:80px;width:360px;background:#fff;border:1px solid #888;z-index:50'; d.innerHTML = '<div class="ui-dialog-titlebar"><span class="ui-dialog-title">Delete REQ</span><button class="ui-dialog-titlebar-close">x</button></div><div class="ui-dialog-content">Do you want to delete ' + n + '?</div><div class="ui-dialog-buttonpane"><button id="dlgYes">Yes</button><button id="dlgNo">No</button></div>'; document.body.appendChild(d); d.querySelector('#dlgYes').onclick = function () { top.__deleted = n; d.parentNode.removeChild(d); go(P); }; d.querySelector('#dlgNo').onclick = function () { d.parentNode.removeChild(d); }; d.querySelector('.ui-dialog-titlebar-close').onclick = function () { d.parentNode.removeChild(d); }; }
function ApproveDoc() {} function DisapproveDoc() {} function ItemRequest() {} function AddToOS() {}
</script></body></html>`;
}

function popupShell(name) {
  let html = fs.readFileSync(path.join(dir, "pages", name + ".html"), "utf8");
  const probe = `<div id="bsx-probe" style="display:none"></div>
<script>
window.addEventListener('load', function () { setTimeout(function () {
  var el = document.getElementById('bsx-probe');
  var hasOpener = !!(window.opener && typeof window.opener.refresh === 'function');
  el.textContent = 'opener=' + hasOpener + ' parentIsSelf=' + (window.parent === window) + ' q=' + location.search;
}, 200); });
function closeFct() { window.close(); }
function closeWindow() { window.close(); }
function CloseThisWin() { window.close(); }
function passvals() { window.opener.__headerSaved = document.getElementById('subject').value; window.opener.refresh(); window.close(); }
function PopupSave(a) { if (a === 1) window.open('REQFulfillList.jsp?REQNumber=' + new URLSearchParams(location.search).get('REQNumber'), 'FulfillList'); }
function ConfirmCancel() { window.close(); }
function ItemEdit(req, row) { window.open('REQDtlPopUpBuyer.jsp?REQNumber=' + req + '&RowNumber=' + row, '_RRR__RRR', 'height=550,width=600'); }
function ItemDetail(po, row) { window.open('PODtlPopUp.jsp?PONumber=' + po + '&RowNumber=' + row, 'POEdit'); }
</script>`;
  return html.replace(/<body([^>]*)>/i, (m) => m + probe);
}

function gridPage(screen, query) {
  const inventory = screen === "11393";
  const noapi = query.get("noapi") === "1";
  const title = inventory ? "Inventory Master - .OUTRIGGER Maldives Maafushivaru Resort" : "Order Sheet - .OUTRIGGER Maldives Maafushivaru Resort";
  const placeholder = inventory ? "Select Location" : "Select Entry";
  const entries = inventory
    ? [["7735", "MAM DOCTOR'S CLINIC"], ["7732", "MAM MAIN KITCHEN"], ["7739", "MAM STORE MAIN- GENERAL"]]
    : [["256", "*MAIN STORE_BEV"], ["249", "*MAIN STORE_FOOD"], ["250", "*MAIN STORE_GENERAL"]];
  const columns = inventory
    ? [["43582", "Sort order"], ["43576", "Part #"], ["26517", "Description"], ["25367", "Supplier name"], ["24764", "Order qty"], ["43580", "On Hand Qty"], ["43577", "Inventory UOM"], ["44035", "Order UOM"], ["22257", "Price"], ["15392", "Category name"]]
    : [["31611", "Sort order"], ["31239", "Part #"], ["26517", "Description"], ["31241", "Req UOM"], ["31242", "Quantity"], ["31243", "Source type"], ["24034", "Storeroom"], ["31245", "Selection logic"], ["27315", "Category ID"], ["14640", "Category name"]];
  const buttons = inventory
    ? `<button type="button" id="GenPO" name="GenPO" class="btn">Create PO</button><button type="button" id="updateInvList" class="btn">Update</button>`
    : `<button type="button" id="btnCreateREQ" name="btnCreateREQ" class="btn" onclick="window.open('REQCreate.jsp')">Create REQ</button><button type="button" id="clearQty" class="btn">Clear all qty</button>`;
  return `<html><head><title>${title}</title>
<link rel="stylesheet" href="lib/selectize.default.css"><link rel="stylesheet" href="lib/ag-grid.css"><link rel="stylesheet" href="lib/ag-theme-balham.css">
<script src="lib/jquery.js"></script><script src="lib/selectize.js"></script><script src="lib/ag-grid-community.noStyle.js"></script>
</head><body class="">
<div id="overlay" class="overlay" style="position:absolute;width:100%;height:100%;z-index:999;display:none;background:#fff8"></div>
<div class="container-fluid p-0"><div id="btn-Container" class="pt-1">
<div class="form-group" id="frontPageDiv" style="width: 320px;"><select id="FavoriteID" class="form-control form-control-sm"><option value="-1" selected="selected">${placeholder}</option></select></div>
<div id="primaryButtons" style="display: inline-flex;">${buttons}</div>
<div class="btn-sm d-inline"> Rows <span class="badge badge-light rowCount">0</span></div>
</div>
<div class="ag-grid-div" style="height: 300px; box-sizing: border-box; overflow: hidden;"><div id="myGrid" style="height: 100%; width: 100%;" class="ag-theme-balham"></div></div>
</div>
<script>
${noapi ? "(function(){" : ""}
var ENTRIES = ${JSON.stringify(entries.map(([value, label]) => ({ value, label })))};
function QtyEditor() {}
QtyEditor.prototype.init = function (p) { this.input = document.createElement('input'); this.input.id = 'QUANTITY' + p.rowIndex; this.input.value = p.value == null ? '' : p.value; this.input.style.width = '100%'; };
QtyEditor.prototype.getGui = function () { return this.input; };
QtyEditor.prototype.afterGuiAttached = function () { this.input.focus(); };
QtyEditor.prototype.getValue = function () { return this.input.value; };
var COLUMNS = ${JSON.stringify(columns)};
var gridOptions = {
  columnDefs: COLUMNS.map(function (c) {
    var def = { colId: c[0], field: 'f' + c[0], headerName: c[1], width: 150 };
    if (c[1] === 'Quantity') { def.editable = true; def.cellEditor = QtyEditor; def.singleClickEdit = true; }
    return def;
  }),
  defaultColDef: { sortable: true, resizable: true, filter: 'agTextColumnFilter', filterParams: { buttons: ['apply', 'clear'] }, menuTabs: ['filterMenuTab'] },
  rowData: [], rowHeight: 28, stopEditingWhenGridLosesFocus: true, singleClickEdit: true
};
new agGrid.Grid(document.getElementById('myGrid'), gridOptions);
function makeRows(entry) {
  var count = entry === '7739' || entry === '250' ? 140 : 30;
  var rows = [];
  for (var i = 0; i < count; i++) {
    var r = {};
    COLUMNS.forEach(function (c) { r['f' + c[0]] = ''; });
    r['f' + COLUMNS[0][0]] = String(i + 1);
    r['f' + COLUMNS[1][0]] = '0000000000' + (13200 + i + Number(entry) % 50);
    r['f' + COLUMNS[2][0]] = ['ALMOND POWDER', 'ALMOND SEEDS', 'ALPRO YOGHURT', 'WHITE ENVELOP', 'ROCK SALT'][i % 5] + ' ' + (i + 1) + ' (' + entry + ')';
    if (${inventory}) {
      r['f' + COLUMNS[3][0]] = ['SAFCO', 'LYCORN MALDIVES PVT LTD', 'CHEF 2 CHEF LLC'][i % 3];
      r['f' + COLUMNS[5][0]] = String((i * 7) % 40);
      r['f' + COLUMNS[6][0]] = 'EA'; r['f' + COLUMNS[7][0]] = 'BOX'; r['f' + COLUMNS[8][0]] = (1.5 + i).toFixed(4);
      r['f' + COLUMNS[9][0]] = ['Food', 'Beverage', 'General'][i % 3];
    } else {
      r['f' + COLUMNS[3][0]] = ['EA', 'KG', 'LTR'][i % 3];
      r['f' + COLUMNS[5][0]] = i % 2 ? 'Storeroom' : 'Supplier';
      r['f' + COLUMNS[6][0]] = 'MAM STORE MAIN- GENERAL';
      r['f' + COLUMNS[9][0]] = ['Food', 'Beverage', 'General'][i % 3];
    }
    rows.push(r);
  }
  return rows;
}
$('#FavoriteID').selectize({
  valueField: 'value', labelField: 'label', searchField: 'label', preload: 'focus',
  load: function (query, callback) { setTimeout(function () { callback(ENTRIES); }, 700); },
  onDropdownClose: function () { var self = this; setTimeout(function () { self.clearOptions(); }, 50); },
  onChange: function (value) {
    if (!value || value === '-1') return;
    document.getElementById('overlay').style.display = 'block';
    gridOptions.api.showLoadingOverlay();
    setTimeout(function () {
      var rows = makeRows(value);
      gridOptions.api.setRowData(rows);
      document.querySelector('.rowCount').textContent = rows.length;
      document.getElementById('overlay').style.display = 'none';
    }, 1600);
  }
});
${noapi ? "})();" : ""}
</script></body></html>`;
}

const LIBS = {
  "jquery.js": "node_modules/jquery/dist/jquery.min.js",
  "selectize.js": "node_modules/selectize/dist/js/standalone/selectize.min.js",
  "selectize.default.css": "node_modules/selectize/dist/css/selectize.default.css",
  "ag-grid-community.noStyle.js": "node_modules/ag-grid-community/dist/ag-grid-community.min.noStyle.js",
  "ag-grid.css": "node_modules/ag-grid-community/dist/styles/ag-grid.css",
  "ag-theme-balham.css": "node_modules/ag-grid-community/dist/styles/ag-theme-balham.css",
};

function send(res, status, body, type = "text/html; charset=utf-8", headers = {}) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const page = url.pathname.replace(/^\/j4\//, "");
  const authed = cookies(req).JSESSIONID === "ok";
  if (page.startsWith("lib/")) {
    const file = LIBS[page.slice(4)];
    if (!file) return send(res, 404, "missing");
    return send(res, 200, fs.readFileSync(path.join(dir, file)), page.endsWith(".css") ? "text/css" : "application/javascript");
  }
  if (/\.(js|css|gif|png)$/.test(page)) return send(res, 404, "", "text/plain");
  if (page === "login.jsp" && req.method === "POST") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const form = new URLSearchParams(body);
      if (form.get("loginID") === "demo" && form.get("password") === "secret") {
        res.writeHead(302, { Location: "default.jsp", "Set-Cookie": "JSESSIONID=ok; Path=/" });
        return res.end();
      }
      send(res, 200, loginPage("Invalid Login ID or password."));
    });
    return;
  }
  if (page === "login.jsp") return send(res, 200, loginPage(), "text/html; charset=utf-8", { "Set-Cookie": "JSESSIONID=; Path=/; Max-Age=0" });
  if (!authed) {
    res.writeHead(302, { Location: "login.jsp?subscriberID=458" });
    return res.end();
  }
  switch (page) {
    case "default.jsp":
      return send(res, 200, frameset);
    case "JSPPanel.jsp":
      return send(res, 200, logo);
    case "NavList.jsp":
      return send(res, 200, "<html><body></body></html>");
    case "V7home.jsp":
      return send(res, 200, home());
    case "V7FrontPageNavList.jsp":
      return send(res, 200, navList(url.searchParams));
    case "REQReport.jsp":
      return send(res, 200, popupShell("req_report"));
    case "POReport.jsp":
      return send(res, 200, popupShell("po_report"));
    case "REQHeaderUpdate.jsp":
      return send(res, 200, popupShell("header_update"));
    case "FulFillREQ.jsp":
      return send(res, 200, popupShell("fulfill_req"));
    case "REQFulfillList.jsp":
      return send(res, 200, popupShell("fulfill_list"));
    case "agfrontpage.jsp":
      return send(res, 200, gridPage(url.searchParams.get("screenid"), url.searchParams));
    default:
      return send(res, 200, `<html><head><title>${esc(page)}</title></head><body><h3>${esc(page)}</h3><p>${esc(url.search)}</p><button onclick="window.close()">Close</button></body></html>`);
  }
});

server.listen(PORT, () => console.log(`mock BirchStreet on http://localhost:${PORT}/j4/login.jsp`));
