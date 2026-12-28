import { Vault } from "../../src/store";
import {
  type Draft,
  uid,
  today,
  monthPlus,
  blankSummary,
  mergeSummary,
} from "../../src/domain";
const out = document.getElementById("report")!;
// Separate synthetic database. This page is not included in the production bundle.
async function bench(n: number) {
  const name = "benchmark-" + uid(),
    v = new Vault(name),
    t = performance.now(),
    metrics: Record<string, number> = {};
  await v.create("benchmark-passphrase");
  await v.addAccount(
    { id: "synthetic", name: "Synthetic", type: "bank" },
    0,
    false,
    today(),
  );
  const seed = performance.now();
  for (let i = 0; i < n; i += 500) {
    const rows: Draft[] = Array.from(
      { length: Math.min(500, n - i) },
      (_, j) => ({
        kind: "expense",
        amount: 100 + ((i + j) % 5000),
        account: "synthetic",
        date:
          monthPlus("2007-01-01", Math.floor(((i + j) * 240) / n)).slice(0, 8) +
          String(((i + j) % 28) + 1).padStart(2, "0"),
        category: "",
        note: "Synthetic expense",
      }),
    );
    await v.saveBatch(rows);
    if (i % 5000 === 0) out.textContent = `Seed ${i}/${n}`;
  }
  metrics.seedMs = performance.now() - seed;
  const run = async (name: string, op: () => Promise<unknown>) => {
    const times = [];
    for (let i = 0; i < 10; i++) {
      let start = performance.now();
      await op();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    metrics[name] = Math.round(times[9]);
  };
  await run("firstPage50_p95_ms", () => v.page(50));
  await run("allMonthlySummaries_p95_ms", () => v.totals());
  await run("indexedPage50_p95_ms", () =>
    v.page(50, undefined, "2007-01-01", "2026-12-31", "account:synthetic"),
  );
  await run("allHistoryRollupAndPage_p95_ms", () =>
    Promise.all([v.totals(), v.page(250)]),
  );
  await run("singleSave_p95_ms", () =>
    v.save({
      kind: "expense",
      amount: 123,
      account: "synthetic",
      date: today(),
      category: "",
      note: "Benchmark",
    }),
  );
  let start = performance.now(),
    count = 0,
    cursor;
  if (n <= 100000)
    while (true) {
      const rows = await v.page(500, cursor);
      count += rows.length;
      if (rows.length < 500) break;
      cursor = rows.at(-1);
    }
  metrics.fullScanMs = n <= 100000 ? performance.now() - start : -1;
  metrics.totalMs = performance.now() - t;
  metrics.rows = count;
  const totals = await v.totals();
  metrics.ledgerCount = totals.count;
  out.textContent = JSON.stringify(metrics);
  v.channel?.close();
  await v.db.delete();
  return metrics;
}
const p = new URLSearchParams(location.search),
  n = Number(p.get("n") ?? 10000);
bench(n).catch((e) => {
  out.textContent = "ERROR " + e.message;
});
