import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BridgeError, on, post, request } from "../bridge";
import { writeLog } from "../log";
import { toast } from "../toast";
import type { GridSnapshot, Option } from "../types";
import {
  ErrorCard,
  Icon,
  PullIndicator,
  Sheet,
  SkeletonCards,
  Spinner,
  Working,
  usePullToRefresh,
} from "../ui";

export type GridConfig = {
  key: "inventory" | "orderSheet";
  title: string;
  noun: string;
  pickLabel: string;
  quantityColumn?: string;
  primaryButton?: { id: string; label: string };
};

type Dialog = { title: string; text: string; buttons: string[]; closable: boolean; form: boolean };
type ButtonResult = { outcome: "popup" | "done" | "dialog"; dialog?: Dialog; grid?: GridSnapshot };

const PAGE = 40;
const PART = "Part #";
const HIDDEN = new Set(["Sort order", ""]);

export default function GridScreen({ config, active }: { config: GridConfig; active: boolean }) {
  const [grid, setGrid] = useState<GridSnapshot | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [entries, setEntries] = useState<Option[] | null>(null);
  const [entriesBusy, setEntriesBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [column, setColumn] = useState(PART);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const started = useRef(false);
  const busyRef = useRef(false);
  const lastTask = useRef<(() => void) | null>(null);
  const sentinel = useRef<HTMLDivElement | null>(null);

  const apply = useCallback((next: GridSnapshot | null | undefined) => {
    if (!next) return;
    setGrid(next);
    setError("");
    setShown(PAGE);
    setQuantities({});
  }, []);

  const run = useCallback(
    async function exec<T>(
      op: string,
      args: Record<string, unknown>,
      label: string,
      after?: (data: T) => void,
    ): Promise<void> {
      lastTask.current = () => void exec(op, args, label, after);
      busyRef.current = true;
      setBusy(label);
      setError("");
      let data: T;
      try {
        data = await request<T>(
          op,
          { key: config.key, ...args },
          {
            supersede: /^grid(Read|SelectEntry|Filter|ClearFilter|Reload)$/.test(op) ? `${config.key}:grid` : undefined,
            onProgress: setBusy,
            timeoutMs: 240000,
          },
        );
      } catch (caught) {
        busyRef.current = false;
        setBusy(null);
        const failure = caught as BridgeError;
        if (failure.superseded) return;
        writeLog("error", `${config.title}: ${failure.message}`, { op });
        setError(failure.message || "BirchStreet action failed");
        return;
      }
      busyRef.current = false;
      setBusy(null);
      after?.(data);
    },
    [config.key, config.title],
  );

  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    void run<GridSnapshot>("gridRead", {}, `Opening ${config.title}…`, (data) => {
      apply(data);
      if (!data.entry) setPickerOpen(true);
    });
  }, [active, apply, config.title, run]);

  // The selectize dropdown only fills its options while it is open, so the
  // list is read every time the picker opens.
  useEffect(() => {
    if (!pickerOpen) return;
    let cancelled = false;
    setEntriesBusy(true);
    request<{ options: Option[]; current: Option | null }>(
      "gridEntries",
      { key: config.key },
      { timeoutMs: 90000 },
    )
      .then((data) => {
        if (!cancelled) setEntries(data.options);
      })
      .catch((caught: BridgeError) => {
        if (!cancelled && !caught.superseded) toast(caught.message);
      })
      .finally(() => {
        if (!cancelled) setEntriesBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [config.key, pickerOpen]);

  const refresh = useCallback(() => {
    if (busyRef.current) return;
    if (!grid?.entry) {
      setPickerOpen(true);
      return;
    }
    void run<GridSnapshot>("gridReload", {}, "Reloading from BirchStreet…", apply);
  }, [apply, grid?.entry, run]);

  const { scroller, pull, handlers } = usePullToRefresh(refresh, active && !!grid);

  const rows = grid?.rows || [];
  const columns = useMemo(
    () => (grid?.headers || []).map((header) => header.label).filter((label) => !HIDDEN.has(label)),
    [grid?.headers],
  );

  useEffect(() => {
    if (columns.length && !columns.includes(column)) setColumn(columns.includes(PART) ? PART : columns[0]);
  }, [column, columns]);

  // Render long grids in chunks as the person scrolls.
  useEffect(() => {
    const target = sentinel.current;
    if (!target || shown >= rows.length) return;
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((item) => item.isIntersecting)) setShown((count) => count + PAGE);
      },
      { root: scroller.current, rootMargin: "600px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [rows.length, scroller, shown]);

  useEffect(
    () =>
      on("popup-close", (detail) => {
        if (Number(detail.count) > 0 || !active || !grid?.entry) return;
        void run<GridSnapshot>("gridRead", {}, "Updating items…", apply);
      }),
    [active, apply, grid?.entry, run],
  );

  function pick(option: Option) {
    setPickerOpen(false);
    setQuery("");
    void run<GridSnapshot>("gridSelectEntry", { value: option.value, label: option.label }, `Selecting ${option.label}…`, apply);
  }

  function search(event?: FormEvent) {
    event?.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    if (!grid?.entry) return setPickerOpen(true);
    const value = query.trim();
    if (!value) {
      if (grid.filtered.length) void run<GridSnapshot>("gridClearFilter", {}, "Clearing the filter…", apply);
      return;
    }
    void run<GridSnapshot>("gridFilter", { column, value }, `Filtering ${column}: ${value}…`, apply);
  }

  function clearFilter() {
    setQuery("");
    void run<GridSnapshot>("gridClearFilter", {}, "Clearing the filter…", apply);
  }

  async function saveQuantity(part: string) {
    if (!config.quantityColumn) return;
    const value = (quantities[part] ?? "").trim();
    if (value !== "" && !/^\d+(\.\d+)?$/.test(value)) return toast("Enter a number.");
    if (busyRef.current) return toast("BirchStreet is still working. One moment…");
    setSaving(part);
    busyRef.current = true;
    try {
      const result = await request<{ ok: boolean; filtered?: boolean }>(
        "gridSetQuantity",
        { key: config.key, part, quantity: value },
        { onProgress: setBusy, timeoutMs: 90000 },
      );
      if (result.filtered) {
        // BirchStreet had to filter to reach the row: show the grid as it is now.
        const fresh = await request<GridSnapshot>("gridRead", { key: config.key }, { timeoutMs: 90000 });
        apply(fresh);
      }
      setGrid((current) =>
        current
          ? {
              ...current,
              rows: current.rows.map((row) =>
                row.cells[PART] === part ? { ...row, cells: { ...row.cells, [config.quantityColumn!]: value } } : row,
              ),
            }
          : current,
      );
      setQuantities((current) => {
        const next = { ...current };
        delete next[part];
        return next;
      });
      writeLog("info", `${config.title}: quantity ${value || "cleared"} for ${part}`);
    } catch (caught) {
      toast((caught as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(null);
      setSaving(null);
    }
  }

  function handleButtonResult(result: ButtonResult, label: string) {
    if (result.grid) apply(result.grid);
    if (result.outcome === "dialog" && result.dialog) setDialog(result.dialog);
    else if (result.outcome === "done") toast(`${label} was pressed in BirchStreet.`);
  }

  function press(button: { id: string; label: string }) {
    setMoreOpen(false);
    if (Object.keys(quantities).length) toast("Save or clear the quantities you typed first.");
    void run<ButtonResult>("gridButton", { id: button.id, label: button.label }, `Pressing ${button.label}…`, (result) =>
      handleButtonResult(result, button.label),
    );
  }

  function answer(label: string) {
    setDialog(null);
    const name = label === "__close" ? "Close" : label;
    void run<ButtonResult>("gridDialog", { label }, `Pressing ${name}…`, (result) => handleButtonResult(result, name));
  }

  const entryLabel = grid?.entry?.label;
  const filteredEntries = (entries || []).filter((option) =>
    option.label.toLowerCase().includes(pickerQuery.trim().toLowerCase()),
  );
  const otherButtons = (grid?.buttons || []).filter((button) => button.id !== config.primaryButton?.id);
  const pendingCount = Object.keys(quantities).length;

  return (
    <section className={`screen ${active ? "active" : ""}`} aria-hidden={!active}>
      <div className="screen-scroll" ref={scroller} {...handlers}>
        <PullIndicator pull={pull} busy={!!busy} />
        <div className="screen-head">
          <div>
            <small>{config.noun}</small>
            <h2>{config.title}</h2>
          </div>
          {grid && grid.buttons.length > 0 && (
            <button className="icon-button soft" onClick={() => setMoreOpen(true)} aria-label="BirchStreet buttons">
              <Icon name="more" />
            </button>
          )}
        </div>

        <button className="entry-chip" onClick={() => setPickerOpen(true)} disabled={!!busy && !grid}>
          <span>
            <small>{config.pickLabel}</small>
            <b>{entryLabel || `Tap to ${config.pickLabel.toLowerCase()}`}</b>
          </span>
          <Icon name="down" />
        </button>

        {grid?.entry && (
          <form className="search-bar" onSubmit={search}>
            <label className="field-pick">
              <span className="sr-only">Column</span>
              <select value={column} onChange={(event) => setColumn(event.target.value)}>
                {columns.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </select>
              <Icon name="down" size={14} />
            </label>
            <label className="search-input">
              <span className="sr-only">Filter</span>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={`Filter ${column}`}
                enterKeyHint="search"
                autoCorrect="off"
              />
              {query && (
                <button type="button" className="clear-input" onClick={() => setQuery("")} aria-label="Clear">
                  <Icon name="close" size={16} />
                </button>
              )}
            </label>
            <button className="search-go" disabled={!!busy} aria-label="Apply filter">
              <Icon name="search" />
            </button>
          </form>
        )}

        {grid && grid.filtered.length > 0 && (
          <div className="filter-chips">
            {grid.filtered.map((label) => (
              <button key={label} className="filter-chip" onClick={clearFilter} disabled={!!busy}>
                <Icon name="filter" size={14} /> {label} filter <Icon name="close" size={14} />
              </button>
            ))}
          </div>
        )}

        {busy && <Working text={busy} />}
        {error && <ErrorCard message={error} onRetry={() => lastTask.current?.()} />}
        {!grid && busy && <SkeletonCards />}

        {grid && !grid.entry && !busy && (
          <div className="empty">
            <Icon name="box" size={26} />
            <b>{config.pickLabel}</b>
            <p>Choose from the same list as BirchStreet to see its items.</p>
            <button className="btn primary" onClick={() => setPickerOpen(true)}>
              {config.pickLabel}
            </button>
          </div>
        )}

        {grid?.entry && (
          <p className="count-line">
            {rows.length} item{rows.length === 1 ? "" : "s"}
            {grid.badge && grid.badge !== String(rows.length) ? ` · BirchStreet shows ${grid.badge}` : ""}
          </p>
        )}

        {grid?.entry && rows.length === 0 && !busy && !error && (
          <div className="empty">
            <Icon name="search" size={26} />
            <b>No items</b>
            <p>{grid.filtered.length ? "Nothing matches this filter." : "BirchStreet has no items here."}</p>
          </div>
        )}

        <div className={`cards ${busy ? "dim" : ""}`}>
          {rows.slice(0, shown).map((row) => {
            const part = row.cells[PART] || "";
            const title = row.cells.Description || part;
            const meta = columns.filter(
              (label) => label !== PART && label !== "Description" && label !== config.quantityColumn && row.cells[label],
            );
            const typed = quantities[part];
            const current = config.quantityColumn ? row.cells[config.quantityColumn] || "" : "";
            const value = typed ?? current;
            return (
              <article className="card item-card" key={`${row.rowIndex}-${part}`}>
                <header>
                  <span className="doc-number">{part}</span>
                </header>
                <h3>{title}</h3>
                {meta.length > 0 && (
                  <dl>
                    {meta.map((label) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{row.cells[label]}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {config.quantityColumn && part && (
                  <div className="qty-row">
                    <span>{config.quantityColumn}</span>
                    <div className="stepper">
                      <button
                        aria-label="Less"
                        onClick={() =>
                          setQuantities((all) => ({ ...all, [part]: String(Math.max(0, (Number(value) || 0) - 1) || "") }))
                        }
                      >
                        <Icon name="minus" size={16} />
                      </button>
                      <input
                        inputMode="decimal"
                        value={value}
                        placeholder="0"
                        onChange={(event) => setQuantities((all) => ({ ...all, [part]: event.target.value }))}
                        onKeyDown={(event) => event.key === "Enter" && void saveQuantity(part)}
                        aria-label={`${config.quantityColumn} for ${part}`}
                      />
                      <button
                        aria-label="More"
                        onClick={() => setQuantities((all) => ({ ...all, [part]: String((Number(value) || 0) + 1) }))}
                      >
                        <Icon name="plus" size={16} />
                      </button>
                    </div>
                    {typed !== undefined && typed !== current && (
                      <button className="btn primary small" onClick={() => void saveQuantity(part)} disabled={saving === part}>
                        {saving === part ? <Spinner size={14} /> : "Save"}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
          {shown < rows.length && (
            <div ref={sentinel} className="more-rows">
              <Spinner size={14} /> Showing {shown} of {rows.length}
            </div>
          )}
        </div>
      </div>

      {config.primaryButton && grid?.entry && (
        <div className="action-bar">
          {pendingCount > 0 && <span>{pendingCount} unsaved</span>}
          <button className="btn primary" onClick={() => press(config.primaryButton!)} disabled={!!busy}>
            <Icon name="send" size={16} /> {config.primaryButton.label}
          </button>
        </div>
      )}

      <Sheet
        open={pickerOpen}
        title={config.pickLabel}
        subtitle={entriesBusy ? "Opening the BirchStreet dropdown…" : `${entries?.length ?? 0} choices from BirchStreet`}
        onClose={() => setPickerOpen(false)}
      >
        <label className="search-input in-sheet">
          <Icon name="search" size={16} />
          <input value={pickerQuery} onChange={(event) => setPickerQuery(event.target.value)} placeholder="Find" />
        </label>
        {entriesBusy && !entries && <Working text="BirchStreet loads this list when the dropdown opens…" />}
        <div className="option-list">
          {filteredEntries.map((option) => (
            <button
              key={option.value}
              className={option.value === grid?.entry?.value ? "selected" : ""}
              onClick={() => pick(option)}
            >
              <span>{option.label}</span>
              {option.value === grid?.entry?.value && <Icon name="check" size={18} />}
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={moreOpen} title={`${config.title} buttons`} subtitle="Pressed in BirchStreet" onClose={() => setMoreOpen(false)}>
        <div className="action-list">
          {otherButtons.map((button) => (
            <button key={`${button.id}-${button.label}`} onClick={() => press(button)} disabled={button.disabled}>
              <span className="action-icon muted">
                <Icon name="file" size={18} />
              </span>
              <span>{button.label}</span>
              <Icon name="next" size={16} />
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet
        open={!!dialog}
        title={dialog?.title || "BirchStreet asks"}
        onClose={() => (dialog?.closable ? answer("__close") : setDialog(null))}
        footer={
          dialog && (
            <div className="button-row wrap">
              {dialog.buttons.map((label, index) => (
                <button key={label} className={`btn ${index === 0 ? "primary" : "ghost"}`} onClick={() => answer(label)}>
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
