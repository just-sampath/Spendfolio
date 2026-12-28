import "fake-indexeddb/auto";
import Dexie from "dexie";
import { it, expect, vi } from "vitest";
import { Vault, encodeBox, type Box } from "../src/store";
import { FinanceApplication } from "../src/application";
import {
  calculateReport,
  type ReportResult,
  type ReportPage,
} from "../src/report";
import { uid, type Draft, type Catalog } from "../src/domain";
const pass = "synthetic-optimization-passphrase";
const d = (amount = 100, extra: Partial<Draft> = {}): Draft => ({
  kind: "expense",
  account: "bank",
  date: "2026-10-15",
  amount,
  category: "",
  note: "Synthetic purchase",
  ...extra,
});
async function setup() {
  const v = new Vault("optimized-" + uid());
  await v.create(pass);
  await v.addAccount(
    { id: "bank", name: "Synthetic Bank", type: "bank" },
    0,
    false,
    "2026-01-01",
  );
  await v.addAccount(
    { id: "card", name: "Synthetic Card", type: "card" },
    0,
    false,
    "2026-01-01",
  );
  return v;
}
async function close(v: Vault) {
  v.lock();
  v.channel?.close();
  await v.db.delete();
}
function b64(v: string | Uint8Array) {
  return typeof v === "string" ? v : Buffer.from(v).toString("base64");
}
async function legacyExport(v: Vault, records: Box[]) {
  const rows = records.map(({ links, ...r }) => ({
    ...r,
    iv: b64(r.iv),
    cipher: b64(r.cipher),
  }));
  const sorted = rows.slice().sort((a, b) => a.id.localeCompare(b.id));
  const hash = async (s: string) =>
    b64(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
      ),
    );
  const digest = await hash(
    (
      await Promise.all(
        sorted.map((r) =>
          hash(
            JSON.stringify([
              r.id,
              r.kind,
              r.date,
              r.refs ?? [],
              r.iv,
              r.cipher,
            ]),
          ),
        ),
      )
    ).join(""),
  );
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const header = v.header!;
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce,
      additionalData: new TextEncoder().encode(
        "Spendfolio backup 1:" + header.vaultId,
      ),
    },
    v.key!,
    new TextEncoder().encode(
      JSON.stringify([header.revision, rows.length, digest]),
    ),
  );
  return {
    format: "spendfolio-encrypted",
    version: 1,
    header,
    records: rows,
    integrity: { iv: b64(nonce), cipher: b64(new Uint8Array(encrypted)) },
  };
}
async function firstStreamArchive(v: Vault) {
  const legacy = JSON.parse(await v.export());
  const header = v.header!,
    rows = legacy.records.sort((a: Box, b: Box) =>
      a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
  const hash = async (s: string) =>
    b64(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
      ),
    );
  const lines = rows.map((r: Box) => JSON.stringify(r)),
    hashes = await Promise.all(lines.map(hash)),
    groups: string[] = [];
  for (let i = 0; i < hashes.length; i += 128)
    groups.push(await hash(hashes.slice(i, i + 128).join("")));
  const index = await hash(groups.join("")),
    nonce = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce,
      additionalData: new TextEncoder().encode(
        "Spendfolio backup 3:" + header.vaultId,
      ),
    },
    v.key!,
    new TextEncoder().encode(
      JSON.stringify([header.revision, lines.length, index]),
    ),
  );
  return new Blob([
    JSON.stringify({
      format: "spendfolio-encrypted-stream",
      version: 3,
      header,
    }) + "\n",
    lines.join("\n") + "\n",
    JSON.stringify({
      integrity: { iv: b64(nonce), cipher: b64(new Uint8Array(encrypted)) },
    }) + "\n",
  ]);
}
it("upgrades a v1 IndexedDB and legacy backup, keeping indexed references and embedded receipts", async () => {
  const v = await setup();
  const name = "legacy-" + uid();
  const w = new Vault(name);
  try {
    const e = await v.save(d(1234));
    const c = await v.refresh(),
      key = v.key!,
      vault = v.header!.vaultId;
    const legacyCatalog = await encodeBox(
      key,
      vault,
      "catalog",
      "catalog",
      "",
      c,
    );
    const legacyReceipt = await encodeBox(
      key,
      vault,
      "a:old",
      "attachment",
      "",
      {
        id: "old",
        entryId: e.id,
        name: "legacy.pdf",
        mime: "application/pdf",
        data: Buffer.from("legacy PDF").toString("base64"),
        size: 10,
      },
      [e.id],
    );
    const rows = (await v.db.records.toArray()).filter(
      (b) => b.kind !== "catalog" && b.kind !== "catalog-item",
    );
    rows.push(legacyCatalog, legacyReceipt);
    const backup = await legacyExport(v, rows);
    const old = new Dexie(name);
    old.version(1).stores({
      meta: "id",
      records: "id,kind,[kind+date+id],*refs",
      lookup: "[ref+date+id],id",
    });
    await old.open();
    await old.table("meta").put(backup.header);
    await old.table("records").bulkPut(backup.records);
    await old.table("lookup").bulkPut(await v.db.lookup.toArray());
    old.close();
    await w.unlock(pass);
    expect((await w.db.records.get("e:" + e.id))!.cipher).toBeInstanceOf(
      Uint8Array,
    );
    expect((await w.db.records.get("e:" + e.id))!.links).toEqual([]);
    expect(
      (
        await w.page(50, undefined, "2026-01-01", "2026-12-31", "account:bank")
      )[0].id,
    ).toBe(e.id);
    expect((await w.attachments(e.id))[0].name).toBe("legacy.pdf");
    expect(await (await w.attachmentFile("old")).blob.text()).toBe(
      "legacy PDF",
    );
    await w.changeCatalog((c) =>
      c.budgets.push({
        id: "budget",
        month: "2026-10",
        category: "",
        amount: 5000,
      }),
    );
    expect(
      await w.db.records.where("kind").equals("catalog-item").count(),
    ).toBe(1);
    await w.restore(JSON.stringify(backup), pass);
    expect((await w.totals()).expense).toBe(1234);
    expect(await (await w.attachmentFile("old")).blob.text()).toBe(
      "legacy PDF",
    );
  } finally {
    await close(v);
    await close(w);
  }
});
it("binary receipts, streaming archive, tamper and missing-payload checks; no partial restore", async () => {
  const v = await setup(),
    w = new Vault("restore-" + uid());
  try {
    const entry = await v.save(d(100), undefined, "create-once");
    const original = new Uint8Array(1024 * 1024).fill(23);
    const a = await v.attach(
      entry.id,
      new File([original], "receipt.pdf", { type: "application/pdf" }),
    );
    const payload = (await v.db.records.get("a-data:" + a.id))!;
    expect(payload.cipher).toBeInstanceOf(Uint8Array);
    expect((payload.cipher as Uint8Array).byteLength).toBe(
      original.length + 16,
    );
    expect((await v.db.records.get("a:" + a.id))!.cipher).toBeInstanceOf(
      Uint8Array,
    );
    expect((await v.attachments(entry.id))[0].size).toBe(original.length);
    await v.saveBatch([d(5), d(10)], "batch-once");
    const file = await v.exportFile();
    expect(await file.slice(0, 160).text()).toContain("grouped-lines-v1");
    await w.restore(await firstStreamArchive(v), pass);
    expect((await w.totals()).expense).toBe(115);
    await w.restore(file, pass);
    expect(await (await w.attachmentFile(a.id)).blob.arrayBuffer()).toEqual(
      original.buffer,
    );
    const total = await w.totals();
    expect(total.expense).toBe(115);
    expect((await w.saveBatch([d(5), d(10)], "batch-once")).length).toBe(2);
    expect(await w.totals()).toEqual(total);
    const text = await file.text(),
      lines = text.trimEnd().split("\n");
    const reordered = [...lines];
    [reordered[1], reordered[2]] = [reordered[2], reordered[1]];
    await expect(
      w.restore(new Blob([reordered.join("\n")]), pass),
    ).rejects.toThrow();
    await expect(
      w.restore(new Blob([lines.slice(0, -1).join("\n")]), pass),
    ).rejects.toThrow();
    await expect(w.restore(file, "wrong-passphrase")).rejects.toThrow();
    const wrongIndex = await encodeBox(
      v.key!,
      v.header!.vaultId,
      "e:" + entry.id,
      "entry",
      entry.date,
      entry,
      ["account:card"],
    );
    const inconsistent = await legacyExport(
      v,
      (await v.db.records.toArray()).map((box) =>
        box.id === wrongIndex.id ? wrongIndex : box,
      ),
    );
    await expect(w.restore(JSON.stringify(inconsistent), pass)).rejects.toThrow(
      /references/,
    );
    const malformed = await legacyExport(
      v,
      (await v.db.records.toArray()).filter((b) => b.id !== payload.id),
    );
    await expect(w.restore(JSON.stringify(malformed), pass)).rejects.toThrow(
      /receipt/i,
    );
    expect(await w.totals()).toEqual(total);
    await w.removeAttachment(a.id);
    expect(await w.db.records.get("a-data:" + a.id)).toBeUndefined();
  } finally {
    await close(v);
    await close(w);
  }
});
it("partitions catalog, preserves insertion order and does not re-encrypt unrelated items", async () => {
  const v = await setup();
  try {
    await v.changeCatalog((c) =>
      c.budgets.push(
        { id: "B", month: "2026-11", amount: 1200, category: "" },
        { id: "A", month: "2026-12", amount: 2000, category: "" },
      ),
    );
    const before = await v.db.records.get("c:budgets:A");
    await v.changeCatalog((c) => {
      c.budgets[0].amount = 1500;
    });
    expect(await v.db.records.get("c:budgets:A")).toEqual(before);
    v.lock();
    await v.unlock(pass);
    expect((await v.refresh()).budgets.map((b) => b.id)).toEqual(["B", "A"]);
    await v.changeCatalog((c) => {
      c.budgets.shift();
    });
    expect(await v.db.records.get("c:budgets:B")).toBeUndefined();
    const restored = await v.restore(await v.exportFile(), pass);
    expect(restored.budgets.map((b) => b.id)).toEqual(["A"]);
  } finally {
    await close(v);
  }
});
it("revision-bound cache never masks cross-tab changes; retries after edit and deletion are idempotent", async () => {
  const v = await setup(),
    w = new Vault(v.db.name),
    app = new FinanceApplication(v);
  try {
    await w.unlock(pass);
    await app.snapshot();
    await w.page();
    await w.summaries();
    const first = await v.save(d(100), undefined, "single-once");
    expect((await v.page())[0].id).toBe(first.id);
    expect((await w.page())[0].id).toBe(first.id);
    expect((await w.totals()).expense).toBe(100);
    const revised = await w.save(
      d(200),
      { id: first.id, revision: 1 },
      "edit-once",
    );
    expect((await v.page())[0].revision).toBe(2);
    expect((await app.snapshot()).summaryRows[0].data.expense).toBe(200);
    expect(await v.save(d(100), undefined, "single-once")).toEqual(first);
    expect(
      await v.save(d(200), { id: first.id, revision: 1 }, "edit-once"),
    ).toEqual(revised);
    await expect(v.save(d(999), undefined, "single-once")).rejects.toThrow(
      /different/,
    );
    await v.deleteEntry(first.id, 2);
    expect(
      await w.save(d(200), { id: first.id, revision: 1 }, "edit-once"),
    ).toEqual(revised);
    expect((await w.totals()).expense).toBe(0);
    const results = await Promise.allSettled([
      app.save(d(10), undefined, "one"),
      app.save(d(11), undefined, "two"),
    ]);
    expect(results.every((x) => x.status === "fulfilled")).toBe(true);
    expect((await v.totals()).expense).toBe(21);
    const concurrent = await Promise.allSettled([
      v.save(d(33), undefined, "race"),
      w.save(d(33), undefined, "race"),
    ]);
    expect(concurrent.some((x) => x.status === "fulfilled")).toBe(true);
    await w.save(d(33), undefined, "race");
    expect((await v.totals()).expense).toBe(54);
  } finally {
    w.lock();
    w.channel?.close();
    w.db.close();
    await close(v);
  }
});
it("quota abort leaves source, projections, index, header and operation retry intact", async () => {
  const v = await setup();
  try {
    await v.save(d(100));
    const original = await v.export();
    const before = await v.db.meta.get("vault");
    const spy = vi
      .spyOn(v.db.lookup, "bulkPut")
      .mockRejectedValueOnce(
        new DOMException("quota exceeded", "QuotaExceededError"),
      );
    await expect(v.saveBatch([d(200), d(300)], "quota-retry")).rejects.toThrow(
      /No changes were committed/,
    );
    spy.mockRestore();
    expect(await v.db.meta.get("vault")).toEqual(before);
    expect((await v.page()).length).toBe(1);
    expect((await v.totals()).expense).toBe(100);
    expect(await v.db.records.get("op:quota-retry")).toBeUndefined();
    const expectedIndex = await v.db.lookup.toArray();
    expect(expectedIndex.length).toBe(1);
    await v.saveBatch([d(200), d(300)], "quota-retry");
    expect((await v.totals()).expense).toBe(600);
    const source = await v.exportFile();
    await v.restore(original, pass);
    const restoreSpy = vi
      .spyOn(v.db.lookup, "bulkPut")
      .mockRejectedValueOnce(
        new DOMException("quota exceeded", "QuotaExceededError"),
      );
    await expect(v.restore(source, pass)).rejects.toThrow(
      /No changes were committed/,
    );
    restoreSpy.mockRestore();
    expect(await v.db.lookup.toArray()).toEqual(expectedIndex);
    expect((await v.totals()).expense).toBe(100);
  } finally {
    await close(v);
  }
});
it("exact keyset report pages, combined filters and stale-revision rejection", async () => {
  const v = await setup();
  try {
    const catalog = await v.refresh(),
      food = catalog.categories[0].id,
      other = catalog.categories[1].id;
    await v.saveBatch(
      Array.from({ length: 500 }, (_, i) =>
        d(100 + i, {
          category: i % 2 ? food : other,
          note: i % 2 ? "find me" : "ignore",
        }),
      ),
    );
    await v.saveBatch(
      Array.from({ length: 100 }, () =>
        d(200, { category: food, note: "find me" }),
      ),
    );
    const filters = {
      from: "2026-10-01",
      to: "2026-10-31",
      account: "bank",
      category: food,
      person: "",
      trip: "",
      merchant: "",
      search: "find me",
    };
    const rev = v.header!.revision,
      result = (await calculateReport(
        v,
        catalog,
        filters,
        rev,
      )) as ReportResult;
    expect(result.count).toBe(350);
    expect(result.first).toHaveLength(250);
    expect(result.summary.expense).toBe(107500);
    const second = (await calculateReport(
      v,
      catalog,
      filters,
      rev,
      result.first.at(-1)!,
    )) as ReportPage;
    expect(second.first).toHaveLength(100);
    expect(second.hasMore).toBe(false);
    expect(
      new Set([...result.first, ...second.first].map((e) => e.id)).size,
    ).toBe(350);
    await v.save(d());
    await expect(
      calculateReport(v, catalog, filters, rev, result.first.at(-1)!),
    ).rejects.toThrow(/Data changed/);
  } finally {
    await close(v);
  }
});
