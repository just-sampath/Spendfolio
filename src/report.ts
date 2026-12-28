import type { Vault } from "./store";
import {
  apply,
  blankSummary,
  mergeSummary,
  monthOf,
  type Catalog,
  type Entry,
  type Summary,
} from "./domain";

export type ReportFilters = {
  from: string;
  to: string;
  account: string;
  category: string;
  person: string;
  trip: string;
  merchant: string;
  search: string;
};
export type ReportResult = {
  summary: Summary;
  count: number;
  first: Entry[];
  revision: number;
};
export type ReportPage = { first: Entry[]; revision: number; hasMore: boolean };
export type ReportCursor = Pick<Entry, "id" | "date">;
const PAGE = 250;

export async function calculateReport(
  v: Vault,
  catalog: Catalog,
  p: ReportFilters,
  revision: number,
  after?: ReportCursor,
): Promise<ReportResult | ReportPage> {
  const expected = v.header;
  if (!expected || expected.revision !== revision)
    throw Error("Data changed. Calculate the report again.");
  async function checkRevision() {
    const h = await v.db.meta.get("vault");
    if (h?.revision !== revision || h.vaultId !== expected!.vaultId)
      throw Error("Data changed during report. Calculate it again.");
  }
  await checkRevision();
  const refs = [
    p.account && "account:" + p.account,
    p.person && "person:" + p.person,
    p.trip && "trip:" + p.trip,
    p.category && "category:" + p.category,
    p.merchant && "merchant:" + p.merchant,
  ].filter(Boolean);
  // IDB index counts are cheap, and the rarest available key bounds decryption.
  const candidates = await Promise.all(
    refs.map(async (ref) => ({
      ref,
      count: await v.countByRef(ref, p.from, p.to),
    })),
  );
  const ref = candidates.sort((a, b) => a.count - b.count)[0]?.ref;
  const merchants = new Map(catalog.merchants.map((m) => [m.id, m.name]));
  const search = p.search.toLowerCase();
  const matches = (r: Entry) =>
    (!p.account || r.postings.some((x) => x.account === p.account)) &&
    (!p.category || r.allocations.some((x) => x.category === p.category)) &&
    (!p.person ||
      r.allocations.some((x) => x.person === p.person) ||
      r.postings.some((x) => x.account === "@receivable:" + p.person)) &&
    (!p.trip || r.allocations.some((x) => x.trip === p.trip)) &&
    (!p.merchant || r.merchant === p.merchant) &&
    (!search ||
      `${r.note} ${merchants.get(r.merchant ?? "") ?? ""} ${r.kind} ${r.date}`
        .toLowerCase()
        .includes(search));
  const summary = blankSummary();
  let count = 0;
  const first: Entry[] = [];
  if (!ref && !search) {
    if (after) {
      const page = await v.page(PAGE + 1, after, p.from, p.to);
      await checkRevision();
      return {
        first: page.slice(0, PAGE),
        revision,
        hasMore: page.length > PAGE,
      };
    }
    const months = await v.summaries();
    const lastDay = (m: string) => {
      const [y, n] = m.split("-").map(Number);
      return new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10);
    };
    const full = new Set(
      months
        .filter((x) => p.from <= x.month + "-01" && p.to >= lastDay(x.month))
        .map((x) => x.month),
    );
    for (const x of months)
      if (full.has(x.month)) mergeSummary(summary, x.data);
    const partial = [...new Set([monthOf(p.from), monthOf(p.to)])].filter(
      (m) => !full.has(m),
    );
    for (const m of partial) {
      const from = p.from > m + "-01" ? p.from : m + "-01",
        to = p.to < lastDay(m) ? p.to : lastDay(m);
      if (from > to) continue;
      let cursor: Entry | undefined;
      while (true) {
        await checkRevision();
        const rows = await v.page(500, cursor, from, to);
        for (const r of rows) apply(summary, r, catalog);
        if (rows.length < 500) break;
        cursor = rows.at(-1);
      }
    }
    count = summary.count;
    first.push(...(await v.page(PAGE, undefined, p.from, p.to)));
  } else {
    let cursor = after;
    outer: while (true) {
      await checkRevision();
      const batch = await v.page(PAGE, cursor, p.from, p.to, ref);
      for (const r of batch) {
        if (!matches(r)) continue;
        if (!after) {
          apply(summary, r, catalog);
          count++;
          if (first.length < PAGE) first.push(r);
        } else {
          first.push(r);
          if (first.length > PAGE) break outer;
        }
      }
      if (batch.length < PAGE) break;
      cursor = batch.at(-1);
    }
  }
  await checkRevision();
  return after
    ? { first: first.slice(0, PAGE), revision, hasMore: first.length > PAGE }
    : { summary, count, first, revision };
}
