export type Option = { value: string; label: string };

export type PageInfo = {
  text: string;
  current: number;
  total: number;
  from: number;
  to: number;
  count: number;
};

export type ListButton = { id: string; label: string; group: string; disabled: boolean };

export type ListRow = {
  index: number;
  rowId: string;
  cells: Record<string, string>;
  raw: Record<string, string>;
  lines: Record<string, string[]>;
  flags: Record<string, boolean>;
  selector: string;
  checked: boolean;
};

export type ListSnapshot = {
  type: string;
  title: string;
  url: string;
  views: Option[];
  view: Option | null;
  fields: Option[];
  field: Option | null;
  listMode: boolean;
  listOptions: Option[];
  listValue: Option | null;
  searchValue: string;
  columns: { index: number; key: string; label: string; hidden: boolean }[];
  keyColumn: string;
  rows: ListRow[];
  page: PageInfo;
  buttons: ListButton[];
  canPrev: boolean;
  canNext: boolean;
};

export type GridSnapshot = {
  entry: Option | null;
  headers: { colId: string; label: string }[];
  rows: { rowIndex: number; cells: Record<string, string> }[];
  filtered: string[];
  buttons: { id: string; label: string; disabled: boolean }[];
  source?: string;
  badge?: string;
};

export type ListAction = { id: string; label: string; rowLink?: boolean };

export type PortalUser = { name: string; account: string };
