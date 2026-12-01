import puppeteer from "puppeteer-core";
import fs from "node:fs";

const AGENT = fs.readFileSync("/tmp/birchapp/native/portal-agent.js", "utf8");
const BASE = "http://localhost:4777/j4/";
const shots = "/tmp/mockbs/shots";
fs.mkdirSync(shots, { recursive: true });
const quiet = /getMessageText|InitReqButton|is not defined|Unexpected token|reading 'style'|null \(reading/;

const browser = await puppeteer.launch({ executablePath: "/usr/bin/chromium", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });
page.on("dialog", (d) => {
  console.log("  [dialog]", d.type(), d.message());
  d.accept();
});
page.on("pageerror", (e) => {
  if (!quiet.test(e.message)) console.log("  [pageerror]", e.message.slice(0, 160));
});

const messages = [];
const waiters = [];
await page.exposeFunction("__bsxNode", (text) => {
  const msg = JSON.parse(text);
  messages.push(msg);
  if (msg.type === "log" && msg.level !== "info") console.log("  [agent log]", msg.level, msg.message);
  if (msg.type === "event" && msg.name !== "popup-loading")
    console.log("  [event]", msg.name, msg.popup ? `${msg.popup.id} ${msg.popup.kind} ${msg.popup.title || ""}` : "", msg.count ?? "");
  for (const w of [...waiters]) {
    if (w.match(msg)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.resolve(msg);
    }
  }
});
await page.evaluateOnNewDocument(() => {
  if (window.top === window) window.ReactNativeWebView = { postMessage: (text) => window.__bsxNode(text) };
});

function waitMsg(match, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const w = { match, resolve };
    waiters.push(w);
    setTimeout(() => {
      if (waiters.includes(w)) {
        waiters.splice(waiters.indexOf(w), 1);
        reject(new Error("timeout waiting for message"));
      }
    }, timeout);
  });
}
page.on("load", () => page.evaluate(AGENT).catch((e) => console.log("inject failed", e.message)));

let seq = 0;
async function cmd(op, args = {}, timeout = 120000) {
  const id = `c${++seq}`;
  const result = waitMsg((m) => m.type === "result" && m.id === id, timeout);
  await page.evaluate((c) => window.__bsx.cmd(c), { id, op, args });
  const msg = await result;
  if (!msg.ok) throw new Error(`${op} failed: ${msg.error}`);
  return msg.data;
}
function assert(cond, text) {
  if (!cond) throw new Error("ASSERT: " + text);
  console.log("  ok -", text);
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function popupFrame(id) {
  for (const f of page.frames()) {
    try {
      const el = await f.frameElement();
      if (el && (await el.evaluate((node) => node.getAttribute("data-bsx-popup"))) === id) return f;
    } catch {}
  }
  return null;
}
async function mobileShot(name, frame, scrolls = [0]) {
  await page.setViewport({ width: 392, height: 820 });
  await pause(700);
  for (const [i, y] of scrolls.entries()) {
    if (frame) await frame.evaluate((top) => window.scrollTo(0, top), y);
    await pause(150);
    await page.screenshot({ path: `${shots}/${name}${i ? "_" + (i + 1) : ""}.png` });
  }
  await page.setViewport({ width: 1280, height: 900 });
}

const t0 = Date.now();
try {
  console.log("1. login");
  await page.goto(BASE + "login.jsp?subscriberID=458&businessModelID=undefined");
  await waitMsg((m) => m.type === "ready" && m.page === "login");
  const auth = waitMsg((m) => m.type === "event" && m.name === "auth", 30000);
  await cmd("login", { loginID: "demo", password: "secret" });
  const a = await auth;
  assert(a.user.name === "Test User Example", "authenticated as " + a.user.name + " / " + a.user.account);

  console.log("2. REQ default view");
  let list = await cmd("listLoad", { key: "req", view: { label: "All My REQ's" } });
  assert(list.view.label === "All My REQ's" && list.rows.length === 25, "All My REQ's, " + list.page.text);
  assert(list.keyColumn === "REQ_NUMBER", "key column REQ_NUMBER");
  assert(list.rows[0].cells.REQ_DATE && list.rows[0].cells.DEPARTMENT_NAME, "id-less cells mapped by column position");
  assert(list.buttons.some((b) => b.label === "Approval Detail" && b.group === "Info"), "menu buttons discovered");

  console.log("3. All REQ's with 0 search");
  list = await cmd("listLoad", { key: "req", view: { label: "All REQ's" }, autoZero: true, zeroField: "REQ_NUMBER" });
  assert(list.view.label === "All REQ's" && list.page.count === 60, "All REQ's shows everything after searching 0: " + list.page.text);

  console.log("4. REQ number search via All REQ's");
  await cmd("listLoad", { key: "req", view: { label: "All My REQ's" } });
  list = await cmd("listSearch", { key: "req", allView: "All REQ's", field: { value: "REQ_NUMBER" }, value: "REQ-MAM-000040091" });
  assert(list.rows.length === 1 && list.rows[0].cells.REQ_NUMBER === "REQ-MAM-000040091", "found REQ-MAM-000040091, status " + list.rows[0].cells.STATUS);

  console.log("5. pull to refresh repeats the search");
  list = await cmd("listRefresh", { key: "req" });
  assert(list.rows.length === 1 && list.searchValue === "REQ-MAM-000040091", "refresh kept the search");

  console.log("6. status search");
  list = await cmd("listSearch", { key: "req", field: { value: "STATUS" }, value: "Awaiting fulfillment" });
  assert(list.rows.length > 0 && list.rows.every((r) => r.cells.STATUS === "Awaiting fulfillment"), list.rows.length + " Awaiting fulfillment rows");
  assert(list.listMode && list.listOptions.length > 3, "search value became a dropdown");

  console.log("7. paging");
  await cmd("listLoad", { key: "req", view: { label: "All My REQ's" } });
  list = await cmd("listSearch", { key: "req", field: { value: "SUBJECT" }, value: "" });
  const before = list.page.current;
  list = await cmd("listPage", { key: "req", direction: "next" });
  assert(list.page.current === before + 1, "next page " + list.page.text);
  list = await cmd("listPage", { key: "req", direction: "prev" });
  assert(list.page.current === before, "previous page " + list.page.text);

  console.log("8. open REQ (radio + Print w/Details)");
  const number = list.rows[3].cells.REQ_NUMBER;
  const opened = waitMsg((m) => m.type === "event" && m.name === "popup-ready", 30000);
  let res = await cmd("listAction", { key: "req", row: { number } });
  assert(res.outcome === "popup", "Print w/Details opened a popup");
  let ready = await opened;
  assert(ready.popup.kind === "document", "document popup: " + ready.popup.title);
  let frame = await popupFrame(ready.popup.id);
  await pause(500);
  const probe = await frame.$eval("#bsx-probe", (el) => el.textContent);
  assert(/opener=true/.test(probe) && /parentIsSelf=true/.test(probe) && probe.includes(number), "real opener + parent===self + right REQ");
  const cards = await frame.evaluate(() => ({ items: document.querySelectorAll(".bsx-item").length, totals: document.querySelectorAll(".bsx-totals div").length, rows: document.querySelectorAll(".bsx-row").length }));
  assert(cards.items === 1 && cards.totals === 4 && cards.rows >= 3, "line item card, totals and routing cards: " + JSON.stringify(cards));
  assert((await page.evaluate(() => document.getElementById("default").getAttribute("rows"))) === "0,*", "logo row collapsed while popup shows");
  await mobileShot("req_report", frame, [0, 650, 1300]);
  let closed = waitMsg((m) => m.type === "event" && m.name === "popup-close");
  await cmd("popupBack");
  assert((await closed).count === 0, "Back closed the popup");
  assert((await page.evaluate(() => document.getElementById("default").getAttribute("rows"))) === "45,*", "frameset restored");

  console.log("9. Header Update (save goes through window.opener)");
  const hu = waitMsg((m) => m.type === "event" && m.name === "popup-ready", 30000);
  await cmd("listAction", { key: "req", row: { number }, action: { id: "HeaderValue", label: "Header Update" } });
  ready = await hu;
  assert(ready.popup.kind === "form", "header update form popup");
  frame = await popupFrame(ready.popup.id);
  await mobileShot("header_update", frame, [0, 700]);
  closed = waitMsg((m) => m.type === "event" && m.name === "popup-close");
  await frame.evaluate(() => document.getElementById("okclick").click());
  const c9 = await closed;
  assert(c9.count === 0 && c9.reason === "window.close", "Save closed the popup via window.close()");
  const saved = await page.evaluate(() => document.querySelector('frame[name="EntryScreen"]').contentDocument.querySelector('iframe[name="genReq"]').contentWindow.__headerSaved || null);
  assert(saved, "opener received the saved subject: " + saved);
  await pause(1500);

  console.log("10. Fulfill REQ -> Generate Items (nested popup)");
  list = await cmd("listRead", { key: "req" });
  const ff = waitMsg((m) => m.type === "event" && m.name === "popup-ready", 30000);
  await cmd("listAction", { key: "req", row: { number: list.rows[0].cells.REQ_NUMBER }, action: { id: "FullFill", label: "Fulfill REQ" } });
  ready = await ff;
  frame = await popupFrame(ready.popup.id);
  await mobileShot("fulfill_req", frame);
  const nested = waitMsg((m) => m.type === "event" && m.name === "popup-ready" && m.popup.id !== ready.popup.id, 30000);
  await frame.evaluate(() => document.getElementById("Generate Items REQtab1").click());
  const nestedReady = await nested;
  assert(nestedReady.popup.kind === "fulfill-list" && nestedReady.count === 2, "fulfill list opened as 2nd popup");
  await mobileShot("fulfill_list", await popupFrame(nestedReady.popup.id));
  await cmd("popupBack");
  assert((await cmd("popupBack")).count === 0, "both popups closed");

  console.log("11. PO");
  list = await cmd("listLoad", { key: "po", view: { label: "All My PO's" } });
  assert(list.view.label === "All My PO's" && list.rows.length > 0, "PO rows " + list.page.text);
  assert(list.rows[0].lines.SUBJECT && list.rows[0].lines.SUBJECT.length === 2, "subject + supplier lines " + JSON.stringify(list.rows[0].lines.SUBJECT));
  const po = waitMsg((m) => m.type === "event" && m.name === "popup-ready", 30000);
  await cmd("listAction", { key: "po", row: { number: list.rows[1].cells.PO_NUMBER } });
  ready = await po;
  assert(/POReport/.test(ready.popup.url), "PO Print w/Details (button has no id) opened " + ready.popup.title);
  frame = await popupFrame(ready.popup.id);
  const poCards = await frame.evaluate(() => document.querySelectorAll(".bsx-item").length);
  assert(poCards === 2, "PO line items as cards: " + poCards);
  await mobileShot("po_report", frame, [0, 900]);
  await cmd("popupCloseAll");

  console.log("12. Approvals");
  list = await cmd("listRead", { key: "approvals" });
  assert(list.rows.length === 6 && list.keyColumn === "DOCUMENT_NUMBER", "approvals rows");
  const ap = waitMsg((m) => m.type === "event" && m.name === "popup-ready", 30000);
  await cmd("listAction", { key: "approvals", row: { number: list.rows[0].cells.DOCUMENT_NUMBER } });
  await ap;
  await cmd("popupCloseAll");

  console.log("13. Item List (separate from Inventory)");
  list = await cmd("listRead", { key: "itemList" });
  assert(list.type === "IMM_ITEM_LIST" && list.rows.length === 25 && list.views.length === 0, "item list " + list.page.text);
  list = await cmd("listSearch", { key: "itemList", field: { label: "Description" }, value: "ALMOND" });
  assert(list.rows.length === 16 && list.rows.every((r) => /ALMOND/.test(r.cells.SUPER_SKU_DESCRIPTION)), "item list search " + list.rows.length);

  console.log("14. Inventory (selectize + AG Grid)");
  let grid = await cmd("gridRead", { key: "inventory" });
  assert(grid.entry === null, "no location selected yet");
  const entries = await cmd("gridEntries", { key: "inventory" });
  assert(entries.options.length === 3, "locations load when the dropdown opens: " + entries.options.map((o) => o.label).join(", "));
  grid = await cmd("gridSelectEntry", { key: "inventory", value: "7739", label: "MAM STORE MAIN- GENERAL" });
  assert(grid.entry && grid.entry.value === "7739" && grid.rows.length === 140, "inventory rows " + grid.rows.length + " via " + grid.source);
  const somePart = grid.rows[5].cells["Part #"].slice(-5);
  grid = await cmd("gridFilter", { key: "inventory", column: "Part #", value: somePart });
  assert(grid.rows.length >= 1 && grid.rows.every((r) => r.cells["Part #"].includes(somePart)) && grid.filtered.includes("Part #"), "Part # filter " + somePart);
  grid = await cmd("gridFilter", { key: "inventory", column: "Description", value: "ALMOND SEEDS" });
  assert(!grid.filtered.includes("Part #") && grid.rows.length === 28, "Description filter cleared Part # first: " + grid.rows.length);
  grid = await cmd("gridClearFilter", { key: "inventory" });
  assert(grid.rows.length === 140 && grid.filtered.length === 0, "filters cleared");

  console.log("15. Order Sheet quantities");
  assert((await cmd("gridEntries", { key: "orderSheet" })).options.length === 3, "order sheet entries");
  grid = await cmd("gridSelectEntry", { key: "orderSheet", value: "250", label: "*MAIN STORE_GENERAL" });
  assert(grid.rows.length === 140, "order sheet rows " + grid.rows.length);
  const part = grid.rows[120].cells["Part #"];
  assert((await cmd("gridSetQuantity", { key: "orderSheet", part, quantity: 4 })).ok, "quantity 4 typed for part " + part);
  grid = await cmd("gridRead", { key: "orderSheet" });
  const row = grid.rows.find((r) => r.cells["Part #"] === part);
  assert(row && row.cells.Quantity === "4", "grid shows quantity 4");

  console.log("15b. in-page BirchStreet dialog is reported and answered");
  list = await cmd("listLoad", { key: "req", view: "All My REQ's" });
  const delNumber = list.rows[1].cells.REQ_NUMBER;
  res = await cmd("listAction", { key: "req", row: { number: delNumber, index: 1 }, action: { id: "DELETE_REQ", label: "Delete REQ" } });
  assert(res.outcome === "dialog" && res.dialog.text.includes(delNumber) && res.dialog.buttons.join() === "Yes,No" && res.dialog.title === "Delete REQ", "dialog reported " + JSON.stringify(res.dialog));
  res = await cmd("listDialog", { key: "req", label: "No" });
  assert(res.outcome === "done" && res.list.rows.length === list.rows.length, "No closes the dialog without reload: " + res.outcome);
  res = await cmd("listAction", { key: "req", row: { number: delNumber, index: 1 }, action: { id: "DELETE_REQ", label: "Delete REQ" } });
  res = await cmd("listDialog", { key: "req", label: "Yes" });
  const deleted = await page.evaluate(() => window.__deleted);
  assert(res.outcome === "reload" && deleted === delNumber && res.list.view.label === "All My REQ's", "Yes pressed in BirchStreet: " + res.outcome + " " + deleted);

  console.log("16. state is kept when switching back");
  list = await cmd("listRead", { key: "req" });
  assert(list.view.label === "All My REQ's", "REQ tab still on " + list.view.label);
  grid = await cmd("gridRead", { key: "inventory" });
  assert(grid.entry && grid.entry.value === "7739" && grid.rows.length === 140, "Inventory still on MAM STORE MAIN- GENERAL");

  console.log("17. DOM fallback when no grid API is reachable");
  await page.evaluate(() => {
    document.querySelector('frame[name="EntryScreen"]').contentDocument.querySelector('iframe[name="IpnOGTab"]').src = "agfrontpage.jsp?screenid=11393&noapi=1";
  });
  await pause(1500);
  grid = await cmd("gridSelectEntry", { key: "inventory", value: "7739", label: "MAM STORE MAIN- GENERAL" });
  assert(grid.source === "screen" && grid.rows.length === 140, "scrolled through the grid: " + grid.rows.length + " rows");

  console.log(`\nALL AGENT TESTS PASSED in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
} catch (error) {
  console.error("\nFAILED:", error.message);
  await page.screenshot({ path: shots + "/failure.png" }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
