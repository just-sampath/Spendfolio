import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { Vault } from "../src/store";
import { uid, blankSummary, type Draft } from "../src/domain";
const pass = "test-only-passphrase";
const d = (amount: number, extra: Partial<Draft> = {}): Draft => ({
  kind: "expense",
  date: "2026-12-28",
  amount,
  account: "card",
  category: "",
  note: "Private synthetic note",
  ...extra,
});
async function setup() {
  const v = new Vault("test-" + uid());
  await v.create(pass);
  await v.addAccount(
    { id: "card", name: "Synthetic card", type: "card" },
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
describe("encrypted vault", () => {
  it("encrypts persistently and restores exact balance; wrong password fails", async () => {
    const v = await setup();
    try {
      await v.save(d(12345));
      const raw = JSON.stringify(await v.db.records.toArray());
      expect(raw).not.toContain("Private synthetic note");
      expect(raw).not.toContain("Synthetic card");
      v.lock();
      await expect(v.unlock("incorrect")).rejects.toThrow();
      await v.unlock(pass);
      expect((await v.page())[0].draft?.amount).toBe(12345);
      expect((await v.totals()).expense).toBe(12345);
      const backup = await v.export(),
        w = new Vault("test-" + uid());
      try {
        await w.restore(backup, pass);
        expect((await w.page())[0].draft?.amount).toBe(12345);
        expect((await w.totals()).balance.card).toBe(-12345);
        const corrupted = JSON.parse(backup);
        corrupted.records.pop();
        await expect(
          w.restore(JSON.stringify(corrupted), pass),
        ).rejects.toThrow();
        expect((await w.totals()).expense).toBe(12345);
      } finally {
        await close(w);
      }
    } finally {
      await close(v);
    }
  });
  it("batch atomic and revision-safe edit/delete", async () => {
    const v = await setup();
    try {
      await expect(v.saveBatch([d(100), d(0)])).rejects.toThrow();
      expect((await v.page()).length).toBe(0);
      const [e] = await v.saveBatch([d(100), d(200)]);
      expect((await v.totals()).expense).toBe(300);
      const updated = await v.save(d(150, { date: "2027-01-01" }), {
        id: e.id,
        revision: e.revision,
      });
      expect((await v.totals()).expense).toBe(350);
      await expect(
        v.save(d(500), { id: e.id, revision: e.revision }),
      ).rejects.toThrow();
      await v.deleteEntry(updated.id, updated.revision);
      expect((await v.totals()).expense).toBe(200);
      expect(await v.read("h:" + e.id + ":1")).toBeTruthy();
    } finally {
      await close(v);
    }
  });
  it("partial refund validation, allocation cap, linked purchase protection", async () => {
    const v = await setup();
    try {
      const e = await v.save(d(1000));
      await v.save(d(400, { kind: "refund", linked: e.id }));
      await expect(
        v.save(d(601, { kind: "refund", linked: e.id })),
      ).rejects.toThrow();
      await v.save(d(600, { kind: "refund", linked: e.id }));
      expect((await v.totals()).expense).toBe(0);
      await expect(v.deleteEntry(e.id, e.revision)).rejects.toThrow();
      await expect(
        v.save(d(500), { id: e.id, revision: e.revision }),
      ).rejects.toThrow();
    } finally {
      await close(v);
    }
  });
  it("keyset pagination no duplicates and month boundaries", async () => {
    const v = await setup();
    try {
      await v.saveBatch(
        Array.from({ length: 120 }, (_, i) =>
          d(i + 1, { date: i % 2 ? "2026-12-28" : "2026-12-01" }),
        ),
      );
      const first = await v.page(50),
        second = await v.page(50, first.at(-1)),
        third = await v.page(50, second.at(-1));
      expect(
        new Set([...first, ...second, ...third].map((x) => x.id)).size,
      ).toBe(120);
      expect(await v.balanceAt("card", "2026-12-01")).toBe(-3600);
      expect((await v.totals()).expense).toBe(7260);
    } finally {
      await close(v);
    }
  });
});
it("rounding is explicit, not spending or a bill payment; indexes survive edits/restores", async () => {
  const v = await setup();
  try {
    await v.addAccount(
      { id: "bank", name: "Bank", type: "bank" },
      1000000,
      false,
      "2026-01-01",
    );
    const e = await v.save(d(9987));
    await v.changeCatalog((c) => {
      c.bills.push({
        id: "bill",
        account: "card",
        start: "2026-12-01",
        end: "2026-12-28",
        due: "2027-01-10",
        amount: 10000,
        minimum: 0,
        rounding: 13,
      });
    });
    await v.recordRounding("bill");
    expect((await v.totals()).balance.card).toBe(-10000);
    expect((await v.totals()).expense).toBe(9987);
    expect((await v.totals()).billPaid.bill).toBeUndefined();
    await expect(v.recordRounding("bill")).rejects.toThrow();
    await v.save(
      d(10000, {
        kind: "transfer",
        account: "bank",
        target: "card",
        bill: "bill",
      }),
    );
    expect((await v.totals()).balance.card).toBe(0);
    expect((await v.totals()).billPaid.bill).toBe(10000);
    expect(
      (await v.page(50, undefined, "2026-12-01", "2026-12-31", "account:card"))
        .length,
    ).toBe(3);
    const backup = await v.export();
    await v.restore(backup, pass);
    expect(
      (await v.page(50, undefined, "2026-12-01", "2026-12-31", "account:card"))
        .length,
    ).toBe(3);
    expect((await v.totals()).expense).toBe(9987);
  } finally {
    await close(v);
  }
});
it("investment valuations are atomic and never counted as income", async () => {
  const v = await setup();
  try {
    await v.addAccount(
      { id: "inv", name: "Investment", type: "investment" },
      100000,
      false,
      "2026-01-01",
    );
    await v.recordValuation({
      id: "value",
      account: "inv",
      date: "2026-12-28",
      amount: 120000,
    });
    expect((await v.totals()).balance.inv).toBe(120000);
    expect((await v.totals()).income).toBe(0);
    expect((await v.totals()).expense).toBe(0);
    await expect(
      v.recordValuation({
        id: "bad",
        account: "inv",
        date: "2026-12-01",
        amount: 100000,
      }),
    ).rejects.toThrow();
  } finally {
    await close(v);
  }
});
