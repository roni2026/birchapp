import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BridgeError, on, post, request } from "../bridge";
import { writeLog } from "../log";
import type { ListAction, ListButton, ListRow, ListSnapshot, Option } from "../types";
import {
  Confirm,
  ErrorCard,
  Icon,
  PullIndicator,
  Sheet,
  SkeletonCards,
  StatusPill,
  Working,
  usePullToRefresh,
  useLongPress,
} from "../ui";
import { toast } from "../toast";

export type ListConfig = {
  key: "req" | "po" | "approvals" | "itemList";
  title: string;
  noun: string;
  defaultView?: string;
  allView?: string;
  numberField?: string;
  numberHint?: string;
  primary: string[];
  openHint: string;
  titleColumn?: string;
  statusColumns: string[];
};

type Dialog = {
  title: string;
  text: string;
  buttons: string[];
  closable: boolean;
  form: boolean;
};

type ActionResult = {
  outcome: "popup" | "reload" | "done" | "dialog";
  list: ListSnapshot | null;
  dialog?: Dialog;
};

const RISKY = /submit|approve|disapprove|delete|reset|receive|remove|cancel|close po|copy/i;

function rowNumber(snap: ListSnapshot, row: ListRow) {
  return (snap.keyColumn && row.cells[snap.keyColumn]) || "";
}

function isAllView(label: string | undefined) {
  return !!label && /^all\b/i.test(label.trim());
}

function matchButton(buttons: ListButton[], label: string) {
  const wanted = label.toLowerCase();
  return (
    buttons.find((button) => button.label.toLowerCase() === wanted) ||
    buttons.find((button) => button.label.toLowerCase().startsWith(wanted))
  );
}

export default function ListScreen({ config, active }: { config: ListConfig; active: boolean }) {
  const [snap, setSnap] = useState<ListSnapshot | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [field, setField] = useState("");
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState("");
  const [viewsOpen, setViewsOpen] = useState(false);
  const [actionRow, setActionRow] = useState<ListRow | null>(null);
  const [confirm, setConfirm] = useState<{ row: ListRow; action: ListAction } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const started = useRef(false);
  const lastTask = useRef<(() => void) | null>(null);
  const awaitingPopup = useRef(false);
  const busyRef = useRef(false);

  const apply = useCallback(
    (next: ListSnapshot | null) => {
      if (!next) return;
      setSnap(next);
      setError("");
      setField((current) => {
        if (current && next.fields.some((option) => option.value === current)) return current;
        if (config.numberField && next.fields.some((option) => option.value === config.numberField))
          return config.numberField;
        return next.field?.value || next.fields[0]?.value || "";
      });
      if (next.listMode && next.listValue) setChoice(next.listValue.value);
    },
    [config.numberField],
  );

  // Every BirchStreet step goes through here: spinner + live progress text,
  // errors become a card with Retry, and the screen never stays stuck.
  const run = useCallback(
    async function exec<T>(
      op: string,
      args: Record<string, unknown>,
      label: string,
      after?: (data: T) => void | Promise<void>,
      quiet = false,
    ): Promise<void> {
      lastTask.current = () => void exec(op, args, label, after, quiet);
      busyRef.current = true;
      if (!quiet) setBusy(label);
      setError("");
      let data: T;
      try {
        data = await request<T>(
          op,
          { key: config.key, ...args },
          {
            supersede: /^list(Load|Read|Search|Refresh|Page|Field)$/.test(op) ? `${config.key}:list` : undefined,
            onProgress: (text) => {
              if (!quiet) setBusy(text);
            },
          },
        );
      } catch (caught) {
        busyRef.current = false;
        setBusy(null);
        const failure = caught as BridgeError;
        if (failure.superseded) return;
        const message = failure.message || "BirchStreet action failed";
        writeLog("error", `${config.title}: ${message}`, { op });
        setError(message);
        return;
      }
      busyRef.current = false;
      setBusy(null);
      if (after) await after(data);
    },
    [config.key, config.title],
  );

  const load = useCallback(
    (view?: Option | string) => {
      const label = typeof view === "string" ? view : view?.label;
      return run<ListSnapshot>(
        "listLoad",
        {
          view,
          optionalView: typeof view === "string",
          autoZero: isAllView(label),
          zeroField: config.numberField,
        },
        label ? `Opening ${label}…` : `Opening ${config.title}…`,
        apply,
      );
    },
    [apply, config.numberField, config.title, run],
  );

  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    void load(config.defaultView);
  }, [active, config.defaultView, load]);

  // When the BirchStreet window that this screen opened is closed, read the
  // list again so status changes (Submit, Header Update…) show up.
  useEffect(
    () =>
      on("popup-close", (detail) => {
        if (!awaitingPopup.current || Number(detail.count) > 0) return;
        awaitingPopup.current = false;
        void run<ListSnapshot>("listRead", {}, "Updating the list…", apply, true);
      }),
    [apply, run],
  );

  const refresh = useCallback(() => {
    if (busyRef.current) return;
    void run<ListSnapshot>("listRefresh", {}, "Searching BirchStreet again…", apply);
  }, [apply, run]);

  const { scroller, pull, handlers } = usePullToRefresh(refresh, active && !!snap);

  const listMode = !!snap && snap.listMode && snap.field?.value === field;
  const fieldLabel = snap?.fields.find((option) => option.value === field)?.label || "Search";
  const viewLabel = snap?.view?.label || config.defaultView || config.title;

  async function changeField(value: string) {
    setField(value);
    setQuery("");
    if (!snap || snap.field?.value === value) return;
    await run<ListSnapshot>("listField", { field: { value } }, "Choosing the search field…", (data) => {
      apply(data);
      if (data.listMode) setChoice(data.listOptions.find((option) => option.value)?.value || "");
    });
  }

  async function search(event?: FormEvent) {
    event?.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    if (!snap) return;
    const fieldOption = { value: field };
    if (listMode) {
      const picked = snap.listOptions.find((option) => option.value === choice);
      if (!picked) return toast("Choose a value to search for.");
      await run<ListSnapshot>(
        "listSearch",
        { field: fieldOption, listValue: { value: picked.value, label: picked.label }, value: picked.label },
        `Searching ${fieldLabel}: ${picked.label}…`,
        apply,
      );
      return;
    }
    const value = query.trim();
    const numberSearch = !!value && !!config.allView && field === config.numberField;
    if (numberSearch) {
      // A REQ / PO number is searched in "All REQ's" / "All PO's", like in BirchStreet.
      await run<ListSnapshot>(
        "listSearch",
        { allView: config.allView, field: fieldOption, value },
        `Finding ${value}…`,
        apply,
      );
      return;
    }
    let sent = value;
    let sentField: { value: string } | null = fieldOption;
    if (!value && isAllView(snap.view?.label) && config.numberField) {
      // An empty "All …" view needs a 0 search to show anything.
      sent = "0";
      sentField = { value: config.numberField };
    }
    await run<ListSnapshot>(
      "listSearch",
      { field: sentField, value: sent, optionalField: true },
      value ? `Searching ${fieldLabel}: ${value}…` : "Searching BirchStreet…",
      apply,
    );
  }

  async function page(direction: "prev" | "next") {
    await run<ListSnapshot>("listPage", { direction }, direction === "next" ? "Next page…" : "Previous page…", (data) => {
      apply(data);
      scroller.current?.scrollTo({ top: 0 });
    });
  }

  function handleOutcome(result: ActionResult, label: string) {
    if (result.list) apply(result.list);
    if (result.outcome === "popup") {
      awaitingPopup.current = true;
      return;
    }
    if (result.outcome === "dialog" && result.dialog) {
      setDialog(result.dialog);
      return;
    }
    if (result.outcome === "reload") {
      toast(`${label} done`);
      return;
    }
    toast(`${label} was pressed in BirchStreet.`);
  }

  async function act(row: ListRow, action?: ListAction) {
    if (!snap) return;
    if (busyRef.current) return toast("BirchStreet is still working. One moment…");
    const number = rowNumber(snap, row);
    const label = action?.label || config.openHint;
    writeLog("info", `${config.noun} ${number}: ${label}`);
    await run<ActionResult>(
      "listAction",
      { row: { number, index: row.index }, action },
      `Opening ${label} for ${number || config.noun}…`,
      (result) => handleOutcome(result, label),
    );
  }

  async function answer(label: string) {
    setDialog(null);
    const name = label === "__close" ? "Close" : label;
    await run<ActionResult>("listDialog", { label }, `Pressing ${name}…`, (result) => handleOutcome(result, name));
  }

  function choose(row: ListRow, button: ListButton) {
    setActionRow(null);
    if (button.disabled) return toast(`${button.label} is not available for this document.`);
    const action = { id: button.id, label: button.label };
    if (RISKY.test(button.label)) setConfirm({ row, action });
    else void act(row, action);
  }

  const rows = snap?.rows || [];
  const initialLoading = !snap && !!busy;
  const primaryButtons = useMemo(() => {
    if (!snap) return [] as ListButton[];
    return config.primary
      .map((label) => matchButton(snap.buttons, label))
      .filter((button): button is ListButton => !!button);
  }, [config.primary, snap]);
  const otherButtons = useMemo(() => {
    if (!snap) return [] as ListButton[];
    return snap.buttons.filter((button) => !primaryButtons.includes(button));
  }, [primaryButtons, snap]);

  return (
    <section className={`screen ${active ? "active" : ""}`} aria-hidden={!active}>
      <div className="screen-scroll" ref={scroller} {...handlers}>
        <PullIndicator pull={pull} busy={!!busy} />
        <div className="screen-head">
          <div>
            <small>{config.noun}</small>
            <h2>{config.title}</h2>
          </div>
          {snap && snap.views.length > 0 && (
            <button className="view-chip" onClick={() => setViewsOpen(true)} disabled={!!busy}>
              <Icon name="layers" size={16} />
              <span>{viewLabel}</span>
              <Icon name="down" size={16} />
            </button>
          )}
        </div>

        {snap && (
          <form className="search-bar" onSubmit={search}>
            {snap.fields.length > 0 && (
              <label className="field-pick">
                <span className="sr-only">Search by</span>
                <select value={field} onChange={(event) => void changeField(event.target.value)} disabled={!!busy}>
                  {snap.fields.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <Icon name="down" size={14} />
              </label>
            )}
            {listMode ? (
              <label className="search-input">
                <span className="sr-only">{fieldLabel}</span>
                <select value={choice} onChange={(event) => setChoice(event.target.value)}>
                  {snap.listOptions.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="search-input">
                <span className="sr-only">{fieldLabel}</span>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={field === config.numberField ? config.numberHint : `Search ${fieldLabel}`}
                  enterKeyHint="search"
                  autoCapitalize="characters"
                  autoCorrect="off"
                />
                {query && (
                  <button type="button" className="clear-input" onClick={() => setQuery("")} aria-label="Clear">
                    <Icon name="close" size={16} />
                  </button>
                )}
              </label>
            )}
            <button className="search-go" disabled={!!busy} aria-label="Search">
              <Icon name="search" />
            </button>
          </form>
        )}

        {snap && snap.searchValue && !listMode && (
          <p className="search-note">
            BirchStreet search: <b>{snap.field?.label}</b> “{snap.searchValue}”
          </p>
        )}

        {busy && snap && <Working text={busy} />}
        {error && <ErrorCard message={error} onRetry={() => lastTask.current?.()} />}
        {initialLoading && (
          <>
            <Working text={busy || ""} />
            <SkeletonCards />
          </>
        )}

        {snap && rows.length === 0 && !busy && !error && (
          <div className="empty">
            <Icon name="search" size={26} />
            <b>Nothing found</b>
            <p>
              {isAllView(snap.view?.label)
                ? "BirchStreet shows this view empty until you search. Type a number or press search."
                : `No ${config.noun} documents in ${viewLabel}.`}
            </p>
          </div>
        )}

        <div className={`cards ${busy ? "dim" : ""}`}>
          {snap &&
            rows.map((row) => (
              <RowCard
                key={`${row.rowId}-${rowNumber(snap, row)}`}
                row={row}
                snap={snap}
                config={config}
                onTap={() => void act(row)}
                onHold={() => setActionRow(row)}
              />
            ))}
        </div>

        {snap && (snap.canPrev || snap.canNext || snap.page.count > 0) && (
          <div className="pager">
            <button className="btn ghost small" onClick={() => void page("prev")} disabled={!snap.canPrev || !!busy}>
              <Icon name="back" size={16} /> Prev
            </button>
            <span>
              {snap.page.total > 1 ? `Page ${snap.page.current} of ${snap.page.total}` : "Page 1"}
              {snap.page.count > 0 && (
                <small>
                  {snap.page.from}–{snap.page.to} of {snap.page.count}
                </small>
              )}
            </span>
            <button className="btn ghost small" onClick={() => void page("next")} disabled={!snap.canNext || !!busy}>
              Next <Icon name="next" size={16} />
            </button>
          </div>
        )}
        {snap && rows.length > 0 && <p className="hint">Tap to open · press and hold for actions</p>}
      </div>

      <Sheet open={viewsOpen} title={`${config.noun} views`} subtitle="Same views as BirchStreet" onClose={() => setViewsOpen(false)}>
        <div className="option-list">
          {snap?.views.map((option) => (
            <button
              key={option.value}
              className={option.value === snap.view?.value ? "selected" : ""}
              onClick={() => {
                setViewsOpen(false);
                setQuery("");
                void load(option);
              }}
            >
              <span>{option.label}</span>
              {option.value === snap.view?.value && <Icon name="check" size={18} />}
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet
        open={!!actionRow}
        title={actionRow && snap ? rowNumber(snap, actionRow) || config.noun : config.noun}
        subtitle={actionRow && snap ? statusOf(actionRow, config) || undefined : undefined}
        onClose={() => setActionRow(null)}
      >
        {actionRow && snap && (
          <div className="action-list">
            {primaryButtons.map((button) => (
              <button key={button.label} onClick={() => choose(actionRow, button)} disabled={button.disabled}>
                <span className="action-icon">
                  <Icon name={iconFor(button.label)} size={18} />
                </span>
                <span>{button.label}</span>
                <Icon name="next" size={16} />
              </button>
            ))}
            {otherButtons.length > 0 && <h4>More BirchStreet actions</h4>}
            {otherButtons.map((button) => (
              <button key={`${button.group}-${button.label}`} onClick={() => choose(actionRow, button)} disabled={button.disabled}>
                <span className="action-icon muted">
                  <Icon name={iconFor(button.label)} size={18} />
                </span>
                <span>
                  {button.label}
                  <small>{button.group}</small>
                </span>
                <Icon name="next" size={16} />
              </button>
            ))}
          </div>
        )}
      </Sheet>

      <Confirm
        open={!!confirm}
        title={confirm ? confirm.action.label : ""}
        message={
          confirm && snap
            ? `Press "${confirm.action.label}" in BirchStreet for ${rowNumber(snap, confirm.row) || "this document"}?`
            : ""
        }
        confirmLabel={confirm?.action.label || "Continue"}
        danger={!!confirm && /delete|disapprove|reset|remove|cancel/i.test(confirm.action.label)}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const pending = confirm;
          setConfirm(null);
          if (pending) void act(pending.row, pending.action);
        }}
      />

      <Sheet
        open={!!dialog}
        title={dialog?.title || "BirchStreet asks"}
        onClose={() => (dialog?.closable ? void answer("__close") : setDialog(null))}
        footer={
          dialog && (
            <div className="button-row wrap">
              {dialog.buttons.map((label, index) => (
                <button
                  key={label}
                  className={`btn ${index === 0 ? "primary" : "ghost"}`}
                  onClick={() => void answer(label)}
                >
                  {label}
                </button>
              ))}
            </div>
          )
        }
      >
        <p className="confirm-text">{dialog?.text || "BirchStreet is waiting for an answer."}</p>
        {dialog?.form && (
          <button className="btn ghost small" onClick={() => post({ type: "show-portal" })}>
            <Icon name="eye" size={16} /> Fill it in on the BirchStreet page
          </button>
        )}
      </Sheet>
    </section>
  );
}

function statusOf(row: ListRow, config: ListConfig) {
  for (const key of config.statusColumns) if (row.cells[key]) return row.cells[key];
  return "";
}

function iconFor(label: string): Parameters<typeof Icon>[0]["name"] {
  if (/print|view/i.test(label)) return "print";
  if (/submit|send/i.test(label)) return "send";
  if (/approv/i.test(label)) return "check";
  if (/header|edit|update/i.test(label)) return "sheet";
  if (/fulfil|receive/i.test(label)) return "box";
  if (/attach|link/i.test(label)) return "link";
  if (/history|detail|notes|info/i.test(label)) return "list";
  return "file";
}

function RowCard({
  row,
  snap,
  config,
  onTap,
  onHold,
}: {
  row: ListRow;
  snap: ListSnapshot;
  config: ListConfig;
  onTap: () => void;
  onHold: () => void;
}) {
  const press = useLongPress(onTap, onHold);
  const number = rowNumber(snap, row);
  const status = statusOf(row, config);
  const visible = snap.columns.filter((column) => !column.hidden);
  const subjectLines = (row.lines.SUBJECT && row.lines.SUBJECT.length ? row.lines.SUBJECT : [row.cells.SUBJECT || ""]).filter(Boolean);
  const titleText = config.titleColumn ? row.cells[config.titleColumn] : subjectLines[0];
  const secondLines = config.titleColumn ? [] : subjectLines.slice(1);
  const amountColumn = visible.find((column) => /AMT|AMOUNT/i.test(column.key) && row.cells[column.key]);
  const skip = new Set([snap.keyColumn, "SUBJECT", config.titleColumn || "", amountColumn?.key || "", ...config.statusColumns]);
  const meta = visible.filter((column) => !skip.has(column.key) && row.cells[column.key]);
  return (
    <article className="card row-card" {...press} role="button" tabIndex={0} onKeyDown={(event) => event.key === "Enter" && onTap()}>
      <header>
        <span className="doc-number">{number}</span>
        <StatusPill status={status} />
      </header>
      {titleText && <h3>{titleText}</h3>}
      {secondLines.map((line) => (
        <p className="subline" key={line}>
          {line}
        </p>
      ))}
      {meta.length > 0 && (
        <dl>
          {meta.slice(0, 8).map((column) => (
            <div key={column.key}>
              <dt>{column.label}</dt>
              <dd>{(row.lines[column.key] && row.lines[column.key].length > 1 ? row.lines[column.key].join(" · ") : row.cells[column.key])}</dd>
            </div>
          ))}
        </dl>
      )}
      {amountColumn && (
        <footer>
          <span>{amountColumn.label}</span>
          <b>{row.cells[amountColumn.key]}</b>
        </footer>
      )}
    </article>
  );
}
