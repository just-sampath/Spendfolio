import { describe, it, expect } from "vitest";
import {
  emptyCatalog,
  makeEntry,
  apply,
  blankSummary,
  netWorth,
  paise,
  schedule,
  sum,
  monthPlus,
  type Draft,
  type Catalog,
} from "../src/domain";
const catalog = () => {
  const c = emptyCatalog();
  c.accounts = [
    { id: "bank", name: "Bank", type: "bank" },
    { id: "cc", name: "Card", type: "card" },
    { id: "loan", name: "EMI", type: "loan" },
    { id: "cash", name: "Cash", type: "cash" },
    { id: "invest", name: "Invest", type: "investment" },
  ];
  c.people = [
    { id: "f1", name: "Friend one" },
    { id: "f2", name: "Friend two" },
  ];
  c.trips = [{ id: "trip", name: "Trip" }];
  c.categories = [
    { id: "food", name: "Food" },
    { id: "travel", name: "Travel" },
  ];
  return c;
};
const d = (
  kind: Draft["kind"],
  amount: number,
  account: string,
  extra: Partial<Draft> = {},
): Draft => ({
  kind,
  amount,
  account,
  date: "2026-12-28",
  category: "food",
  note: "Example",
  ...extra,
});
describe("financial invariants", () => {
  it("purchase + payment counts expense only once", () => {
    const c = catalog(),
      s = blankSummary();
    apply(s, makeEntry(d("expense", 100000, "cc"), c), c);
    apply(s, makeEntry(d("transfer", 100000, "bank", { target: "cc" }), c), c);
    expect(s.expense).toBe(100000);
    expect(s.balance.cc).toBe(0);
    expect(s.cashOut).toBe(100000);
    expect(netWorth(s, c)).toBe(-100000);
  });
  it("two friends and mixed payment methods", () => {
    const c = catalog(),
      s = blankSummary(),
      e = makeEntry(
        d("expense", 300000, "cc", {
          funding: [
            { account: "cash", amount: 50000 },
            { account: "cc", amount: 250000 },
          ],
          splits: [
            { category: "food", amount: 100000, trip: "trip" },
            { category: "travel", person: "f1", amount: 90000, trip: "trip" },
            { category: "travel", person: "f2", amount: 110000, trip: "trip" },
          ],
        }),
        c,
      );
    apply(s, e, c);
    expect(s.expense).toBe(100000);
    expect(s.trips.trip).toBe(300000);
    expect(s.balance["@receivable:f1"]).toBe(90000);
    expect(s.balance["@receivable:f2"]).toBe(110000);
    apply(
      s,
      makeEntry(d("reimbursement", 40000, "bank", { person: "f1" }), c),
      c,
    );
    expect(s.income).toBe(0);
    expect(s.balance["@receivable:f1"]).toBe(50000);
    expect(s.balance.cc).toBe(-250000);
    expect(s.balance.cash).toBe(-50000);
  });
  it("EMI conversion and principal repayment do not create a second expense", () => {
    const c = catalog(),
      s = blankSummary();
    for (const x of [
      d("expense", 300000, "cc"),
      d("emi-conversion", 300000, "loan", { target: "cc" }),
      d("loan-payment", 110000, "bank", {
        target: "loan",
        principal: 100000,
        interest: 9000,
        fees: 1000,
      }),
    ])
      apply(s, makeEntry(x, c), c);
    expect(s.expense).toBe(310000);
    expect(s.balance.loan).toBe(-200000);
    expect(s.balance.cc).toBe(0);
  });
  it("refund and cashback are distinct", () => {
    const c = catalog(),
      s = blankSummary();
    for (const x of [
      d("expense", 10000, "cc"),
      d("refund", 3000, "cc"),
      d("cashback", 1000, "cc"),
    ])
      apply(s, makeEntry(x, c), c);
    expect(s.expense).toBe(7000);
    expect(s.refund).toBe(3000);
    expect(s.cashback).toBe(1000);
    expect(s.income).toBe(0);
    expect(s.balance.cc).toBe(-6000);
  });
  it("cash withdrawal and investment are transfers, not spending", () => {
    const c = catalog(),
      s = blankSummary();
    for (const x of [
      d("transfer", 10000, "bank", { target: "cash" }),
      d("transfer", 20000, "bank", { target: "invest" }),
    ])
      apply(s, makeEntry(x, c), c);
    expect(s.expense).toBe(0);
    expect(netWorth(s, c)).toBe(0);
  });
  it("rejects amounts and malformed dates", () => {
    for (const x of ["NaN", "-1", "1.012", "1e3", "1,000"])
      expect(() => paise(x)).toThrow();
    expect(paise("1000.01")).toBe(100001);
    expect(() =>
      makeEntry(d("expense", 1, "cc", { date: "2026-02-30" }), catalog()),
    ).toThrow();
    expect(() =>
      makeEntry(
        d("expense", 100, "cc", { splits: [{ category: "food", amount: 99 }] }),
        catalog(),
      ),
    ).toThrow();
    expect(() =>
      makeEntry(d("transfer", 100, "cc", { target: "cc" }), catalog()),
    ).toThrow();
  });
  it("repayment plan conserves every paisa and handles month end", () => {
    const p = {
        id: "x",
        name: "Plan",
        account: "loan",
        principal: 300001,
        interest: 10001,
        fees: 101,
        first: "2026-01-31",
        months: 3,
        type: "emi" as const,
      },
      rows = schedule(p);
    expect(sum(rows.map((x) => x.principal))).toBe(p.principal);
    expect(sum(rows.map((x) => x.interest))).toBe(p.interest);
    expect(sum(rows.map((x) => x.fees))).toBe(p.fees);
    expect(rows.map((x) => x.date)).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
    ]);
    expect(rows[2].remaining).toBe(0);
    expect(monthPlus("2024-01-31", 1)).toBe("2024-02-29");
  });
  it("randomized entries reverse exactly", () => {
    const c = catalog(),
      s = blankSummary();
    let state = 12345;
    const rand = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state;
    };
    const entries = Array.from({ length: 5000 }, () => {
      const n = (rand() % 100000) + 1;
      return makeEntry(
        d(rand() % 2 ? "expense" : "income", n, rand() % 2 ? "bank" : "cc"),
        c,
      );
    });
    for (const e of entries) {
      expect(sum(e.postings.map((p) => p.amount))).toBe(0);
      apply(s, e, c);
    }
    for (const e of entries.reverse()) apply(s, e, c, -1);
    expect(s.count).toBe(0);
    expect(s.income).toBe(0);
    expect(s.expense).toBe(0);
    expect(Object.values(s.balance).every((n) => n === 0)).toBe(true);
  });
});
it("internal cash transfer does not inflate external cash flow", () => {
  const c = catalog(),
    s = blankSummary();
  apply(s, makeEntry(d("transfer", 50000, "bank", { target: "cash" }), c), c);
  expect(s.cashIn).toBe(0);
  expect(s.cashOut).toBe(0);
});
