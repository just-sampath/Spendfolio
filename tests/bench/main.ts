import { Vault } from "../../src/store";
import { FinanceApplication } from "../../src/application";
import { calculateReport, type ReportResult } from "../../src/report";
import {
  type Draft,
  uid,
  today,
  monthPlus,
  blankSummary,
  apply,
} from "../../src/domain";
const out = document.getElementById("report")!;
const pass = "benchmark-passphrase";
async function bench(n: number) {
  const name = "benchmark-" + uid(),
    v = new Vault(name),
    app = new FinanceApplication(v);
  const t = performance.now(),
    metrics: Record<string, number | string | boolean> = {};
  await v.create(pass);
  for (const [id, type] of [
    ["bank", "bank"],
    ["cash", "cash"],
    ["card", "card"],
    ["loan", "loan"],
  ] as const)
    await v.addAccount(
      { id, name: "Synthetic " + id, type },
      0,
      false,
      "2017-01-01",
    );
  const months = n > 10000 ? 120 : 12;
  const dates = Array.from({ length: months }, (_, i) =>
    monthPlus("2017-01-01", i),
  );
  const catalog = await v.changeCatalog((c) => {
    c.merchants = Array.from({ length: 80 }, (_, i) => ({
      id: "merchant-" + i,
      name: "Synthetic merchant " + i,
    }));
    c.people = [
      { id: "friend-a", name: "Synthetic friend A" },
      { id: "friend-b", name: "Synthetic friend B" },
    ];
    c.trips = [{ id: "trip", name: "Synthetic trip" }];
    c.bills = dates.map((date, i) => ({
      id: "bill-" + i,
      account: "card",
      start: date,
      end: date.slice(0, 8) + "28",
      due: monthPlus(date, 1).slice(0, 8) + "15",
      amount: 250000,
      minimum: 10000,
      rounding: 0,
    }));
    c.plans = dates
      .filter((_, i) => i % 6 === 0)
      .map((date, i) => ({
        id: "plan-" + i,
        name: "Synthetic repayment " + i,
        account: "loan",
        type: "loan",
        principal: 30000,
        interest: 600,
        fees: 0,
        first: date,
        months: 6,
      }));
    c.budgets = dates.map((date) => ({
      id: "budget-" + date,
      month: date.slice(0, 7),
      amount: 5000000,
      category: c.categories[0].id,
    }));
    c.subscriptions = [
      {
        id: "sub",
        name: "Synthetic subscription",
        account: "card",
        category: c.categories[6].id,
        amount: 100000,
        next: dates.at(-1)!,
        interval: "monthly",
        status: "active",
      },
    ];
    c.rewards = dates.map((date, i) => ({
      id: "reward-" + i,
      account: "card",
      date,
      points: 100 + i,
      note: "Synthetic rewards",
    }));
  });
  const expected = blankSummary();
  const track = (entries: Awaited<ReturnType<Vault["saveBatch"]>>) =>
    entries.forEach((e) => apply(expected, e, catalog));
  const seed = performance.now();
  for (let i = 0; i < n; i += 500) {
    const drafts: Draft[] = Array.from(
      { length: Math.min(500, n - i) },
      (_, j) => {
        const k = i + j,
          date =
            dates[Math.floor((k * months) / n)].slice(0, 8) +
            String((k % 28) + 1).padStart(2, "0"),
          account = ["bank", "cash", "card"][k % 3],
          category = catalog.categories[k % catalog.categories.length].id,
          amount = 10000 + (k % 200000);
        return {
          kind: "expense",
          amount,
          account,
          date,
          category,
          merchant: "merchant-" + (k % 80),
          note:
            k % 19 === 0
              ? "Synthetic receipt match"
              : "Synthetic daily expense",
          ...(k % 29 === 0
            ? {
                splits: [
                  { category, amount: Math.floor(amount / 2) },
                  {
                    category,
                    person: "friend-a",
                    trip: "trip",
                    amount: amount - Math.floor(amount / 2),
                  },
                ],
              }
            : {}),
        };
      },
    );
    track(await v.saveBatch(drafts));
    if (i % 5000 === 0) out.textContent = "Seed " + i + "/" + n;
  }
  const receipts = n > 10000 ? 24 : 5;
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    track([
      await v.save({
        kind: "income",
        date,
        amount: 5000000,
        account: "bank",
        category: "",
        note: "Synthetic salary",
      }),
    ]);
    track([
      await v.save({
        kind: "transfer",
        date: monthPlus(date, 1).slice(0, 8) + "15",
        amount: 250000,
        account: "bank",
        target: "card",
        category: "",
        note: "Synthetic card payment",
        bill: "bill-" + i,
      }),
    ]);
    if (i % 6 === 0)
      track([
        await v.save({
          kind: "loan-payment",
          date,
          account: "bank",
          target: "loan",
          amount: 5100,
          principal: 5000,
          interest: 100,
          category: "",
          note: "Synthetic EMI",
          plan: "plan-" + Math.floor(i / 6),
          installment: 1,
        }),
      ]);
    if (i < receipts) {
      const e = await v.save({
        kind: "expense",
        date,
        amount: 5000,
        account: "bank",
        category: catalog.categories[0].id,
        note: "Synthetic with receipt",
      });
      track([e]);
      await v.attach(
        e.id,
        new File(
          [new Uint8Array(256 * 1024).fill(i)],
          "synthetic-receipt-" + i + ".pdf",
          { type: "application/pdf" },
        ),
      );
    }
  }
  metrics.seedMs = Math.round(performance.now() - seed);
  metrics.inputExpenses = n;
  metrics.ledgerCount = expected.count;
  metrics.catalogItems =
    catalog.bills.length +
    catalog.plans.length +
    catalog.budgets.length +
    catalog.rewards.length +
    catalog.subscriptions.length;
  metrics.receipts = receipts;
  metrics.receiptBytes = receipts * 256 * 1024;
  const estimate = await navigator.storage.estimate();
  metrics.originUsageBytes = estimate.usage ?? -1;
  metrics.originQuotaBytes = estimate.quota ?? -1;
  const run = async (name: string, op: () => Promise<unknown>) => {
    const times: number[] = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      await op();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    metrics[name + "_p50_ms"] = Math.round((times[4] + times[5]) / 2);
    metrics[name + "_p95_ms"] = Math.round(times[9]);
  };
  const eq = (a: unknown, b: unknown) =>
    JSON.stringify(a, (_k, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    ) ===
    JSON.stringify(b, (_k, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    );
  let start = performance.now();
  v.lock();
  await v.unlock(pass);
  await app.snapshot();
  metrics.coldUnlockSnapshotMs = Math.round(performance.now() - start);
  await run("warmSnapshot", () => app.snapshot());
  await run("indexedPage", () =>
    v.page(50, undefined, "2017-01-01", "2027-12-31", "account:card"),
  );
  await run("writeAndSnapshot", async () => {
    track([
      await app.save(
        {
          kind: "expense",
          date: today(),
          amount: 123,
          account: "bank",
          category: "",
          note: "Benchmark write",
        },
        undefined,
        uid(),
      ),
    ]);
    await app.snapshot();
  });
  metrics.ledgerCount = expected.count;
  const filters = {
    from: "2017-01-01",
    to: "2027-12-31",
    account: "",
    category: "",
    person: "",
    trip: "",
    merchant: "",
    search: "",
  };
  start = performance.now();
  const report = (await calculateReport(
    v,
    catalog,
    filters,
    v.header!.revision,
  )) as ReportResult;
  metrics.historyReportMs = Math.round(performance.now() - start);
  start = performance.now();
  const selected = (await calculateReport(
    v,
    catalog,
    { ...filters, account: "card", merchant: "merchant-1" },
    v.header!.revision,
  )) as ReportResult;
  metrics.selectiveReportMs = Math.round(performance.now() - start);
  metrics.selectiveReportCount = selected.count;
  start = performance.now();
  out.textContent = "Searching entire history";
  const matching = (await calculateReport(
    v,
    catalog,
    { ...filters, search: "receipt match" },
    v.header!.revision,
  )) as ReportResult;
  metrics.textSearchMs = Math.round(performance.now() - start);
  metrics.textSearchCount = matching.count;
  if (!eq(expected, report.summary) || !eq(expected, await v.totals()))
    throw Error("Journal totals mismatch");
  if (matching.count !== Math.ceil(n / 19))
    throw Error("Search count mismatch");
  metrics.queryIntegrityVerified = true;
  console.log("QUERY_METRICS " + JSON.stringify(metrics));
  if (new URLSearchParams(location.search).get("archive") === "0") {
    metrics.archiveVerified = false;
    metrics.totalMs = Math.round(performance.now() - t);
    out.textContent = JSON.stringify(metrics);
    v.channel?.close();
    await v.db.delete();
    return metrics;
  }
  out.textContent = "Exporting encrypted archive";
  start = performance.now();
  const backup = await v.exportFile();
  metrics.exportMs = Math.round(performance.now() - start);
  metrics.backupBytes = backup.size;
  console.log("ARCHIVE_EXPORT_METRICS " + JSON.stringify(metrics));
  out.textContent = "Restoring encrypted archive";
  start = performance.now();
  await v.restore(backup, pass);
  metrics.restoreMs = Math.round(performance.now() - start);
  if (
    !eq(expected, await v.totals()) ||
    (await v.db.records.where("kind").equals("entry").count()) !==
      expected.count
  )
    throw Error("Restore mismatch");
  metrics.integrityVerified = true;
  metrics.archiveVerified = true;
  metrics.totalMs = Math.round(performance.now() - t);
  out.textContent = JSON.stringify(metrics);
  v.channel?.close();
  await v.db.delete();
  return metrics;
}
const n = Number(new URLSearchParams(location.search).get("n") ?? 2000);
bench(n).catch((e) => {
  out.textContent = "ERROR " + e.message;
  console.error(e);
});
