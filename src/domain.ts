export type AccountType =
  "bank" | "cash" | "wallet" | "card" | "loan" | "investment" | "fd";
export type Kind =
  | "expense"
  | "income"
  | "transfer"
  | "refund"
  | "cashback"
  | "reimbursement"
  | "opening"
  | "adjustment"
  | "emi-conversion"
  | "loan-payment"
  | "valuation"
  | "rounding"
  | "lend";
export type Account = {
  id: string;
  name: string;
  type: AccountType;
  archived?: boolean;
  limit?: number;
  cycleDay?: number;
  dueDay?: number;
  note?: string;
  maturity?: string;
  rate?: string;
};
export type Named = { id: string; name: string };
export type Posting = { account: string; amount: number };
export type Allocation = {
  category: string;
  person?: string;
  trip?: string;
  amount: number;
};
export type Entry = {
  id: string;
  date: string;
  kind: Kind;
  note: string;
  merchant?: string;
  postings: Posting[];
  allocations: Allocation[];
  linked?: string;
  bill?: string;
  plan?: string;
  subscription?: string;
  insurance?: string;
  revision: number;
  /** Stable client operation identity for safe retries, including historical revisions. */
  operationId?: string;
  draft?: Draft;
  tags?: string[];
};
export type Plan = {
  id: string;
  name: string;
  account: string;
  purchase?: string;
  principal: number;
  first: string;
  months: number;
  interest: number;
  fees: number;
  person?: string;
  trip?: string;
  type: "emi" | "loan";
  notes?: string;
  custom?: {
    date: string;
    principal: number;
    interest: number;
    fees: number;
  }[];
};
export type Bill = {
  id: string;
  account: string;
  start: string;
  end: string;
  due: string;
  amount: number;
  minimum: number;
  rounding: number;
};
export type Subscription = {
  id: string;
  name: string;
  category: string;
  account: string;
  amount: number;
  next: string;
  interval: "monthly" | "yearly" | "weekly";
  status: "active" | "paused" | "cancelled";
};
export type Insurance = {
  id: string;
  name: string;
  premium: number;
  next: string;
  maturity: string;
  note: string;
  account: string;
};
export type Reward = {
  id: string;
  account: string;
  date: string;
  points: number;
  note: string;
};
export type Valuation = {
  id: string;
  account: string;
  date: string;
  amount: number;
};
export type Earmark = {
  id: string;
  name: string;
  account: string;
  amount: number;
};
export type Budget = {
  id: string;
  month: string;
  category: string;
  amount: number;
};
export type Template = { id: string; name: string; draft: Draft };
export type Catalog = {
  accounts: Account[];
  categories: Named[];
  merchants: Named[];
  people: Named[];
  trips: Named[];
  plans: Plan[];
  bills: Bill[];
  subscriptions: Subscription[];
  insurance: Insurance[];
  valuations: Valuation[];
  earmarks: Earmark[];
  budgets: Budget[];
  templates: Template[];
  tags: Named[];
  rewards: Reward[];
};
export const emptyCatalog = (): Catalog => ({
  accounts: [],
  categories: [
    "Food",
    "Shopping",
    "Travel",
    "Health",
    "Household",
    "Utilities",
    "AI subscriptions",
    "Entertainment",
    "Salary",
    "Interest",
    "Other",
  ].map((name) => ({ id: uid(), name })),
  merchants: [],
  people: [],
  trips: [],
  plans: [],
  bills: [],
  subscriptions: [],
  insurance: [],
  valuations: [],
  earmarks: [],
  budgets: [],
  templates: [],
  tags: [],
  rewards: [],
});
export const uid = () => crypto.randomUUID();
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const monthOf = (s: string) => s.slice(0, 7);
export function paise(s: string | number): number {
  const v = String(s).trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(v))
    throw Error("Enter an amount with at most two decimal places.");
  const [a, b = ""] = v.split(".");
  return checkInt(Number(a) * 100 + Number(b.padEnd(2, "0")));
}
export function checkInt(n: number) {
  if (!Number.isSafeInteger(n))
    throw Error("Amount exceeds the supported exact range");
  return n;
}
export const add = (a: number, b: number) => checkInt(a + b);
export const rupees = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n / 100);
export const inputMoney = (n: number) => (n / 100).toFixed(2);
export function validDate(d: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
    !Number.isFinite(Date.parse(d)) ||
    new Date(d + "T00:00:00Z").toISOString().slice(0, 10) !== d
  )
    throw Error("Invalid date");
  return d;
}
export function monthPlus(date: string, offset: number) {
  validDate(date);
  const [y, m, d] = date.split("-").map(Number);
  let time = new Date(Date.UTC(y, m - 1 + offset, 1));
  const day = Math.min(
    d,
    new Date(
      Date.UTC(time.getUTCFullYear(), time.getUTCMonth() + 1, 0),
    ).getUTCDate(),
  );
  time.setUTCDate(day);
  return time.toISOString().slice(0, 10);
}
export function sum(vals: number[]) {
  return vals.reduce(add, 0);
}
export type Draft = {
  kind: Kind;
  date: string;
  amount: number;
  account: string;
  target?: string;
  category: string;
  note: string;
  merchant?: string;
  person?: string;
  trip?: string;
  linked?: string;
  funding?: { account: string; amount: number }[];
  splits?: Allocation[];
  bill?: string;
  plan?: string;
  subscription?: string;
  insurance?: string;
  principal?: number;
  interest?: number;
  fees?: number;
  tags?: string[];
  installment?: number;
};
const virtual = (n: string) => "@" + n;
export function makeEntry(
  d: Draft,
  c: Catalog,
  id: string = uid(),
  revision = 1,
): Entry {
  validDate(d.date);
  const n = checkInt(d.amount);
  if (n <= 0) throw Error("Amount must be positive");
  const acc = (a: string | undefined) => {
    if (!a || !c.accounts.some((x) => x.id === a && !x.archived))
      throw Error("Choose an active account");
    return a;
  };
  const from = acc(d.account);
  const p: Posting[] = [];
  const post = (account: string, amount: number) => {
    if (amount) p.push({ account, amount: checkInt(amount) });
  };
  let allocations: Allocation[] = [];
  const funding = d.funding?.length
    ? d.funding
    : [{ account: from, amount: n }];
  if (
    funding.some((x) => x.amount <= 0) ||
    sum(funding.map((x) => x.amount)) !== n
  )
    throw Error("Payment methods must add up to the purchase");
  if (d.kind === "expense") {
    allocations = d.splits?.length
      ? d.splits
      : [{ category: d.category, person: d.person, trip: d.trip, amount: n }];
    if (
      allocations.some((x) => x.amount <= 0) ||
      sum(allocations.map((a) => a.amount)) !== n
    )
      throw Error("Shares must add up to the purchase");
    for (const f of funding) post(acc(f.account), -f.amount);
    for (const a of allocations)
      post(
        a.person ? virtual("receivable:" + a.person) : virtual("expense"),
        a.amount,
      );
  } else if (d.kind === "income" || d.kind === "cashback") {
    post(from, n);
    post(virtual(d.kind), -n);
    allocations = [{ category: d.category, amount: n, trip: d.trip }];
  } else if (d.kind === "refund") {
    post(from, n);
    allocations = d.splits?.length
      ? d.splits
      : [{ category: d.category, person: d.person, trip: d.trip, amount: n }];
    if (
      sum(allocations.map((x) => x.amount)) !== n ||
      allocations.some((x) => x.amount <= 0)
    )
      throw Error("Refund shares must equal the refund");
    for (const a of allocations)
      post(
        a.person ? virtual("receivable:" + a.person) : virtual("expense"),
        -a.amount,
      );
  } else if (d.kind === "lend") {
    if (!d.person || !c.people.some((x) => x.id === d.person))
      throw Error("Choose a person");
    post(from, -n);
    post(virtual("receivable:" + d.person), n);
    allocations = [
      { category: d.category, person: d.person, amount: n, trip: d.trip },
    ];
  } else if (d.kind === "reimbursement") {
    if (!d.person || !c.people.some((x) => x.id === d.person))
      throw Error("Choose a person");
    post(from, n);
    post(virtual("receivable:" + d.person), -n);
    allocations = [
      { category: d.category, person: d.person, amount: n, trip: d.trip },
    ];
  } else if (d.kind === "transfer" || d.kind === "emi-conversion") {
    const target = acc(d.target);
    if (from === target) throw Error("Choose two different accounts");
    post(from, -n);
    post(target, n);
  } else if (
    d.kind === "opening" ||
    d.kind === "adjustment" ||
    d.kind === "valuation" ||
    d.kind === "rounding"
  ) {
    const sign = d.target === "decrease" ? -1 : 1;
    post(from, n * sign);
    post(virtual("equity"), -n * sign);
  } else if (d.kind === "loan-payment") {
    const target = acc(d.target);
    if (
      from === target ||
      !c.accounts.some(
        (a) => a.id === target && ["card", "loan"].includes(a.type),
      )
    )
      throw Error("Choose a liability account");
    const principal = checkInt(d.principal ?? 0),
      interest = checkInt(d.interest ?? 0),
      fees = checkInt(d.fees ?? 0);
    if (
      principal < 0 ||
      interest < 0 ||
      fees < 0 ||
      sum([principal, interest, fees]) !== n
    )
      throw Error("Principal, interest and fees must equal payment");
    post(from, -n);
    post(target, principal);
    const charges = add(interest, fees);
    allocations = d.splits?.length
      ? d.splits
      : [
          {
            category: d.category,
            amount: charges,
            trip: d.trip,
            person: d.person,
          },
        ];
    if (
      sum(allocations.map((a) => a.amount)) !== charges ||
      allocations.some((a) => a.amount < 0)
    )
      throw Error("Charge shares must equal interest and fees");
    for (const a of allocations)
      post(
        a.person ? virtual("receivable:" + a.person) : virtual("expense"),
        a.amount,
      );
  } else throw Error("Unknown transaction type");
  for (const a of allocations) {
    if (a.category && !c.categories.some((x) => x.id === a.category))
      throw Error("Invalid category");
    if (a.person && !c.people.some((x) => x.id === a.person))
      throw Error("Invalid person");
    if (a.trip && !c.trips.some((x) => x.id === a.trip))
      throw Error("Invalid trip");
  }
  if (d.bill) {
    const b = c.bills.find((b) => b.id === d.bill);
    if (
      !b ||
      (!["transfer", "loan-payment"].includes(d.kind) &&
        d.kind !== "rounding") ||
      (d.kind === "rounding"
        ? d.account !== b.account
        : d.target !== b.account) ||
      (d.kind !== "rounding" && d.date < b.end)
    )
      throw Error("Entry must refer to the card on the selected bill");
  }
  if (d.plan) {
    const p = c.plans.find((p) => p.id === d.plan);
    if (
      !p ||
      !["loan-payment", "reimbursement"].includes(d.kind) ||
      (d.kind === "loan-payment" && d.target !== p.account)
    )
      throw Error("Invalid repayment plan link");
    if (
      d.installment !== undefined &&
      (!Number.isInteger(d.installment) ||
        d.installment < 1 ||
        d.installment > p.months)
    )
      throw Error("Invalid instalment number");
  }
  if (d.subscription && !c.subscriptions.some((s) => s.id === d.subscription))
    throw Error("Unknown subscription");
  if (d.insurance && !c.insurance.some((s) => s.id === d.insurance))
    throw Error("Unknown policy");
  const e = {
    id,
    date: d.date,
    kind: d.kind,
    note: d.note.trim(),
    merchant: d.merchant,
    postings: p,
    allocations,
    linked: d.linked,
    bill: d.bill,
    plan: d.plan,
    subscription: d.subscription,
    insurance: d.insurance,
    revision,
    draft: structuredClone(d),
    tags: d.tags,
  };
  validateEntry(e, c);
  return e;
}
export function validateEntry(e: Entry, c: Catalog) {
  validDate(e.date);
  if (
    !e.id ||
    !Array.isArray(e.postings) ||
    e.postings.length < 2 ||
    sum(e.postings.map((p) => checkInt(p.amount))) !== 0
  )
    throw Error("Unbalanced ledger entry");
  for (const p of e.postings) {
    if (p.amount === 0 || typeof p.account !== "string")
      throw Error("Invalid posting");
    if (
      p.account.startsWith("@") &&
      !p.account.startsWith("@receivable:") &&
      !["@expense", "@income", "@cashback", "@equity"].includes(p.account)
    )
      throw Error("Unknown ledger account");
    if (
      !p.account.startsWith("@") &&
      !c.accounts.some((a) => a.id === p.account)
    )
      throw Error("Missing account");
  }
  if (
    ![
      "expense",
      "income",
      "transfer",
      "refund",
      "cashback",
      "reimbursement",
      "opening",
      "adjustment",
      "emi-conversion",
      "loan-payment",
      "valuation",
      "rounding",
      "lend",
    ].includes(e.kind) ||
    !Number.isSafeInteger(e.revision) ||
    e.revision < 1 ||
    !Array.isArray(e.allocations) ||
    e.allocations.some(
      (a) =>
        !Number.isSafeInteger(a.amount) ||
        a.amount < 0 ||
        (a.category && !c.categories.some((x) => x.id === a.category)) ||
        (a.person && !c.people.some((x) => x.id === a.person)) ||
        (a.trip && !c.trips.some((x) => x.id === a.trip)),
    )
  )
    throw Error("Invalid allocation or entry");
  for (const p of e.postings)
    if (
      p.account.startsWith("@receivable:") &&
      !c.people.some((x) => p.account === "@receivable:" + x.id)
    )
      throw Error("Missing receivable owner");
}
export type Summary = {
  balance: Record<string, number>;
  income: number;
  expense: number;
  cashback: number;
  refund: number;
  cashIn: number;
  cashOut: number;
  categories: Record<string, number>;
  merchants: Record<string, number>;
  trips: Record<string, number>;
  people: Record<string, number>;
  billPaid: Record<string, number>;
  count: number;
};
export const blankSummary = (): Summary => ({
  balance: {},
  income: 0,
  expense: 0,
  cashback: 0,
  refund: 0,
  cashIn: 0,
  cashOut: 0,
  categories: {},
  merchants: {},
  trips: {},
  people: {},
  billPaid: {},
  count: 0,
});
function update(map: Record<string, number>, key: string, v: number) {
  if (key) map[key] = add(map[key] ?? 0, v);
}
export function apply(s: Summary, e: Entry, c: Catalog, sign = 1): Summary {
  let actualExpense = 0,
    liquidChange = 0;
  for (const p of e.postings) {
    update(s.balance, p.account, p.amount * sign);
    if (p.account === "@expense") actualExpense = add(actualExpense, p.amount);
    if (p.account === "@income") s.income = add(s.income, -p.amount * sign);
    if (p.account === "@cashback")
      s.cashback = add(s.cashback, -p.amount * sign);
    const a = c.accounts.find((a) => a.id === p.account);
    if (
      a &&
      ["bank", "cash", "wallet"].includes(a.type) &&
      !["opening", "adjustment", "valuation"].includes(e.kind)
    ) {
      liquidChange = add(liquidChange, p.amount);
    }
  }
  if (liquidChange > 0) s.cashIn = add(s.cashIn, liquidChange * sign);
  else s.cashOut = add(s.cashOut, -liquidChange * sign);
  s.expense = add(s.expense, actualExpense * sign);
  if (e.kind === "refund") s.refund = add(s.refund, -actualExpense * sign);
  if (
    e.kind === "expense" ||
    e.kind === "refund" ||
    e.kind === "loan-payment"
  ) {
    const factor = e.kind === "refund" ? -sign : sign;
    for (const a of e.allocations) {
      if (!a.person)
        update(s.categories, a.category || "uncategorised", a.amount * factor);
      if (a.person) update(s.people, a.person, a.amount * factor);
      if (a.trip) update(s.trips, a.trip, a.amount * factor);
    }
    if (e.merchant) update(s.merchants, e.merchant, actualExpense * sign);
  }
  if (e.bill && ["transfer", "loan-payment"].includes(e.kind)) {
    const b = c.bills.find((x) => x.id === e.bill);
    if (b)
      update(
        s.billPaid,
        e.bill,
        sum(
          e.postings
            .filter((p) => p.account === b.account && p.amount > 0)
            .map((p) => p.amount),
        ) * sign,
      );
  }
  s.count = add(s.count, sign);
  return s;
}
export function mergeSummary(a: Summary, b: Summary) {
  for (const k of [
    "income",
    "expense",
    "cashback",
    "refund",
    "cashIn",
    "cashOut",
    "count",
  ] as const)
    a[k] = add(a[k], b[k]);
  for (const k of [
    "balance",
    "categories",
    "merchants",
    "trips",
    "people",
    "billPaid",
  ] as const)
    for (const [id, n] of Object.entries(b[k] ?? {})) update(a[k], id, n);
  return a;
}
export function schedule(p: Plan) {
  if (
    !Number.isInteger(p.months) ||
    p.months < 1 ||
    p.months > 600 ||
    p.principal <= 0 ||
    p.interest < 0 ||
    p.fees < 0
  )
    throw Error("Invalid repayment plan");
  if (p.custom?.length) {
    if (
      p.custom.length !== p.months ||
      p.custom.some((x, i) => {
        validDate(x.date);
        return (
          x.principal < 0 ||
          x.interest < 0 ||
          x.fees < 0 ||
          [x.principal, x.interest, x.fees].some(
            (n) => !Number.isSafeInteger(n),
          ) ||
          (i > 0 && x.date <= p.custom![i - 1].date)
        );
      }) ||
      sum(p.custom.map((x) => x.principal)) !== p.principal ||
      sum(p.custom.map((x) => x.interest)) !== p.interest ||
      sum(p.custom.map((x) => x.fees)) !== p.fees
    )
      throw Error(
        "Custom schedule must match plan totals and have increasing dates",
      );
    let remaining = p.principal;
    return p.custom.map((x, i) => {
      remaining -= x.principal;
      return {
        ...x,
        number: i + 1,
        total: sum([x.principal, x.interest, x.fees]),
        remaining,
      };
    });
  }
  const split = (n: number, i: number) =>
    Math.floor(n / p.months) + (i < n % p.months ? 1 : 0);
  let remaining = p.principal;
  return Array.from({ length: p.months }, (_, i) => {
    const principal = split(p.principal, i),
      interest = split(p.interest, i),
      fees = split(p.fees, i);
    remaining -= principal;
    return {
      number: i + 1,
      date: monthPlus(p.first, i),
      principal,
      interest,
      fees,
      total: sum([principal, interest, fees]),
      remaining,
    };
  });
}
export function netWorth(s: Summary, c: Catalog) {
  return sum(
    Object.entries(s.balance)
      .filter(
        ([id]) =>
          c.accounts.some((a) => a.id === id) || id.startsWith("@receivable:"),
      )
      .map(([, n]) => n),
  );
}
