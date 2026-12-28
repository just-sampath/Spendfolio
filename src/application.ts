/** Public application boundary. UI implementations depend on this module, not on the database or crypto. */
import { Vault, vault } from "./store";
import {
  blankSummary,
  mergeSummary,
  netWorth,
  schedule,
  sum,
  monthPlus,
  today,
  validDate,
  checkInt,
  type Account,
  type Bill,
  type Catalog,
  type Draft,
  type Entry,
  type Summary,
  type Valuation,
} from "./domain";
export type CatalogKey = keyof Catalog;
export type CatalogItem<K extends CatalogKey> = Catalog[K][number];
import type {
  ReportFilters,
  ReportResult,
  ReportPage,
  ReportCursor,
} from "./report";
export type { ReportFilters, ReportResult, ReportPage } from "./report";
export type Snapshot = {
  catalog: Catalog;
  summaryRows: { month: string; data: Summary }[];
  entries: Entry[];
  revision: number;
};
export class FinanceApplication {
  private sessionVersion = 0;
  private tail: Promise<unknown> = Promise.resolve();
  // One application writer at a time; IndexedDB revision CAS still protects
  // against independent tabs. Failed writes do not block following commands.
  private write<T>(fn: () => Promise<T>): Promise<T> {
    const version = this.sessionVersion;
    const result = this.tail.then(async () => {
      if (version !== this.sessionVersion)
        throw Error("Vault session changed; retry after unlocking.");
      return fn();
    });
    this.tail = result.catch(() => {});
    return result;
  }
  constructor(private readonly engine: Vault) {}
  exists() {
    return this.engine.exists();
  }
  async create(pass: string) {
    const result = await this.engine.create(pass);
    this.sessionVersion++;
    return result;
  }
  async unlock(pass: string) {
    const result = await this.engine.unlock(pass);
    this.sessionVersion++;
    return result;
  }
  lock() {
    this.sessionVersion++;
    this.engine.lock();
  }
  isUnlocked() {
    return !!this.engine.key;
  }
  onChange(fn: (event: { replaced?: boolean; revision?: number }) => void) {
    const handler = (e: MessageEvent) => fn(e.data);
    this.engine.channel?.addEventListener("message", handler);
    return () => this.engine.channel?.removeEventListener("message", handler);
  }
  async snapshot(): Promise<Snapshot> {
    const version = this.sessionVersion;
    for (let attempt = 0; attempt < 3; attempt++) {
      const catalog = await this.engine.refresh(),
        revision = this.engine.header!.revision;
      const [summaryRows, entries] = await Promise.all([
        this.engine.summaries(),
        this.engine.page(50),
      ]);
      const current = await this.engine.db.meta.get("vault");
      if (version !== this.sessionVersion || !this.engine.key)
        throw Error("Vault is locked");
      if (
        current?.revision === revision &&
        current.vaultId === this.engine.header?.vaultId &&
        this.engine.catalog === catalog
      )
        return {
          catalog: structuredClone(catalog),
          summaryRows,
          entries,
          revision,
        };
    }
    throw Error("Another window is changing the vault; refresh again.");
  }
  save(
    draft: Draft,
    existing?: { id: string; revision: number },
    operationId?: string,
  ) {
    return this.write(() => this.engine.save(draft, existing, operationId));
  }
  deleteEntry(id: string, revision: number) {
    return this.write(() => this.engine.deleteEntry(id, revision));
  }
  saveBatch(drafts: Draft[], operationId?: string) {
    return this.write(() => this.engine.saveBatch(drafts, operationId));
  }
  page(limit = 50, after?: Pick<Entry, "date" | "id">) {
    return this.engine.page(limit, after);
  }
  attach(entryId: string, file: File) {
    return this.write(() => this.engine.attach(entryId, file));
  }
  attachments(entryId: string) {
    return this.engine.attachments(entryId);
  }
  attachmentFile(id: string) {
    return this.engine.attachmentFile(id);
  }
  removeAttachment(id: string) {
    return this.write(() => this.engine.removeAttachment(id));
  }
  related(id: string) {
    return this.engine.related(id);
  }
  entry(id: string) {
    return this.engine.read<Entry>("e:" + id);
  }
  export() {
    return this.engine.export();
  }
  exportFile() {
    return this.engine.exportFile();
  }
  async storageUsage() {
    if (!navigator.storage?.estimate) return null;
    const { usage, quota } = await navigator.storage.estimate();
    return typeof usage === "number" && typeof quota === "number" && quota > 0
      ? { usage, quota }
      : null;
  }
  restore(data: string | Blob, pass: string) {
    return this.write(async () => {
      const result = await this.engine.restore(data, pass);
      this.sessionVersion++;
      return result;
    });
  }
  async reconcileBill(b: Bill) {
    const recorded = Math.max(
        0,
        -(await this.engine.balanceAt(b.account, b.end)),
      ),
      difference = checkInt(b.amount - recorded);
    return {
      recorded,
      difference,
      state:
        difference === 0
          ? "matched"
          : difference === b.rounding &&
              b.amount % 100 === 0 &&
              Math.abs(difference) < 100
            ? "rounding"
            : "review",
    } as const;
  }
  recordRounding(id: string) {
    return this.write(() => this.engine.recordRounding(id));
  }
  saveCatalog<K extends CatalogKey>(
    type: K,
    item: CatalogItem<K>,
    extra?: { opening?: number; negative?: boolean; date?: string },
  ) {
    return this.write(() => this.saveCatalogInternal(type, item, extra));
  }
  private async saveCatalogInternal<K extends CatalogKey>(
    type: K,
    item: CatalogItem<K>,
    extra?: { opening?: number; negative?: boolean; date?: string },
  ) {
    const c = await this.engine.refresh(),
      revision = this.engine.header!.revision;
    const a = item as any;
    if (
      !a.id ||
      (!["bills", "budgets", "valuations", "rewards"].includes(type) &&
        (!a.name || !String(a.name).trim()))
    )
      throw Error("Enter a valid name");
    const account = (id: string, allowed?: string[]) => {
      const x = c.accounts.find((a) => a.id === id);
      if (!x || x.archived || (allowed && !allowed.includes(x.type)))
        throw Error("Choose an appropriate active account");
      return x;
    };
    const nonnegative = (...values: number[]) => {
      if (values.some((x) => !Number.isSafeInteger(x) || x < 0))
        throw Error("Invalid monetary amount");
    };
    if (type === "accounts") {
      const existing = c.accounts.find((x) => x.id === a.id);
      if (existing && existing.type !== a.type)
        throw Error("Account type cannot be changed after creation");
      if (
        ![
          "bank",
          "cash",
          "wallet",
          "card",
          "loan",
          "investment",
          "fd",
        ].includes(a.type)
      )
        throw Error("Invalid account type");
      if (a.limit !== undefined) nonnegative(a.limit);
      for (const n of [a.cycleDay, a.dueDay])
        if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > 31))
          throw Error("Invalid billing day");
      if (!existing)
        return this.engine.addAccount(
          a,
          extra?.opening ?? 0,
          extra?.negative ?? false,
          extra?.date ?? today(),
        );
    }
    if (type === "bills") {
      account(a.account, ["card"]);
      validDate(a.start);
      validDate(a.end);
      validDate(a.due);
      nonnegative(a.amount, a.minimum);
      if (
        a.start > a.end ||
        a.due < a.end ||
        a.minimum > a.amount ||
        !Number.isInteger(a.rounding) ||
        Math.abs(a.rounding) > 99
      )
        throw Error("Check billing dates and amounts");
      const existing = c.bills.find((b) => b.id === a.id);
      if (existing) {
        const linked = await this.engine.related(existing.id);
        if (
          linked.some((e) => e.kind === "rounding") &&
          (existing.amount !== a.amount ||
            existing.rounding !== a.rounding ||
            existing.end !== a.end ||
            existing.account !== a.account)
        )
          throw Error(
            "Reverse the recorded rounding before changing the statement",
          );
        if (
          linked.some(
            (e) =>
              ["transfer", "loan-payment"].includes(e.kind) && e.date < a.end,
          )
        )
          throw Error("Statement closing date cannot follow a linked payment");
      }
      if (
        existing &&
        existing.account !== a.account &&
        (await this.engine.related(existing.id)).length
      )
        throw Error("Cannot change the card on a bill with recorded payments");
      if (
        c.bills.some(
          (b) => b.id !== a.id && b.account === a.account && b.end === a.end,
        )
      )
        throw Error("A bill for this card and statement end already exists");
    }
    if (type === "plans") {
      account(a.account, ["card", "loan"]);
      schedule(a);
      if (a.purchase) {
        const purchase = await this.entry(a.purchase);
        if (!purchase || purchase.kind !== "expense")
          throw Error("Choose a valid original purchase ID");
        if (c.plans.some((p) => p.purchase === a.purchase && p.id !== a.id))
          throw Error("Purchase already has a plan");
      }
      const old = c.plans.find((p) => p.id === a.id);
      const existingPayments = await this.engine.related(a.id);
      if (
        existingPayments.some(
          (e) => e.draft?.installment && e.draft.installment > a.months,
        )
      )
        throw Error("Plan length cannot exclude a recorded instalment");
      const paidPrincipal = sum(
        (await this.engine.related(a.id))
          .filter((e) => e.kind === "loan-payment")
          .map((e) => e.draft?.principal ?? 0),
      );
      if (paidPrincipal > a.principal)
        throw Error("Plan principal is below recorded repayments");
      if (
        old &&
        old.account !== a.account &&
        (await this.engine.related(a.id)).length
      )
        throw Error("Cannot change the liability account after payments");
    }
    if (type === "valuations") {
      validDate(a.date);
      nonnegative(a.amount);
      return this.engine.recordValuation(a as Valuation);
    }
    if (type === "earmarks") {
      account(a.account, ["bank", "cash", "wallet"]);
      nonnegative(a.amount);
      if (a.amount === 0) throw Error("Enter a positive earmark");
    }
    if (type === "budgets") {
      nonnegative(a.amount);
      if (
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(a.month) ||
        a.amount <= 0 ||
        (a.category && !c.categories.some((x) => x.id === a.category))
      )
        throw Error("Invalid budget");
      if (
        c.budgets.some(
          (b) =>
            b.id !== a.id && b.month === a.month && b.category === a.category,
        )
      )
        throw Error("A budget already exists for this month and category");
    }
    if (type === "subscriptions") {
      account(a.account);
      validDate(a.next);
      nonnegative(a.amount);
      if (
        !["monthly", "yearly", "weekly"].includes(a.interval) ||
        !["active", "paused", "cancelled"].includes(a.status) ||
        !a.category
      )
        throw Error("Invalid subscription");
    }
    if (type === "insurance") {
      account(a.account);
      validDate(a.next);
      if (a.maturity) validDate(a.maturity);
      nonnegative(a.premium);
    }
    if (type === "rewards") {
      account(a.account, ["card"]);
      validDate(a.date);
      if (!Number.isSafeInteger(a.points) || !a.points)
        throw Error("Enter valid non-zero points");
    }
    return this.engine.changeCatalog((next) => {
      const items = next[type] as Array<CatalogItem<K>>;
      const i = items.findIndex((x: any) => x.id === a.id);
      if (i < 0) items.push(item);
      else items[i] = item;
    }, revision);
  }
  removeCatalog(type: CatalogKey, id: string) {
    return this.write(() => this.removeCatalogInternal(type, id));
  }
  private async removeCatalogInternal(type: CatalogKey, id: string) {
    if (!["earmarks", "budgets", "rewards", "templates"].includes(type))
      throw Error(
        "This record may be referenced by financial history; retain it instead.",
      );
    return this.engine.changeCatalog((c) => {
      const rows = c[type] as any[];
      const i = rows.findIndex((x) => x.id === id);
      if (i >= 0) rows.splice(i, 1);
    });
  }
  runReport(
    filters: ReportFilters,
    catalog: Catalog,
    done: (result: ReportResult | { error: string }) => void,
  ): Worker {
    return this.reportWorker(
      filters,
      catalog,
      this.engine.header?.revision,
      done as (r: ReportResult | ReportPage | { error: string }) => void,
    );
  }
  runReportPage(
    filters: ReportFilters,
    catalog: Catalog,
    revision: number,
    after: ReportCursor,
    done: (result: ReportPage | { error: string }) => void,
  ): Worker {
    return this.reportWorker(
      filters,
      catalog,
      revision,
      done as (r: ReportResult | ReportPage | { error: string }) => void,
      after,
    );
  }
  private reportWorker(
    filters: ReportFilters,
    catalog: Catalog,
    revision: number | undefined,
    done: (result: ReportResult | ReportPage | { error: string }) => void,
    after?: ReportCursor,
  ): Worker {
    if (!this.engine.key || !this.engine.header) throw Error("Vault is locked");
    validDate(filters.from);
    validDate(filters.to);
    if (filters.from > filters.to)
      throw Error("Start date must precede end date");
    const session = this.sessionVersion;
    const w = new Worker(new URL("./report.worker.ts", import.meta.url), {
      type: "module",
    });
    w.onmessage = (e) => {
      if (session === this.sessionVersion && this.engine.key) done(e.data);
      w.terminate();
    };
    w.onerror = () => {
      if (session === this.sessionVersion && this.engine.key)
        done({ error: "Unable to calculate report." });
      w.terminate();
    };
    w.postMessage({
      key: this.engine.key,
      header: this.engine.header,
      catalog,
      revision,
      after,
      ...filters,
    });
    return w;
  }
}
export const application = new FinanceApplication(vault);
export function portfolio(
  c: Catalog,
  summaryRows: Snapshot["summaryRows"],
  month: string,
) {
  const totals = summaryRows.reduce(
      (s, r) => mergeSummary(s, r.data),
      blankSummary(),
    ),
    monthly =
      summaryRows.find((x) => x.month === month)?.data ?? blankSummary(),
    previous =
      summaryRows.find(
        (x) => x.month === monthPlus(month + "-01", -1).slice(0, 7),
      )?.data ?? blankSummary();
  const balance = (id: string) => totals.balance[id] ?? 0,
    liquidity = sum(
      c.accounts
        .filter((a) => ["bank", "cash", "wallet"].includes(a.type))
        .map((a) => balance(a.id)),
    ),
    reserved = sum(c.earmarks.map((a) => a.amount)),
    cardDebt = sum(
      c.accounts
        .filter((a) => a.type === "card")
        .map((a) => Math.max(0, -balance(a.id))),
    ),
    receivables = sum(
      c.people.map((p) =>
        Math.max(0, totals.balance["@receivable:" + p.id] ?? 0),
      ),
    ),
    latestBills = [
      ...new Map(
        c.bills
          .slice()
          .sort((a, b) => a.end.localeCompare(b.end))
          .map((b) => [b.account, b]),
      ).values(),
    ];
  return {
    totals,
    monthly,
    previous,
    balance,
    liquidity,
    reserved,
    cardDebt,
    receivables,
    latestBills,
    netWorth: netWorth(totals, c),
    cardBills: totals.billPaid,
  };
}
