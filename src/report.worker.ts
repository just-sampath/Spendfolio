import { Vault, type Header } from "./store";
import {
  apply,
  blankSummary,
  mergeSummary,
  monthOf,
  type Catalog,
  type Entry,
  type Summary,
} from "./domain";
self.onmessage = async (
  e: MessageEvent<{
    key: CryptoKey;
    header: Header;
    catalog: Catalog;
    from: string;
    to: string;
    account: string;
    category: string;
    person: string;
    trip: string;
    merchant: string;
    search: string;
  }>,
) => {
  const p = e.data,
    v = new Vault();
  v.key = p.key;
  v.header = p.header;
  try {
    let summary: Summary = blankSummary(),
      count = 0,
      first: Entry[] = [],
      cursor: Entry | undefined;
    const ref = p.account
      ? "account:" + p.account
      : p.person
        ? "person:" + p.person
        : p.trip
          ? "trip:" + p.trip
          : p.category
            ? "category:" + p.category
            : p.merchant
              ? "merchant:" + p.merchant
              : undefined;
    if (!ref && !p.search) {
      const months = await v.summaries(),
        lastDay = (m: string) => {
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
        let after: Entry | undefined;
        while (true) {
          const rows = await v.page(500, after, from, to);
          for (const r of rows) apply(summary, r, p.catalog);
          if (rows.length < 500) break;
          after = rows.at(-1);
        }
      }
      count = summary.count;
      first = await v.page(250, undefined, p.from, p.to);
    } else
      while (true) {
        const batch = await v.page(250, cursor, p.from, p.to, ref);
        for (const r of batch) {
          if (p.account && !r.postings.some((x) => x.account === p.account))
            continue;
          if (
            p.category &&
            !r.allocations.some((a) => a.category === p.category)
          )
            continue;
          if (
            p.person &&
            !r.allocations.some((a) => a.person === p.person) &&
            !r.postings.some((a) => a.account === "@receivable:" + p.person)
          )
            continue;
          if (p.trip && !r.allocations.some((a) => a.trip === p.trip)) continue;
          if (p.merchant && r.merchant !== p.merchant) continue;
          if (
            p.search &&
            !`${r.note} ${p.catalog.merchants.find((m) => m.id === r.merchant)?.name ?? ""} ${r.kind} ${r.date}`
              .toLowerCase()
              .includes(p.search.toLowerCase())
          )
            continue;
          apply(summary, r, p.catalog);
          count++;
          if (first.length < 250) first.push(r);
        }
        if (batch.length < 250) break;
        cursor = batch[batch.length - 1];
      }
    const h = await v.db.meta.get("vault");
    if (h?.revision !== p.header.revision || h.vaultId !== p.header.vaultId)
      throw Error("Data changed during report. Run it again.");
    self.postMessage({ summary, count, first });
  } catch (e) {
    self.postMessage({ error: (e as Error).message });
  } finally {
    v.db.close();
    v.channel?.close();
  }
};
