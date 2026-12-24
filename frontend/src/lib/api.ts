import { enqueueOfflineMutation, generateIdempotencyKey } from "./offlineQueue";

export interface CategoryStyle {
  color: string;
  icon: string;
}

export interface CategoryDetail {
  name: string;
  color: string;
  icon: string;
  tx_count: number;
  expense_count: number;
  income_count: number;
  total_expense: number;
  total_income: number;
  net_amount: number;
  expense_share_pct: number;
  rule_count: number;
  is_deletable: boolean;
}

export interface WalletBalance {
  id: number;
  name: string;
  initial_balance: number;
  balance: number;
  is_active: boolean;
  color: string;
  icon: string;
  tx_count?: number;
  total_in?: number;
  total_out?: number;
}

export interface TransactionRow {
  id: number;
  timestamp: string;
  date_display: string;
  type: "Expense" | "Income" | "Transfer";
  category: string;
  amount: number;
  currency: string;
  memo: string;
  wallet_raw: string;
  source_wallet: string;
  target_wallet: string | null;
  source_file: string | null;
  wallet_effect?: number;
  wallet_direction?: string;
}

export interface BudgetItem {
  id: number;
  category: string;
  month_key: string;
  limit_amount: number;
  rollover_enabled: boolean;
  rollover_amount: number;
  effective_limit: number;
  spent_amount: number;
  remaining_amount: number;
  utilization_pct: number;
  status: "SAFE" | "NEAR LIMIT" | "OVER BUDGET";
}

export interface BudgetStatusResponse {
  month_key: string;
  items: BudgetItem[];
  unbudgeted_expenses: { category: string; spent_amount: number }[];
  total_limit: number;
  total_effective_limit: number;
  total_spent: number;
  total_all_expenses: number;
  overall_pct: number;
  overall_status: "SAFE" | "NEAR LIMIT" | "OVER BUDGET";
  categories?: string[];
  category_styles?: Record<string, CategoryStyle>;
}

export interface RecurringBill {
  id: number;
  title: string;
  category: string;
  wallet: string;
  amount: number;
  frequency: "WEEKLY" | "MONTHLY" | "YEARLY";
  due_day: number;
  next_due_date: string;
  auto_remind_days: number;
  is_active: boolean;
  days_until_due: number;
  due_status: "OVERDUE" | "DUE TODAY" | "UPCOMING" | "SCHEDULED";
}

export interface DebtPayment {
  id: number;
  debt_id: number;
  amount: number;
  paid_at: string;
  wallet: string;
  transaction_id: number | null;
  note: string;
}

export interface DebtItem {
  id: number;
  title: string;
  counterparty: string;
  debt_type: "DEBT_OWED" | "RECEIVABLE";
  principal_amount: number;
  remaining_amount: number;
  paid_amount: number;
  progress_pct: number;
  due_date: string | null;
  status: "ACTIVE" | "PARTIAL" | "PAID";
  memo: string;
  created_at: string;
  payments: DebtPayment[];
}

export interface DebtsSummary {
  total_debt_owed_remaining: number;
  total_receivable_remaining: number;
  net_debt_position: number;
  active_count: number;
  paid_count: number;
  total_count: number;
}

export interface StagingRow {
  approved: boolean;
  dup_status: string;
  dup_detail?: string;
  date_display: string;
  type: "Expense" | "Income" | "Transfer";
  category: string;
  amount: number;
  currency: string;
  memo: string;
  wallet_raw: string;
  source_file: string;
}

export interface DashboardPayload {
  period: string;
  wallet: string;
  month_key: string;
  total_transactions_db: number;
  filtered_count: number;
  summary: {
    total_income: number;
    total_expense_abs: number;
    net_cashflow: number;
    transfer_volume: number;
    income_count: number;
    expense_count: number;
    transfer_count: number;
  };
  total_combined_balance: number;
  wallet_balances: WalletBalance[];
  time_series: { Periode: string; Pemasukan: number; Pengeluaran: number }[];
  expense_by_category: { Kategori: string; Total: number; Persentase: number }[];
  budget_status: BudgetStatusResponse;
  upcoming_bills: RecurringBill[];
  debts_summary: DebtsSummary;
  categories?: string[];
  category_styles?: Record<string, CategoryStyle>;
  lan_hint: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function formatIDR(value: number, withSign = false): string {
  const rounded = Math.round(Number(value || 0));
  const absFormatted = Math.abs(rounded).toLocaleString("id-ID");
  if (rounded < 0) return `-Rp ${absFormatted}`;
  if (withSign && rounded > 0) return `+Rp ${absFormatted}`;
  return `Rp ${absFormatted}`;
}

export function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export async function fetchCategories(includeTransfer = false): Promise<string[]> {
  const res = await apiFetch<{ items: string[] }>(
    `/api/categories?include_transfer=${includeTransfer ? "true" : "false"}`
  );
  return res.items;
}

export async function fetchCategoryDetails(
  period = "Semua"
): Promise<{ items: string[]; details: CategoryDetail[]; period: string }> {
  return apiFetch<{ items: string[]; details: CategoryDetail[]; period: string }>(
    `/api/categories?period=${encodeURIComponent(period)}`
  );
}

export async function createCategory(
  name: string,
  keywords = "",
  color?: string,
  icon?: string
): Promise<{ category: string; style?: CategoryStyle; items: string[] }> {
  return apiFetch<{ category: string; style?: CategoryStyle; items: string[] }>(
    "/api/categories",
    {
      method: "POST",
      body: JSON.stringify({
        name,
        keywords,
        ...(color ? { color } : {}),
        ...(icon ? { icon } : {}),
      }),
    }
  );
}

export async function updateCategoryStyle(
  name: string,
  payload: { color?: string; icon?: string }
): Promise<{ updated: boolean; category: { name: string; color: string; icon: string } }> {
  return apiFetch<{ updated: boolean; category: { name: string; color: string; icon: string } }>(
    `/api/categories/${encodeURIComponent(name)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteCategory(
  name: string
): Promise<{ deleted: boolean; in_use_transactions: number; items: string[] }> {
  return apiFetch<{ deleted: boolean; in_use_transactions: number; items: string[] }>(
    `/api/categories/${encodeURIComponent(name)}`,
    { method: "DELETE" }
  );
}

export async function fetchWallets(activeOnly = false): Promise<WalletBalance[]> {
  const res = await apiFetch<{ items: WalletBalance[] }>(
    `/api/wallets?active_only=${activeOnly ? "true" : "false"}`
  );
  return res.items;
}

export async function createWallet(
  name: string,
  initialBalance = 0,
  color?: string,
  icon?: string
): Promise<{ saved: boolean }> {
  return apiFetch<{ saved: boolean }>("/api/wallets", {
    method: "POST",
    body: JSON.stringify({
      name,
      initial_balance: initialBalance,
      is_active: true,
      ...(color ? { color } : {}),
      ...(icon ? { icon } : {}),
    }),
  });
}

export async function updateWallet(
  walletId: number,
  payload: {
    initial_balance: number;
    is_active: boolean;
    color?: string;
    icon?: string;
  }
): Promise<{ updated: boolean }> {
  return apiFetch<{ updated: boolean }>(`/api/wallets/${walletId}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function deleteWallet(walletId: number): Promise<{ deleted: boolean }> {
  return apiFetch<{ deleted: boolean }>(`/api/wallets/${walletId}`, {
    method: "DELETE",
  });
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const savedTok = localStorage.getItem("lokafin_token");
  if (savedTok && !headers.has("X-LokaFin-Token")) {
    headers.set("X-LokaFin-Token", savedTok);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    let msg = res.statusText;
    try {
      const errData = await res.json();
      msg = errData.detail || msg;
    } catch {
      // ignore non-json error
    }
    throw new ApiError(res.status, msg);
  }

  return res.json() as Promise<T>;
}

export async function postTransactionIdempotent(
  payload: Record<string, unknown>,
  label = "Transaksi"
): Promise<{ inserted: number; skipped: number; queued?: boolean; idempotencyKey: string }> {
  const idemKey = generateIdempotencyKey("tx");
  try {
    const res = await apiFetch<{
      inserted: number;
      skipped: number;
      idempotent_replay?: boolean;
    }>("/api/transactions", {
      method: "POST",
      headers: { "Idempotency-Key": idemKey },
      body: JSON.stringify(payload),
    });
    return { ...res, queued: false, idempotencyKey: idemKey };
  } catch (err) {
    // Only queue when offline / network unreachable (not HTTP 4xx/5xx validation errors)
    if (err instanceof ApiError) {
      throw err;
    }
    enqueueOfflineMutation({
      idempotencyKey: idemKey,
      path: "/api/transactions",
      method: "POST",
      body: payload,
      label,
      createdAt: new Date().toISOString(),
    });
    return { inserted: 0, skipped: 0, queued: true, idempotencyKey: idemKey };
  }
}

export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const headers = new Headers();
  const savedTok = localStorage.getItem("lokafin_token");
  if (savedTok) headers.set("X-LokaFin-Token", savedTok);

  const res = await fetch(path, { headers, credentials: "include" });
  if (!res.ok) {
    throw new ApiError(res.status, "Gagal mengunduh file.");
  }
  const disp = res.headers.get("Content-Disposition") || "";
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match ? match[1] : fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
