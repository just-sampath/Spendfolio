import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { application, portfolio, type CatalogKey } from "../application";
import {
  add,
  blankSummary,
  mergeSummary,
  monthOf,
  monthPlus,
  netWorth,
  paise,
  rupees,
  inputMoney,
  schedule,
  sum,
  today,
  uid,
  validDate,
  type Account,
  type AccountType,
  type Allocation,
  type Bill,
  type Budget,
  type Catalog,
  type Draft,
  type Entry,
  type Kind,
  type Plan,
  type Summary,
  type Named,
  type Subscription,
} from "../domain";
import "./style.css";
const F = (n: number) => rupees(n),
  fmtDate = (s: string) =>
    s
      ? new Intl.DateTimeFormat("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(s + "T00:00:00Z"))
      : "—";
const monthName = (s: string) =>
  new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(s + "-01T00:00:00Z"));
const label = (s: string) =>
  s.replaceAll("-", " ").replace(/^./, (x) => x.toUpperCase());
const val = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const positive = (fd: FormData, k: string) => paise(val(fd, k) || "0");
const nav = [
  ["overview", "Overview", "⌂"],
  ["transactions", "Transactions", "↗"],
  ["accounts", "Accounts", "▤"],
  ["cards", "Credit cards", "▣"],
  ["commitments", "Commitments", "◷"],
  ["planning", "Planning", "◎"],
  ["reports", "Reports", "▥"],
  ["settings", "Settings", "⚙"],
];
function Icon({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="icon">
      {name}
    </span>
  );
}
function Field({
  label: caption,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span>{caption}</span>
      {children}
    </label>
  );
}
function Money({
  name = "amount",
  value,
  required = true,
}: {
  name?: string;
  value?: number;
  required?: boolean;
}) {
  return (
    <input
      name={name}
      inputMode="decimal"
      pattern="[0-9]+(\.[0-9]{1,2})?"
      placeholder="0.00"
      required={required}
      defaultValue={value === undefined ? "" : inputMoney(value)}
    />
  );
}
function Select({
  name,
  items,
  value,
  onChange,
  optional = false,
}: {
  name: string;
  items: { id: string; name: string }[];
  value?: string;
  onChange?: (s: string) => void;
  optional?: boolean;
}) {
  return (
    <select
      name={name}
      defaultValue={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
      required={!optional}
    >
      <option value="">{optional ? "None" : "Choose…"}</option>
      {items.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}
function Empty({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-art">✳</span>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}
function Card({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function Stat({
  name,
  value,
  sub,
  accent = false,
}: {
  name: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className={"stat " + (accent ? "accent" : "")}>
      <small>{name}</small>
      <strong>{value}</strong>
      {sub && <span>{sub}</span>}
    </div>
  );
}
function Bars({
  rows,
  total,
}: {
  rows: { name: string; n: number }[];
  total?: number;
}) {
  const max = Math.max(
    ...rows.map((x) => Math.abs(x.n)),
    Math.abs(total ?? 0),
    1,
  );
  return rows.length ? (
    <div className="bars">
      {rows.map((r, i) => (
        <div className="bar-row" key={i}>
          <div>
            <span>{r.name}</span>
            <b>{F(r.n)}</b>
          </div>
          <i>
            <em
              style={{
                width: `${(Math.abs(r.n) / max) * 100}%`,
                background:
                  i % 3 === 1 ? "#b8cba2" : i % 3 === 2 ? "#e5ae80" : "#468c78",
              }}
            />
          </i>
        </div>
      ))}
    </div>
  ) : (
    <p className="muted">No activity in this period.</p>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => {
      ref.current?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={close} aria-label="Close">
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
function EntryForm({
  catalog,
  candidate,
  initial,
  onSave,
  onDelete,
  close,
}: {
  catalog: Catalog;
  candidate?: Entry;
  initial?: Partial<Draft>;
  onSave: (d: Draft, operationId: string) => Promise<void>;
  onDelete?: () => Promise<void>;
  close: () => void;
}) {
  const old = candidate?.draft ?? initial;
  const operation = useRef(uid());
  const submitting = useRef(false);
  const [kind, setKind] = useState<Kind>(old?.kind ?? "expense");
  const [split, setSplit] = useState(old?.splits ?? ([] as Allocation[]));
  const [funding, setFunding] = useState(
    old?.funding ?? ([] as { account: string; amount: number }[]),
  );
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const accounts = catalog.accounts.filter((a) => !a.archived);
  const [person, setPerson] = useState(old?.person ?? "");
  const [attachments, setAttachments] = useState<
    { id: string; name: string; size: number }[]
  >([]);
  useEffect(() => {
    if (candidate)
      application
        .attachments(candidate.id)
        .then(setAttachments)
        .catch((e) => setErr(e.message));
  }, [candidate?.id]);
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setErr("");
    setBusy(true);
    const fd = new FormData(e.currentTarget);
    try {
      const d: Draft = {
        kind,
        date: val(fd, "date"),
        amount: positive(fd, "amount"),
        account: val(fd, "account"),
        target: val(fd, "target") || undefined,
        category: val(fd, "category"),
        note: val(fd, "note"),
        merchant: val(fd, "merchant") || undefined,
        person: val(fd, "person") || undefined,
        trip: val(fd, "trip") || undefined,
        linked: val(fd, "linked") || undefined,
        bill: val(fd, "bill") || undefined,
        plan: val(fd, "plan") || undefined,
        subscription: val(fd, "subscription") || undefined,
        insurance: val(fd, "insurance") || undefined,
        principal: positive(fd, "principal"),
        interest: positive(fd, "interest"),
        fees: positive(fd, "fees"),
        installment: val(fd, "installment")
          ? Number(val(fd, "installment"))
          : undefined,
        tags: fd.getAll("tags").map(String),
      };
      if (funding.length && kind === "expense")
        d.funding = funding.map((a, i) => ({
          account: val(fd, "fundAccount" + i),
          amount: positive(fd, "fundAmount" + i),
        }));
      if (split.length && ["expense", "refund", "loan-payment"].includes(kind))
        d.splits = split.map((a, i) => ({
          amount: positive(fd, "shareAmount" + i),
          category: val(fd, "shareCategory" + i),
          person: val(fd, "sharePerson" + i) || undefined,
          trip: val(fd, "shareTrip" + i) || undefined,
        }));
      await onSave(d, operation.current);
      close();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      title={candidate ? "Edit transaction" : "New transaction"}
      close={close}
    >
      <form className="form" onSubmit={submit}>
        <div className="segmented">
          {(
            [
              "expense",
              "income",
              "transfer",
              "refund",
              "cashback",
              "reimbursement",
            ] as Kind[]
          ).map((k) => (
            <button
              type="button"
              className={kind === k ? "selected" : ""}
              key={k}
              onClick={() => {
                setKind(k);
                setSplit([]);
                setFunding([]);
              }}
            >
              {label(k)}
            </button>
          ))}
        </div>
        <Field label="Transaction type">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {(
              [
                "expense",
                "income",
                "transfer",
                "refund",
                "cashback",
                "reimbursement",
                "lend",
                "opening",
                "adjustment",
                "emi-conversion",
                "loan-payment",
                "valuation",
              ] as Kind[]
            ).map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </Field>
        <div className="form-grid">
          <Field label="Amount (₹)">
            <Money value={old?.amount} />
          </Field>
          <Field label="Date">
            <input
              name="date"
              type="date"
              defaultValue={old?.date ?? today()}
              required
            />
          </Field>
          <Field
            label={
              ["transfer", "loan-payment", "emi-conversion"].includes(kind)
                ? "From account"
                : "Account"
            }
          >
            <Select name="account" items={accounts} value={old?.account} />
          </Field>
          {["transfer", "loan-payment", "emi-conversion"].includes(kind) ? (
            <Field label="To account">
              <Select name="target" items={accounts} value={old?.target} />
            </Field>
          ) : ["opening", "adjustment", "valuation"].includes(kind) ? (
            <Field label="Change">
              <select name="target" defaultValue={old?.target ?? "increase"}>
                <option value="increase">Increase balance</option>
                <option value="decrease">Decrease balance</option>
              </select>
            </Field>
          ) : (
            <Field label="Category">
              <Select
                name="category"
                items={catalog.categories}
                optional
                value={old?.category}
              />
            </Field>
          )}
          {kind === "loan-payment" && (
            <>
              <Field label="Principal">
                <Money
                  name="principal"
                  value={old?.principal}
                  required={false}
                />
              </Field>
              <Field label="Interest">
                <Money name="interest" value={old?.interest} required={false} />
              </Field>
              <Field label="Fees / GST">
                <Money name="fees" value={old?.fees} required={false} />
              </Field>
              <Field label="Category">
                <Select
                  name="category"
                  items={catalog.categories}
                  optional
                  value={old?.category}
                />
              </Field>
            </>
          )}
          <Field label="Merchant">
            <Select
              name="merchant"
              items={catalog.merchants}
              optional
              value={old?.merchant}
            />
          </Field>
          <Field label="Person (leave empty for yourself)">
            <Select
              name="person"
              items={catalog.people}
              optional
              value={person}
              onChange={setPerson}
            />
          </Field>
          <Field label="Trip / project">
            <Select
              name="trip"
              items={catalog.trips}
              optional
              value={old?.trip}
            />
          </Field>
          <Field label="Tags">
            <select
              name="tags"
              multiple
              size={Math.min(3, Math.max(1, catalog.tags.length))}
              defaultValue={old?.tags}
            >
              {catalog.tags.map((t) => (
                <option value={t.id} key={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {kind === "refund" && (
          <Field label="Original purchase ID (use Refund on a transaction to link)">
            <input name="linked" defaultValue={old?.linked ?? ""} />
          </Field>
        )}
        {["transfer", "loan-payment"].includes(kind) && (
          <Field label="Link bill">
            <Select
              name="bill"
              items={catalog.bills.map((b) => ({
                id: b.id,
                name: `${catalog.accounts.find((a) => a.id === b.account)?.name} · ${b.end}`,
              }))}
              optional
              value={old?.bill}
            />
          </Field>
        )}
        {["loan-payment", "reimbursement"].includes(kind) && (
          <Field label="Link repayment plan">
            <Select
              name="plan"
              items={catalog.plans}
              optional
              value={old?.plan}
            />
          </Field>
        )}
        {kind === "loan-payment" && (
          <Field label="Instalment number (optional; blank for prepayment)">
            <input
              name="installment"
              type="number"
              min="1"
              max="600"
              defaultValue={old?.installment}
            />
          </Field>
        )}
        {kind === "expense" && (
          <>
            <div className="form-grid">
              <Field label="Subscription">
                <Select
                  name="subscription"
                  items={catalog.subscriptions}
                  optional
                  value={old?.subscription}
                />
              </Field>
              <Field label="Insurance">
                <Select
                  name="insurance"
                  items={catalog.insurance}
                  optional
                  value={old?.insurance}
                />
              </Field>
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                setFunding([...funding, { account: "", amount: 0 }])
              }
            >
              + Split payment methods
            </button>
            {funding.map((a, i) => (
              <div className="split-row" key={i}>
                <Select
                  name={"fundAccount" + i}
                  items={accounts}
                  value={a.account}
                />
                <Money name={"fundAmount" + i} value={a.amount || undefined} />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setFunding(funding.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              </div>
            ))}
          </>
        )}
        {["expense", "refund", "loan-payment"].includes(kind) && (
          <>
            <button
              type="button"
              className="text-button"
              onClick={() =>
                setSplit([
                  ...split,
                  { amount: 0, category: "", person: "", trip: "" },
                ])
              }
            >
              + Split among people / categories
            </button>
            {split.map((a, i) => (
              <div className="split-grid" key={i}>
                <Field label="Share amount">
                  <Money
                    name={"shareAmount" + i}
                    value={a.amount || undefined}
                  />
                </Field>
                <Field label="Person">
                  <Select
                    name={"sharePerson" + i}
                    items={catalog.people}
                    optional
                    value={a.person}
                  />
                </Field>
                <Field label="Category">
                  <Select
                    name={"shareCategory" + i}
                    items={catalog.categories}
                    optional
                    value={a.category}
                  />
                </Field>
                <Field label="Trip">
                  <Select
                    name={"shareTrip" + i}
                    items={catalog.trips}
                    optional
                    value={a.trip}
                  />
                </Field>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setSplit(split.filter((_, j) => j !== i))}
                >
                  Remove share
                </button>
              </div>
            ))}
          </>
        )}
        <Field label="Note">
          <textarea
            name="note"
            placeholder="What was this for?"
            defaultValue={old?.note ?? ""}
            rows={2}
          />
        </Field>
        {candidate && (
          <details>
            <summary>Receipt attachments (optional)</summary>
            <p className="muted">
              Up to five PDF or image files, 10 MB each. Stored encrypted on
              this device.
            </p>
            {attachments.map((a) => (
              <div className="list-item" key={a.id}>
                <span>{a.name}</span>
                <button
                  type="button"
                  className="small"
                  onClick={async () => {
                    try {
                      const x = await application.attachmentFile(a.id),
                        url = URL.createObjectURL(x.blob),
                        link = document.createElement("a");
                      link.href = url;
                      link.download = x.name;
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(url), 5000);
                    } catch (e) {
                      setErr((e as Error).message);
                    }
                  }}
                >
                  Download
                </button>
                <button
                  type="button"
                  className="small"
                  onClick={async () => {
                    try {
                      await application.removeAttachment(a.id);
                      setAttachments(
                        await application.attachments(candidate.id),
                      );
                    } catch (e) {
                      setErr((e as Error).message);
                    }
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!f) return;
                try {
                  await application.attach(candidate.id, f);
                  setAttachments(await application.attachments(candidate.id));
                } catch (e) {
                  setErr((e as Error).message);
                }
              }}
            />
          </details>
        )}
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
        <div className="form-actions">
          {onDelete && (
            <button
              type="button"
              className="danger"
              onClick={async () => {
                if (
                  confirm(
                    "Delete this transaction? Its audit history is retained.",
                  )
                )
                  try {
                    await onDelete();
                    close();
                  } catch (e) {
                    setErr((e as Error).message);
                  }
              }}
            >
              Delete
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !accounts.length}>
            {busy ? "Saving…" : "Save transaction"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Auth({ exists, onOpen }: { exists: boolean; onOpen: () => void }) {
  const [err, setErr] = useState(""),
    [busy, setBusy] = useState(false),
    [restore, setRestore] = useState(false);
  return (
    <main className="auth">
      <section className="auth-hero">
        <div className="brand">
          <span className="mark">
            S<span>.</span>
          </span>{" "}
          spendfolio
        </div>
        <div>
          <span className="eyebrow">A QUIETER WAY TO MANAGE MONEY</span>
          <h1>
            Make sense of
            <br />
            your <em>money.</em>
          </h1>
          <p>
            Every account, every commitment, all in one private place. Your data
            stays yours.
          </p>
          <div className="auth-preview">
            <div>
              <small>YOUR FINANCIAL SPACE</small>
              <strong>Know where you stand.</strong>
            </div>
            <div className="preview-chart">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <div className="preview-bottom">
              <span>↗ Spending</span>
              <span>◷ Commitments</span>
              <span>◎ Goals</span>
            </div>
          </div>
        </div>
        <footer>
          LOCAL FIRST <span>•</span> PRIVATE BY DESIGN
        </footer>
      </section>
      <section className="auth-form">
        <div className="auth-box">
          <span className="pill">🔒 Encrypted on this device</span>
          <h2>
            {restore
              ? "Restore your vault"
              : exists
                ? "Welcome back"
                : "Create your private vault"}
          </h2>
          <p>
            {restore
              ? "Choose an encrypted Spendfolio backup."
              : exists
                ? "Unlock your finances with your passphrase."
                : "Choose a strong passphrase. There is no account, server or password recovery."}
          </p>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const pass = String(fd.get("pass") ?? "");
              setBusy(true);
              setErr("");
              try {
                if (restore) {
                  const file = fd.get("file");
                  if (!(file instanceof File) || !file.size)
                    throw Error("Choose a backup");
                  await application.restore(file, pass);
                } else if (exists) await application.unlock(pass);
                else {
                  if (pass !== String(fd.get("confirm") ?? ""))
                    throw Error("Passphrases do not match");
                  await application.create(pass);
                }
                onOpen();
              } catch (e) {
                setErr((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {restore && (
              <Field label="Encrypted backup">
                <input
                  type="file"
                  name="file"
                  accept=".spendfolio,application/json"
                  required
                />
              </Field>
            )}
            <Field label="Passphrase">
              <input
                type="password"
                name="pass"
                required
                autoComplete={exists ? "current-password" : "new-password"}
                minLength={restore || exists ? 1 : 10}
              />
            </Field>
            {!exists && !restore && (
              <Field label="Confirm passphrase">
                <input
                  type="password"
                  name="confirm"
                  required
                  minLength={10}
                  autoComplete="new-password"
                />
              </Field>
            )}
            {err && (
              <p className="alert" role="alert">
                {err}
              </p>
            )}
            <button className="primary wide" disabled={busy}>
              {busy
                ? "Working securely…"
                : restore
                  ? "Restore"
                  : exists
                    ? "Unlock Spendfolio"
                    : "Create vault"}
            </button>
          </form>
          {!exists && (
            <button
              className="text-button"
              onClick={() => setRestore(!restore)}
            >
              {restore ? "Start a new vault" : "Restore a backup instead"}
            </button>
          )}
          <p className="private-note">
            No sign-in. No bank connections. No financial information leaves
            this browser.
          </p>
        </div>
      </section>
    </main>
  );
}
type Editor = { type: string; value?: any };
function CatalogEditor({
  editor,
  catalog,
  close,
  onSave,
}: {
  editor: Editor;
  catalog: Catalog;
  close: () => void;
  onSave: (type: string, item: any, extra?: any) => Promise<void>;
}) {
  const { type, value: v = {} } = editor;
  const [err, setErr] = useState(""),
    [busy, setBusy] = useState(false);
  const [accountType, setAccountType] = useState<AccountType>(v.type ?? "bank");
  const [planType, setPlanType] = useState(v.type ?? "emi");
  const accounts = catalog.accounts.filter((a) => !a.archived);
  const get = (fd: FormData, k: string) => val(fd, k);
  const money = (fd: FormData, k: string) => positive(fd, k);
  const requiredDate = (fd: FormData, k: string) => validDate(get(fd, k));
  const number = (fd: FormData, k: string, min: number, max: number) => {
    const n = Number(get(fd, k));
    if (!Number.isInteger(n) || n < min || n > max) throw Error("Invalid " + k);
    return n;
  };
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const fd = new FormData(e.currentTarget);
    try {
      const id = v.id ?? uid(),
        name = get(fd, "name");
      let item: any = { id, name },
        extra: any;
      switch (type) {
        case "accounts":
          item = {
            ...v,
            id,
            name,
            type: accountType,
            note: get(fd, "note"),
            limit: money(fd, "limit"),
            cycleDay: get(fd, "cycleDay")
              ? number(fd, "cycleDay", 1, 31)
              : undefined,
            dueDay: get(fd, "dueDay") ? number(fd, "dueDay", 1, 31) : undefined,
            maturity: get(fd, "maturity") || undefined,
            rate: get(fd, "rate"),
          };
          extra = {
            opening: money(fd, "opening"),
            negative: get(fd, "sign") === "negative",
          };
          break;
        case "plans":
          item = {
            id,
            name,
            type: planType,
            account: get(fd, "account"),
            purchase: get(fd, "purchase") || undefined,
            principal: money(fd, "principal"),
            interest: money(fd, "interest"),
            fees: money(fd, "fees"),
            first: requiredDate(fd, "first"),
            months: number(fd, "months", 1, 600),
            person: get(fd, "person") || undefined,
            trip: get(fd, "trip") || undefined,
            notes: get(fd, "notes"),
          };
          if (get(fd, "custom"))
            item.custom = get(fd, "custom")
              .split("\n")
              .filter(Boolean)
              .map((line) => {
                const [date, principal, interest, fees] = line
                  .split(",")
                  .map((x) => x.trim());
                return {
                  date: validDate(date),
                  principal: paise(principal),
                  interest: paise(interest),
                  fees: paise(fees),
                };
              });
          schedule(item);
          break;
        case "bills":
          item = {
            id,
            account: get(fd, "account"),
            start: requiredDate(fd, "start"),
            end: requiredDate(fd, "end"),
            due: requiredDate(fd, "due"),
            amount: money(fd, "amount"),
            minimum: money(fd, "minimum"),
            rounding:
              money(fd, "rounding") *
              (get(fd, "rounding-sign") === "down" ? -1 : 1),
          };
          if (
            item.start > item.end ||
            item.due < item.end ||
            item.minimum > item.amount ||
            Math.abs(item.rounding) > 99
          )
            throw Error("Check billing dates, minimum due and rounding");
          break;
        case "subscriptions":
          item = {
            id,
            name,
            category: get(fd, "category"),
            account: get(fd, "account"),
            amount: money(fd, "amount"),
            next: requiredDate(fd, "next"),
            interval: get(fd, "interval"),
            status: get(fd, "status"),
          };
          break;
        case "insurance":
          item = {
            id,
            name,
            premium: money(fd, "premium"),
            next: requiredDate(fd, "next"),
            maturity: get(fd, "maturity"),
            account: get(fd, "account"),
            note: get(fd, "note"),
          };
          break;
        case "earmarks":
          item = {
            id,
            name,
            account: get(fd, "account"),
            amount: money(fd, "amount"),
          };
          break;
        case "budgets":
          item = {
            id,
            month: get(fd, "month"),
            category: get(fd, "category"),
            amount: money(fd, "amount"),
          };
          if (!/^\d{4}-\d{2}$/.test(item.month)) throw Error("Select month");
          break;
        case "rewards":
          item = {
            id,
            account: get(fd, "account"),
            date: requiredDate(fd, "date"),
            points: number(fd, "points", -1000000000, 1000000000),
            note: get(fd, "note"),
          };
          if (!item.points) throw Error("Enter non-zero points");
          break;
        case "valuations":
          item = {
            id,
            account: get(fd, "account"),
            date: requiredDate(fd, "date"),
            amount: money(fd, "amount"),
          };
          break;
      }
      if (
        !["bills", "budgets", "valuations", "rewards"].includes(type) &&
        !item.name
      )
        throw Error("Enter a name");
      await onSave(type, item, extra);
      close();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`${v.id ? "Edit" : "Add"} ${type === "insurance" ? "policy" : type === "categories" ? "category" : type === "people" ? "person" : type === "valuations" ? "valuation" : type.replace(/s$/, "")}`}
      close={close}
    >
      <form className="form" onSubmit={submit}>
        {!["bills", "budgets", "valuations", "rewards"].includes(type) && (
          <Field label="Name">
            <input
              name="name"
              defaultValue={v.name ?? ""}
              required
              maxLength={120}
            />
          </Field>
        )}
        {type === "accounts" && (
          <>
            <div className="form-grid">
              <Field label="Account type">
                <select
                  value={accountType}
                  disabled={!!v.id}
                  onChange={(e) =>
                    setAccountType(e.target.value as AccountType)
                  }
                >
                  {[
                    "bank",
                    "cash",
                    "wallet",
                    "card",
                    "loan",
                    "investment",
                    "fd",
                  ].map((k) => (
                    <option key={k} value={k}>
                      {(
                        {
                          fd: "Fixed deposit",
                          card: "Credit card",
                          cash: "Hand cash",
                        } as any
                      )[k] ?? label(k)}
                    </option>
                  ))}
                </select>
              </Field>
              {!v.id && (
                <>
                  <Field label="Opening balance (₹)">
                    <Money name="opening" required={false} />
                  </Field>
                  <Field label="Balance direction">
                    <select name="sign">
                      <option value="positive">Asset / available</option>
                      <option value="negative">Debt / negative</option>
                    </select>
                  </Field>
                </>
              )}
              {accountType === "card" && (
                <>
                  <Field label="Credit limit">
                    <Money name="limit" value={v.limit} required={false} />
                  </Field>
                  <Field label="Statement day">
                    <input
                      name="cycleDay"
                      type="number"
                      min="1"
                      max="31"
                      defaultValue={v.cycleDay}
                    />
                  </Field>
                  <Field label="Due day">
                    <input
                      name="dueDay"
                      type="number"
                      min="1"
                      max="31"
                      defaultValue={v.dueDay}
                    />
                  </Field>
                </>
              )}
              {accountType === "fd" && (
                <>
                  <Field label="Maturity date">
                    <input
                      name="maturity"
                      type="date"
                      defaultValue={v.maturity}
                    />
                  </Field>
                  <Field label="Annual interest rate %">
                    <input
                      name="rate"
                      inputMode="decimal"
                      defaultValue={v.rate}
                    />
                  </Field>
                </>
              )}
            </div>
            <Field label="Notes">
              <textarea name="note" defaultValue={v.note} />
            </Field>
          </>
        )}
        {type === "plans" && (
          <>
            <div className="form-grid">
              <Field label="Type">
                <select
                  value={planType}
                  onChange={(e) => setPlanType(e.target.value)}
                >
                  <option value="emi">EMI</option>
                  <option value="loan">Loan</option>
                </select>
              </Field>
              <Field label="Liability account">
                <Select
                  name="account"
                  value={v.account}
                  items={accounts.filter((a) =>
                    ["loan", "card"].includes(a.type),
                  )}
                />
              </Field>
              <Field label="Principal">
                <Money name="principal" value={v.principal} />
              </Field>
              <Field label="Total interest">
                <Money name="interest" value={v.interest} required={false} />
              </Field>
              <Field label="Total fees / GST">
                <Money name="fees" value={v.fees} required={false} />
              </Field>
              <Field label="Months">
                <input
                  name="months"
                  type="number"
                  min="1"
                  max="600"
                  required
                  defaultValue={v.months ?? 3}
                />
              </Field>
              <Field label="First instalment">
                <input
                  name="first"
                  type="date"
                  required
                  defaultValue={v.first ?? today()}
                />
              </Field>
              <Field label="Related person">
                <Select
                  name="person"
                  items={catalog.people}
                  optional
                  value={v.person}
                />
              </Field>
              <Field label="Trip">
                <Select
                  name="trip"
                  items={catalog.trips}
                  optional
                  value={v.trip}
                />
              </Field>
              <Field label="Original purchase ID (optional)">
                <input name="purchase" defaultValue={v.purchase ?? ""} />
              </Field>
            </div>
            <p className="muted">
              By default, the plan evenly allocates supplied totals to the
              paise. For an exact lender schedule, enter each row below. Record
              actual payments separately.
            </p>
            <Field label="Exact schedule (optional: date, principal, interest, fees)">
              <textarea
                name="custom"
                rows={4}
                placeholder="2027-01-15, 10000, 750, 135"
                defaultValue={v.custom
                  ?.map((x: any) =>
                    [
                      x.date,
                      inputMoney(x.principal),
                      inputMoney(x.interest),
                      inputMoney(x.fees),
                    ].join(", "),
                  )
                  .join("\n")}
              />
            </Field>
            <Field label="Notes">
              <textarea name="notes" defaultValue={v.notes} />
            </Field>
          </>
        )}
        {type === "bills" && (
          <div className="form-grid">
            <Field label="Credit card">
              <Select
                name="account"
                items={accounts.filter((a) => a.type === "card")}
                value={v.account}
              />
            </Field>
            <Field label="Period starts">
              <input
                name="start"
                type="date"
                required
                defaultValue={v.start ?? today().slice(0, 7) + "-01"}
              />
            </Field>
            <Field label="Period ends">
              <input
                name="end"
                type="date"
                required
                defaultValue={v.end ?? today()}
              />
            </Field>
            <Field label="Due date">
              <input
                name="due"
                type="date"
                required
                defaultValue={v.due ?? today()}
              />
            </Field>
            <Field label="Printed amount due">
              <Money value={v.amount} />
            </Field>
            <Field label="Minimum due">
              <Money name="minimum" value={v.minimum} required={false} />
            </Field>
            <Field label="Confirmed issuer rounding">
              <Money
                name="rounding"
                value={
                  v.rounding === undefined ? undefined : Math.abs(v.rounding)
                }
                required={false}
              />
            </Field>
            <Field label="Rounding direction">
              <select
                name="rounding-sign"
                defaultValue={v.rounding < 0 ? "down" : "up"}
              >
                <option value="up">Up</option>
                <option value="down">Down</option>
              </select>
            </Field>
          </div>
        )}
        {type === "subscriptions" && (
          <div className="form-grid">
            <Field label="Category">
              <input
                name="category"
                list="subscription-categories"
                defaultValue={v.category ?? "AI"}
                required
              />
              <datalist id="subscription-categories">
                {["AI", "Software", "Entertainment", "Membership", "Other"].map(
                  (x) => (
                    <option value={x} key={x} />
                  ),
                )}
              </datalist>
            </Field>
            <Field label="Billing account">
              <Select name="account" value={v.account} items={accounts} />
            </Field>
            <Field label="Charge">
              <Money value={v.amount} />
            </Field>
            <Field label="Next renewal">
              <input
                name="next"
                type="date"
                defaultValue={v.next ?? today()}
                required
              />
            </Field>
            <Field label="Interval">
              <select name="interval" defaultValue={v.interval ?? "monthly"}>
                {["weekly", "monthly", "yearly"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select name="status" defaultValue={v.status ?? "active"}>
                {["active", "paused", "cancelled"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </Field>
          </div>
        )}
        {type === "insurance" && (
          <div className="form-grid">
            <Field label="Premium">
              <Money name="premium" value={v.premium} />
            </Field>
            <Field label="Payment account">
              <Select name="account" value={v.account} items={accounts} />
            </Field>
            <Field label="Next premium due">
              <input
                name="next"
                type="date"
                defaultValue={v.next ?? today()}
                required
              />
            </Field>
            <Field label="Maturity date">
              <input name="maturity" type="date" defaultValue={v.maturity} />
            </Field>
            <Field label="Notes">
              <textarea name="note" defaultValue={v.note} />
            </Field>
          </div>
        )}
        {type === "earmarks" && (
          <div className="form-grid">
            <Field label="Account">
              <Select
                name="account"
                items={accounts.filter((a) =>
                  ["bank", "cash", "wallet"].includes(a.type),
                )}
                value={v.account}
              />
            </Field>
            <Field label="Reserved amount">
              <Money value={v.amount} />
            </Field>
          </div>
        )}
        {type === "budgets" && (
          <div className="form-grid">
            <Field label="Month">
              <input
                type="month"
                name="month"
                defaultValue={v.month ?? today().slice(0, 7)}
                required
              />
            </Field>
            <Field label="Category (none = overall)">
              <Select
                name="category"
                items={catalog.categories}
                value={v.category}
                optional
              />
            </Field>
            <Field label="Limit">
              <Money value={v.amount} />
            </Field>
          </div>
        )}
        {type === "rewards" && (
          <div className="form-grid">
            <Field label="Credit card">
              <Select
                name="account"
                items={accounts.filter((a) => a.type === "card")}
                value={v.account}
              />
            </Field>
            <Field label="Date">
              <input
                type="date"
                name="date"
                required
                defaultValue={v.date ?? today()}
              />
            </Field>
            <Field label="Points gained / used (negative)">
              <input
                name="points"
                type="number"
                step="1"
                required
                defaultValue={v.points}
              />
            </Field>
            <Field label="Note">
              <input name="note" defaultValue={v.note} />
            </Field>
          </div>
        )}
        {type === "valuations" && (
          <div className="form-grid">
            <Field label="Investment account">
              <Select
                name="account"
                items={accounts.filter((a) =>
                  ["investment", "fd"].includes(a.type),
                )}
                value={v.account}
              />
            </Field>
            <Field label="Date">
              <input
                name="date"
                type="date"
                required
                defaultValue={v.date ?? today()}
              />
            </Field>
            <Field label="Reported value">
              <Money value={v.amount} />
            </Field>
          </div>
        )}
        {err && (
          <p className="alert" role="alert">
            {err}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
function Row({
  entry,
  catalog,
  onEdit,
  onRefund,
  onDuplicate,
  onPlan,
}: {
  entry: Entry;
  catalog: Catalog;
  onEdit: () => void;
  onRefund: () => void;
  onDuplicate: () => void;
  onPlan: () => void;
}) {
  const d = entry.draft;
  const n = d?.amount ?? Math.abs(entry.postings[0]?.amount ?? 0),
    merchant = catalog.merchants.find((x) => x.id === entry.merchant)?.name,
    category = catalog.categories.find(
      (x) => x.id === entry.allocations[0]?.category,
    )?.name;
  return (
    <div className="transaction">
      <button className="tx-main" onClick={onEdit}>
        <span
          className={
            "tx-icon " +
            (entry.kind === "income" ||
            entry.kind === "refund" ||
            entry.kind === "cashback"
              ? "positive"
              : "")
          }
        >
          {entry.kind === "transfer"
            ? "⇄"
            : entry.kind === "expense"
              ? "↗"
              : entry.kind === "reimbursement"
                ? "↙"
                : "•"}
        </span>
        <span>
          <b>{merchant || entry.note || category || label(entry.kind)}</b>
          <small>
            {label(entry.kind)} ·{" "}
            {catalog.accounts.find((a) => a.id === d?.account)?.name ??
              "Account"}{" "}
            {entry.note && merchant ? "· " + entry.note : ""}
          </small>
        </span>
        <span className="tx-end">
          <b
            className={
              ["income", "refund", "cashback", "reimbursement"].includes(
                entry.kind,
              )
                ? "green"
                : ""
            }
          >
            {F(n)}
          </b>
          <small>{fmtDate(entry.date)}</small>
        </span>
      </button>
      <details className="row-menu">
        <summary aria-label="Transaction actions">•••</summary>
        <button onClick={onDuplicate}>Duplicate</button>
        {entry.kind === "expense" && (
          <>
            <button onClick={onRefund}>Link refund</button>
            <button onClick={onPlan}>Create EMI plan</button>
          </>
        )}
      </details>
    </div>
  );
}
function App() {
  const [exists, setExists] = useState<boolean | null>(null),
    [catalog, setCatalog] = useState<Catalog | null>(null),
    [route, setRoute] = useState(() =>
      nav.some((x) => x[0] === location.hash.slice(1))
        ? location.hash.slice(1)
        : "overview",
    ),
    [month, setMonth] = useState(today().slice(0, 7)),
    [summaryRows, setSummaryRows] = useState<
      { month: string; data: Summary }[]
    >([]),
    [entries, setEntries] = useState<Entry[]>([]),
    [cursors, setCursors] = useState<
      (Pick<Entry, "date" | "id"> | undefined)[]
    >([undefined]),
    [more, setMore] = useState(true),
    [busy, setBusy] = useState(false),
    [modal, setModal] = useState<Editor | null>(null),
    [entryModal, setEntryModal] = useState<{
      entry?: Entry;
      initial?: Partial<Draft>;
    } | null>(null),
    [err, setErr] = useState(""),
    [status, setStatus] = useState(""),
    [search, setSearch] = useState(""),
    [report, setReport] = useState<{
      summary: Summary;
      count: number;
      first: Entry[];
      revision: number;
      seen: number;
    } | null>(null),
    [reportBusy, setReportBusy] = useState(false),
    [reportFilter, setReportFilter] = useState({
      from: month + "-01",
      to: today(),
      account: "",
      category: "",
      person: "",
      trip: "",
      merchant: "",
      search: "",
    }),
    [detail, setDetail] = useState<{ title: string; rows: Entry[] } | null>(
      null,
    ),
    [planDetail, setPlanDetail] = useState<{
      plan: Plan;
      rows: Entry[];
      purchase?: Entry;
    } | null>(null),
    [menu, setMenu] = useState(false),
    [restoreOpen, setRestoreOpen] = useState(false),
    [selectedCard, setSelectedCard] = useState(""),
    [cardBills, setCardBills] = useState<Record<string, number>>({}),
    [backupDate, setBackupDate] = useState(
      localStorage.getItem("spendfolio-last-backup") ?? "",
    ),
    [persistent, setPersistent] = useState(false),
    [storageUsage, setStorageUsage] = useState<{
      usage: number;
      quota: number;
    } | null>(null);
  const worker = useRef<Worker | null>(null);
  const batchOperation = useRef(uid());
  const batchSubmitting = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (route !== "settings") return;
    let active = true;
    application
      .storageUsage()
      .then((result) => {
        if (active) setStorageUsage(result);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [route, revision]);
  useEffect(() => {
    application
      .exists()
      .then(setExists)
      .catch((e) => setErr(String(e)));
    navigator.storage
      ?.persisted?.()
      .then(setPersistent)
      .catch(() => {});
    return () => worker.current?.terminate();
  }, []);
  const load = async () => {
    try {
      setErr("");
      const snap = await application.snapshot();
      setCatalog(snap.catalog);
      setSummaryRows(snap.summaryRows);
      setEntries(snap.entries);
      setCursors([undefined]);
      setMore(snap.entries.length === 50);
      setRevision(snap.revision);
      setReport((old) => (old?.revision === snap.revision ? old : null));
      setCardBills(portfolio(snap.catalog, snap.summaryRows, month).cardBills);
    } catch (e) {
      setErr((e as Error).message);
      if (!application.isUnlocked()) setCatalog(null);
    }
  };
  const lock = () => {
    worker.current?.terminate();
    worker.current = null;
    application.lock();
    setCatalog(null);
    setEntries([]);
    setSummaryRows([]);
    setReport(null);
    setReportBusy(false);
    setEntryModal(null);
    setModal(null);
    setPlanDetail(null);
    setDetail(null);
    setExists(true);
    setStatus("");
    setErr("");
    setRestoreOpen(false);
  };
  useEffect(() => {
    if (!catalog) return;
    const timer = { id: window.setTimeout(lock, 10 * 60 * 1000) };
    const activity = () => {
      clearTimeout(timer.id);
      timer.id = window.setTimeout(lock, 10 * 60 * 1000);
    };
    for (const x of ["pointerdown", "keydown"])
      window.addEventListener(x, activity);
    const unsubscribe = application.onChange((e) => {
      if (e.replaced) {
        lock();
        return;
      }
      worker.current?.terminate();
      worker.current = null;
      setReportBusy(false);
      setReport(null);
      load();
    });
    return () => {
      clearTimeout(timer.id);
      for (const x of ["pointerdown", "keydown"])
        window.removeEventListener(x, activity);
      unsubscribe();
    };
  }, [!!catalog]);
  useEffect(() => {
    setStatus("");
    setMenu(false);
    if (location.hash.slice(1) !== route) location.hash = route;
  }, [route]);
  useEffect(() => {
    const changed = () => {
      const next = location.hash.slice(1);
      if (nav.some((x) => x[0] === next)) setRoute(next);
    };
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, []);
  const model = useMemo(
    () => (catalog ? portfolio(catalog, summaryRows, month) : null),
    [catalog, summaryRows, month],
  );
  const doSave = async (d: Draft, operationId: string) => {
    await application.save(
      d,
      entryModal?.entry
        ? { id: entryModal.entry.id, revision: entryModal.entry.revision }
        : undefined,
      operationId,
    );
    await load();
    setStatus("Transaction saved to your vault.");
    setReport(null);
  };
  const saveCatalog = async (type: string, item: any, extra?: any) => {
    await application.saveCatalog(type as CatalogKey, item, extra);
    await load();
    setStatus("Saved.");
  };
  const removeCatalog = async (type: string, id: string) => {
    if (
      !confirm("Remove this item? Historical transactions will not be deleted.")
    )
      return;
    try {
      await application.removeCatalog(type as CatalogKey, id);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const addEntry = (initial?: Partial<Draft>) => {
    if (!catalog?.accounts.some((a) => !a.archived)) {
      setModal({ type: "accounts" });
      return;
    }
    setEntryModal({ initial });
  };
  const runReport = (filters = reportFilter) => {
    if (!catalog) return;
    worker.current?.terminate();
    setReportBusy(true);
    setReport(null);
    setErr("");
    try {
      worker.current = application.runReport(filters, catalog, (result) => {
        setReportBusy(false);
        if ("error" in result) setErr(result.error);
        else setReport({ ...result, seen: result.first.length });
        worker.current = null;
      });
    } catch (e) {
      setReportBusy(false);
      setErr((e as Error).message);
    }
  };
  const nextReportPage = () => {
    if (!catalog || !report || reportBusy || !report.first.length) return;
    worker.current?.terminate();
    setReportBusy(true);
    setErr("");
    try {
      worker.current = application.runReportPage(
        reportFilter,
        catalog,
        report.revision,
        report.first.at(-1)!,
        (result) => {
          setReportBusy(false);
          worker.current = null;
          if ("error" in result) {
            setReport(null);
            setErr(result.error);
          } else
            setReport((old) =>
              old?.revision === result.revision
                ? {
                    ...old,
                    first: result.first,
                    seen: old.seen + result.first.length,
                  }
                : null,
            );
        },
      );
    } catch (e) {
      setReportBusy(false);
      setErr((e as Error).message);
    }
  };
  const exportVault = async () => {
    setBusy(true);
    try {
      const file = await application.exportFile(),
        a = document.createElement("a"),
        url = URL.createObjectURL(file);
      a.href = url;
      a.download = `spendfolio-${today()}.spendfolio`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      localStorage.setItem("spendfolio-last-backup", today());
      setBackupDate(today());
      setStatus("Encrypted backup downloaded. Keep a separate copy.");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const inspectRelated = async (id: string, title: string) => {
    try {
      setDetail({ title, rows: await application.related(id) });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  if (exists === null)
    return <div className="loading">{err || "Opening Spendfolio…"}</div>;
  if (!catalog)
    return (
      <Auth
        exists={exists}
        onOpen={() => {
          setExists(true);
          load();
          navigator.storage
            ?.persist?.()
            .then(setPersistent)
            .catch(() => {});
        }}
      />
    );
  const c = catalog,
    {
      totals,
      monthly,
      previous,
      balance: accountBalance,
      liquidity,
      reserved,
      cardDebt,
      receivables,
      latestBills,
    } = model!,
    name = (id: string) => c.accounts.find((a) => a.id === id)?.name ?? id;
  const showRows = (rows: Entry[]) =>
    rows.length ? (
      <div className="transactions-list">
        {rows.map((e) => (
          <Row
            key={e.id}
            entry={e}
            catalog={c}
            onEdit={() => {
              if (e.kind === "rounding") {
                if (confirm("Reverse this rounding adjustment?"))
                  application
                    .deleteEntry(e.id, e.revision)
                    .then(load)
                    .catch((x) => setErr(x.message));
              } else setEntryModal({ entry: e });
            }}
            onDuplicate={() =>
              addEntry({
                ...e.draft,
                date: today(),
                linked: undefined,
                bill: undefined,
                plan: undefined,
              })
            }
            onPlan={() =>
              setModal({
                type: "plans",
                value: {
                  purchase: e.id,
                  principal: e.draft?.amount,
                  name: e.note || "Purchase EMI",
                  type: "emi",
                  trip: e.draft?.trip,
                },
              })
            }
            onRefund={() =>
              addEntry({
                kind: "refund",
                linked: e.id,
                amount: e.draft?.amount,
                account: e.draft?.account,
                category: e.draft?.category,
                merchant: e.merchant,
                trip: e.draft?.trip,
                person: e.draft?.person,
                splits: e.draft?.splits,
                note: "Refund: " + e.note,
              })
            }
          />
        ))}
      </div>
    ) : (
      <Empty
        title="Nothing here yet"
        body="Add a transaction to start building your financial story."
        action={
          <button className="secondary" onClick={() => addEntry()}>
            Add transaction
          </button>
        }
      />
    );
  const top = (map: Record<string, number>, items: Named[]) =>
    Object.entries(map)
      .filter(([, v]) => v !== 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([id, n]) => ({
        name: items.find((x) => x.id === id)?.name ?? "Uncategorised",
        n,
      }));
  const editor = (type: string, value?: any) => setModal({ type, value });
  const action = (type: string, caption = "Add") => (
    <button className="secondary" onClick={() => editor(type)}>
      + {caption}
    </button>
  );
  const filteredEntries = entries.filter(
    (e) =>
      !search ||
      `${e.note} ${c.merchants.find((m) => m.id === e.merchant)?.name ?? ""} ${e.kind}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const smallList = (
    items: any[],
    type: string,
    render: (x: any) => React.ReactNode,
  ) =>
    items.length ? (
      <div className="item-list">
        {items.map((x) => (
          <div className="list-item" key={x.id}>
            <div>{render(x)}</div>
            <div className="row-actions">
              {type !== "valuations" && (
                <button className="small" onClick={() => editor(type, x)}>
                  Edit
                </button>
              )}
              {["earmarks", "budgets", "rewards", "templates"].includes(
                type,
              ) && (
                <button
                  className="small muted"
                  onClick={() => removeCatalog(type, x.id)}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    ) : (
      <p className="muted">No records yet.</p>
    );
  return (
    <div className="app">
      <aside className={"sidebar " + (menu ? "open" : "")}>
        <div className="brand">
          <span className="mark">
            S<span>.</span>
          </span>{" "}
          spendfolio
        </div>
        <div className="side-label">WORKSPACE</div>
        <nav>
          {nav.map(([key, title, icon]) => (
            <button
              key={key}
              className={route === key ? "current" : ""}
              onClick={() => {
                setRoute(key);
                setMenu(false);
                setReport(null);
              }}
            >
              <Icon name={icon} />
              {title}
            </button>
          ))}
        </nav>
        <div className="side-footer">
          <span className="status-dot" /> Private vault active{" "}
          <button onClick={lock} className="text-button">
            Lock
          </button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <button
            className="mobile-menu icon-btn"
            onClick={() => setMenu(!menu)}
            aria-label="Menu"
            aria-expanded={menu}
          >
            ☰
          </button>
          <div className="breadcrumb">
            Workspace <span>/</span> {nav.find((n) => n[0] === route)?.[1]}
          </div>
          <div className="top-actions">
            <span className="pill local">● On-device</span>
            <button className="primary new-button" onClick={() => addEntry()}>
              + <span>Transaction</span>
            </button>
          </div>
        </header>
        <div className="content">
          <div className="intro">
            <div>
              <p className="eyebrow">YOUR FINANCES, IN FOCUS</p>
              <h1>
                {
                  (
                    {
                      overview: "Your money, at a glance.",
                      transactions: "Every transaction.",
                      accounts: "Your accounts.",
                      cards: "Credit card centre.",
                      commitments: "What’s coming up.",
                      planning: "Make room for what matters.",
                      reports: "Understand your money.",
                      settings: "Your private workspace.",
                    } as any
                  )[route]
                }
              </h1>
              <p>
                {
                  (
                    {
                      overview:
                        "A clearer picture of where you stand and what comes next.",
                      transactions:
                        "Review, search and organise your financial history.",
                      accounts:
                        "Assets, liabilities and physical cash in one place.",
                      cards:
                        "Billing cycles, payments and rewards, without double-counting.",
                      commitments:
                        "Repayments, subscriptions and insurance plans.",
                      planning:
                        "Budgets, shared expenses, earmarked funds and trips.",
                      reports: "Trace every figure back to the ledger.",
                      settings: "Your data belongs to you.",
                    } as any
                  )[route]
                }
              </p>
            </div>
            {["overview", "reports"].includes(route) && (
              <div className="month-control">
                <button
                  className="icon-btn"
                  onClick={() =>
                    setMonth(monthPlus(month + "-01", -1).slice(0, 7))
                  }
                >
                  ‹
                </button>
                <input
                  aria-label="Report month"
                  type="month"
                  value={month}
                  onChange={(e) => e.target.value && setMonth(e.target.value)}
                />
                <button
                  className="icon-btn"
                  onClick={() =>
                    setMonth(monthPlus(month + "-01", 1).slice(0, 7))
                  }
                >
                  ›
                </button>
              </div>
            )}
          </div>
          {err && (
            <div className="alert" role="alert">
              {err}
              <button onClick={() => setErr("")}>×</button>
            </div>
          )}
          {status && (
            <div className="success" role="status">
              {status}
              <button onClick={() => setStatus("")}>×</button>
            </div>
          )}
          {route === "overview" && (
            <>
              <div className="metric-grid">
                <Stat
                  name="Net worth"
                  value={F(model!.netWorth)}
                  sub="Recorded assets minus liabilities"
                  accent
                />
                <Stat
                  name="Available funds"
                  value={F(liquidity - reserved)}
                  sub={
                    reserved
                      ? F(reserved) + " earmarked"
                      : "Bank, cash and wallets"
                  }
                />
                <Stat
                  name="Your spending"
                  value={F(monthly.expense)}
                  sub={monthName(month)}
                />
                <Stat
                  name="Credit card debt"
                  value={F(cardDebt)}
                  sub="Ledger balance, not live bank data"
                />
              </div>
              <div className="grid-2">
                <Card title="Monthly cash movement">
                  <div className="two-stats">
                    <div>
                      <small>Cash in</small>
                      <strong>{F(monthly.cashIn)}</strong>
                    </div>
                    <div>
                      <small>Cash out</small>
                      <strong>{F(monthly.cashOut)}</strong>
                    </div>
                  </div>
                  <Bars
                    rows={[
                      { name: "Income", n: monthly.income },
                      { name: "Personal spending", n: monthly.expense },
                      { name: "Cashback", n: monthly.cashback },
                    ]}
                  />
                </Card>
                <Card title="Spending by category">
                  <Bars rows={top(monthly.categories, c.categories)} />
                </Card>
              </div>
              <div className="grid-2">
                <Card title="This month vs last month">
                  <div className="two-stats">
                    <div>
                      <small>{monthName(month)}</small>
                      <strong>{F(monthly.expense)}</strong>
                    </div>
                    <div>
                      <small>Previous month</small>
                      <strong>{F(previous.expense)}</strong>
                    </div>
                  </div>
                  <p className="muted">
                    Change: {F(monthly.expense - previous.expense)}
                  </p>
                </Card>
                <Card title="Financial commitments">
                  <div className="list-item">
                    <span>Money owed to you</span>
                    <b>{F(receivables)}</b>
                  </div>
                  <div className="list-item">
                    <span>Remaining on latest recorded bills</span>
                    <b>
                      {F(
                        sum(
                          latestBills.map((b) =>
                            Math.max(0, b.amount - (cardBills[b.id] ?? 0)),
                          ),
                        ),
                      )}
                    </b>
                  </div>
                  <div className="list-item">
                    <span>Active subscriptions</span>
                    <b>
                      {
                        c.subscriptions.filter((s) => s.status === "active")
                          .length
                      }
                    </b>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => setRoute("commitments")}
                  >
                    View commitments →
                  </button>
                </Card>
              </div>
              <Card
                title="Recent activity"
                action={
                  <button
                    className="text-button"
                    onClick={() => setRoute("transactions")}
                  >
                    See all →
                  </button>
                }
              >
                {showRows(entries.slice(0, 6))}
              </Card>
            </>
          )}
          {route === "transactions" && (
            <Card
              title="Transaction ledger"
              action={
                <button className="secondary" onClick={() => addEntry()}>
                  + Add transaction
                </button>
              }
            >
              <div className="searchbar">
                <input
                  placeholder="Search loaded transactions by merchant or note"
                  aria-label="Search transactions"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  className="secondary"
                  onClick={() => {
                    setRoute("reports");
                    setReportFilter({
                      ...reportFilter,
                      from: "1900-01-01",
                      to: "9999-12-31",
                      search,
                    });
                    runReport({
                      ...reportFilter,
                      from: "1900-01-01",
                      to: "9999-12-31",
                      search,
                    });
                  }}
                >
                  Search all history
                </button>
              </div>
              {showRows(filteredEntries)}
              {cursors.length > 1 && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const prior = cursors.slice(0, -1),
                        batch = await application.page(50, prior.at(-1));
                      setEntries(batch);
                      setCursors(prior);
                      setMore(true);
                    } catch (e) {
                      setErr((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Previous 50 transactions
                </button>
              )}
              {more && (
                <button
                  className="secondary wide"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const batch = await application.page(50, entries.at(-1));
                      setEntries(batch);
                      setCursors([...cursors, entries.at(-1)]);
                      setMore(batch.length === 50);
                    } catch (e) {
                      setErr((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Next 50 transactions
                </button>
              )}
              <details className="bulk">
                <summary>Bulk manual entry</summary>
                <p className="muted">
                  Enter one expense per line: YYYY-MM-DD, amount, note. Choose
                  the account and category for the batch. All rows are validated
                  before an atomic batch save.
                </p>
                <form
                  className="form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (batchSubmitting.current) return;
                    batchSubmitting.current = true;
                    const form = e.currentTarget;
                    const fd = new FormData(form);
                    try {
                      const rows = val(fd, "rows")
                        .split("\n")
                        .filter(Boolean)
                        .map((line) => {
                          const [date, amount, ...note] = line.split(",");
                          return {
                            kind: "expense" as const,
                            date: validDate(date.trim()),
                            amount: paise(amount.trim()),
                            account: val(fd, "account"),
                            category: val(fd, "category"),
                            note: note.join(",").trim(),
                          };
                        });
                      if (
                        rows.length > 500 ||
                        !rows.length ||
                        rows.some((r) => r.amount <= 0)
                      )
                        throw Error("Enter 1–500 valid rows");
                      setBusy(true);
                      await application.saveBatch(rows, batchOperation.current);
                      batchOperation.current = uid();
                      form.reset();
                      await load();
                      setStatus(`${rows.length} transactions saved.`);
                    } catch (e) {
                      setErr((e as Error).message);
                    } finally {
                      batchSubmitting.current = false;
                      setBusy(false);
                    }
                  }}
                >
                  <div className="form-grid">
                    <Field label="Account">
                      <Select
                        name="account"
                        items={c.accounts.filter((a) => !a.archived)}
                      />
                    </Field>
                    <Field label="Category">
                      <Select name="category" items={c.categories} optional />
                    </Field>
                  </div>
                  <Field label="Rows">
                    <textarea
                      name="rows"
                      rows={5}
                      placeholder="2026-12-28, 150.00, Groceries"
                      required
                    />
                  </Field>
                  <button className="primary" disabled={busy}>
                    Save batch
                  </button>
                </form>
              </details>
              <Card title="Templates">
                {c.templates.length ? (
                  c.templates.map((t) => (
                    <div className="list-item" key={t.id}>
                      <b>{t.name}</b>
                      <button
                        className="small"
                        onClick={() => addEntry({ ...t.draft, date: today() })}
                      >
                        Use
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="muted">
                    Save a template from a recent transaction.
                  </p>
                )}
                {entries
                  .filter((e) => e.draft)
                  .slice(0, 5)
                  .map((e) => (
                    <div key={e.id} className="list-item">
                      <span>{e.note || label(e.kind)}</span>
                      <button
                        className="small"
                        onClick={async () => {
                          const n = prompt(
                            "Template name",
                            e.note || label(e.kind),
                          );
                          if (n) {
                            await saveCatalog("templates", {
                              id: uid(),
                              name: n,
                              draft: {
                                ...e.draft,
                                linked: undefined,
                                bill: undefined,
                                plan: undefined,
                              },
                            });
                          }
                        }}
                      >
                        Save template
                      </button>
                    </div>
                  ))}
              </Card>
            </Card>
          )}
          {route === "accounts" && (
            <>
              <div className="metric-grid">
                <Stat name="Liquid assets" value={F(liquidity)} />
                <Stat name="Net worth" value={F(model!.netWorth)} accent />
                <Stat name="Earmarked" value={F(reserved)} />
                <Stat name="Receivables" value={F(receivables)} />
              </div>
              <Card title="All accounts" action={action("accounts", "Account")}>
                {c.accounts.length ? (
                  <div className="account-grid">
                    {c.accounts.map((a) => (
                      <article className="account-tile" key={a.id}>
                        <span className="pill">
                          {label(a.type)} {a.archived ? "· Archived" : ""}
                        </span>
                        <h3>{a.name}</h3>
                        <strong>{F(accountBalance(a.id))}</strong>
                        {a.maturity && (
                          <p className="muted">
                            Matures {fmtDate(a.maturity)} · {a.rate || "—"}%
                          </p>
                        )}
                        <div className="tile-actions">
                          <button
                            className="small"
                            onClick={() => editor("accounts", a)}
                          >
                            Edit
                          </button>
                          {!a.archived && (
                            <button
                              className="small"
                              onClick={() =>
                                addEntry({ kind: "adjustment", account: a.id })
                              }
                            >
                              Reconcile
                            </button>
                          )}
                          <button
                            className="small"
                            onClick={async () => {
                              await saveCatalog("accounts", {
                                ...a,
                                archived: !a.archived,
                              });
                            }}
                          >
                            {a.archived ? "Restore" : "Archive"}
                          </button>
                          <button
                            className="small"
                            onClick={() => {
                              setRoute("reports");
                              const f = {
                                ...reportFilter,
                                account: a.id,
                                from: "1900-01-01",
                                to: "9999-12-31",
                              };
                              setReportFilter(f);
                              runReport(f);
                            }}
                          >
                            History
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <Empty
                    title="Your first account"
                    body="Add a bank account, cash wallet or credit card to begin."
                    action={action("accounts", "Account")}
                  />
                )}
              </Card>
              <Card
                title="Investment valuations"
                action={action("valuations", "Valuation")}
              >
                {smallList(c.valuations, "valuations", (v) => (
                  <>
                    <b>{name(v.account)}</b>
                    <small>
                      {fmtDate(v.date)} · {F(v.amount)}
                    </small>
                  </>
                ))}
                <p className="muted">
                  A recorded valuation adjusts your investment balance without
                  counting a gain or loss as salary or spending. Record a new
                  valuation to correct it.
                </p>
              </Card>
            </>
          )}
          {route === "cards" && (
            <>
              <div className="metric-grid">
                <Stat name="Ledger outstanding" value={F(cardDebt)} accent />
                <Stat
                  name="Cards"
                  value={String(
                    c.accounts.filter((a) => a.type === "card").length,
                  )}
                />
                <Stat name="Recorded bills" value={String(c.bills.length)} />
                <Stat name="Cashback this month" value={F(monthly.cashback)} />
              </div>
              <Card
                title="Your credit cards"
                action={
                  <button
                    className="secondary"
                    onClick={() => editor("accounts", { type: "card" })}
                  >
                    + Add card
                  </button>
                }
              >
                <div className="account-grid">
                  {c.accounts
                    .filter((a) => a.type === "card")
                    .map((a) => (
                      <article className="credit-tile" key={a.id}>
                        <small>CREDIT CARD</small>
                        <h3>{a.name}</h3>
                        <div className="card-debt">
                          {F(Math.max(0, -accountBalance(a.id)))}
                        </div>
                        <small>
                          Ledger debt · Limit {a.limit ? F(a.limit) : "not set"}
                        </small>
                        <small>
                          {sum(
                            c.rewards
                              .filter((r) => r.account === a.id)
                              .map((r) => r.points),
                          )}{" "}
                          reward points (recorded)
                        </small>
                        <p>
                          {a.cycleDay
                            ? "Statement day " + a.cycleDay
                            : "Cycle not configured"}{" "}
                          ·{" "}
                          {a.dueDay ? "Due day " + a.dueDay : "Due day not set"}
                        </p>
                        <button
                          className="secondary"
                          onClick={() => {
                            setSelectedCard(a.id);
                            editor("bills", { account: a.id });
                          }}
                        >
                          Record bill
                        </button>{" "}
                        <button
                          className="secondary"
                          onClick={() =>
                            addEntry({ kind: "transfer", target: a.id })
                          }
                        >
                          Repayment
                        </button>
                      </article>
                    ))}
                </div>
                {!c.accounts.some((a) => a.type === "card") && (
                  <p className="muted">Add a credit card account to start.</p>
                )}
              </Card>
              <Card title="Billing cycles" action={action("bills", "Bill")}>
                <Field label="Filter by card">
                  <Select
                    name="filter"
                    items={c.accounts.filter((a) => a.type === "card")}
                    optional
                    value={selectedCard}
                    onChange={setSelectedCard}
                  />
                </Field>
                {c.bills
                  .filter((b) => !selectedCard || b.account === selectedCard)
                  .map((b) => (
                    <article className="bill-row" key={b.id}>
                      <div>
                        <b>{name(b.account)}</b>
                        <small>
                          {fmtDate(b.start)} – {fmtDate(b.end)} · Due{" "}
                          {fmtDate(b.due)}
                        </small>
                        <small>
                          Minimum {F(b.minimum)} · Rounding {F(b.rounding)}
                        </small>
                      </div>
                      <div>
                        <small>Printed bill</small>
                        <strong>{F(b.amount)}</strong>
                        <small>
                          Recorded remaining{" "}
                          {F(Math.max(0, b.amount - (cardBills[b.id] ?? 0)))}
                        </small>
                      </div>
                      <div className="row-actions">
                        <button
                          className="small"
                          onClick={() => editor("bills", b)}
                        >
                          Edit
                        </button>
                        <button
                          className="small"
                          onClick={() => {
                            setRoute("reports");
                            const f = {
                              ...reportFilter,
                              account: b.account,
                              from: b.start,
                              to: b.end,
                            };
                            setReportFilter(f);
                            runReport(f);
                          }}
                        >
                          View cycle
                        </button>
                        <button
                          className="small"
                          onClick={() =>
                            addEntry({
                              kind: "transfer",
                              target: b.account,
                              bill: b.id,
                              amount: Math.max(
                                0,
                                b.amount - (cardBills[b.id] ?? 0),
                              ),
                            })
                          }
                        >
                          Record payment
                        </button>
                        <button
                          className="small"
                          onClick={() =>
                            inspectRelated(b.id, "Bill payments and rounding")
                          }
                        >
                          Payments
                        </button>
                        {b.rounding !== 0 && (
                          <button
                            className="small"
                            onClick={async () => {
                              try {
                                await application.recordRounding(b.id);
                                await load();
                                setStatus(
                                  "Confirmed rounding recorded as a separate adjustment.",
                                );
                              } catch (e) {
                                setErr((e as Error).message);
                              }
                            }}
                          >
                            Record rounding
                          </button>
                        )}
                        <button
                          className="small"
                          onClick={async () => {
                            try {
                              const result = await application.reconcileBill(b);
                              setStatus(
                                result.state === "matched"
                                  ? "Printed bill matches the ledger."
                                  : result.state === "rounding"
                                    ? "Bill reconciles with the confirmed " +
                                      F(result.difference) +
                                      " issuer rounding."
                                    : "Bill difference " +
                                      F(result.difference) +
                                      " needs review; recorded ledger due " +
                                      F(result.recorded) +
                                      ".",
                              );
                            } catch (e) {
                              setErr((e as Error).message);
                            }
                          }}
                        >
                          Reconcile
                        </button>
                      </div>
                    </article>
                  ))}
                {!c.bills.length && (
                  <p className="muted">
                    Record the amounts printed by your card issuer. No statement
                    import in V1.
                  </p>
                )}
              </Card>
              <Card
                title="Reward points"
                action={action("rewards", "Points entry")}
              >
                {smallList(c.rewards, "rewards", (r) => (
                  <>
                    <b>
                      {name(r.account)} · {r.points > 0 ? "+" : ""}
                      {r.points} points
                    </b>
                    <small>
                      {fmtDate(r.date)} · {r.note || "Manual record"}
                    </small>
                  </>
                ))}
              </Card>
            </>
          )}
          {route === "commitments" && (
            <>
              <Card title="EMI & loan plans" action={action("plans", "Plan")}>
                {c.plans.map((p) => (
                  <div className="list-item" key={p.id}>
                    <div>
                      <b>{p.name}</b>
                      <small>
                        {p.months} instalments · {F(p.principal)} principal ·{" "}
                        {name(p.account)}
                      </small>
                    </div>
                    <div className="row-actions">
                      <button
                        className="small"
                        onClick={async () =>
                          setPlanDetail({
                            plan: p,
                            rows: await application.related(p.id),
                            purchase: p.purchase
                              ? await application.entry(p.purchase)
                              : undefined,
                          })
                        }
                      >
                        Full plan
                      </button>
                      <button
                        className="small"
                        onClick={() => editor("plans", p)}
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                ))}
                {!c.plans.length && (
                  <p className="muted">
                    Create a plan using the principal, interest, fee and tenure
                    from your lender.
                  </p>
                )}
              </Card>
              <Card
                title="Subscriptions"
                action={action("subscriptions", "Subscription")}
              >
                {c.subscriptions.map((s) => (
                  <div className="list-item" key={s.id}>
                    <div>
                      <b>{s.name}</b>
                      <small>
                        {s.category} · {s.status} · Next {fmtDate(s.next)} ·{" "}
                        {F(s.amount)}/{s.interval}
                      </small>
                    </div>
                    <div className="row-actions">
                      <button
                        className="small"
                        onClick={() => editor("subscriptions", s)}
                      >
                        Edit
                      </button>
                      <button
                        className="small"
                        onClick={() =>
                          addEntry({
                            kind: "expense",
                            account: s.account,
                            amount: s.amount,
                            subscription: s.id,
                            note: s.name,
                          })
                        }
                      >
                        Record payment
                      </button>
                      <button
                        className="small"
                        onClick={() =>
                          inspectRelated(s.id, s.name + " payments")
                        }
                      >
                        History
                      </button>
                    </div>
                  </div>
                ))}
                {!c.subscriptions.length && (
                  <p className="muted">
                    Track the renewals you use, including AI subscriptions.
                  </p>
                )}
              </Card>
              <Card title="Insurance" action={action("insurance", "Policy")}>
                {c.insurance.map((p) => (
                  <div className="list-item" key={p.id}>
                    <div>
                      <b>{p.name}</b>
                      <small>
                        {F(p.premium)} · Next {fmtDate(p.next)} · Maturity{" "}
                        {fmtDate(p.maturity)}
                      </small>
                    </div>
                    <div className="row-actions">
                      <button
                        className="small"
                        onClick={() => editor("insurance", p)}
                      >
                        Edit
                      </button>
                      <button
                        className="small"
                        onClick={() =>
                          addEntry({
                            kind: "expense",
                            account: p.account,
                            amount: p.premium,
                            insurance: p.id,
                            note: p.name,
                          })
                        }
                      >
                        Record premium
                      </button>
                      <button
                        className="small"
                        onClick={() =>
                          inspectRelated(p.id, p.name + " premiums")
                        }
                      >
                        History
                      </button>
                    </div>
                  </div>
                ))}
                {!c.insurance.length && (
                  <p className="muted">
                    Add a policy to track premiums and maturity dates.
                  </p>
                )}
              </Card>
              <Card title="Upcoming commitments">
                <div className="item-list">
                  {[
                    ...latestBills
                      .filter((b) => b.amount > (cardBills[b.id] ?? 0))
                      .map((b) => ({
                        title: name(b.account) + " bill",
                        date: b.due,
                        n: b.amount - (cardBills[b.id] ?? 0),
                      })),
                    ...c.subscriptions
                      .filter((s) => s.status === "active")
                      .map((s) => ({
                        title: s.name,
                        date: s.next,
                        n: s.amount,
                      })),
                    ...c.insurance.map((p) => ({
                      title: p.name,
                      date: p.next,
                      n: p.premium,
                    })),
                  ]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map((x, i) => (
                      <div className="list-item" key={i}>
                        <span>
                          {x.title}
                          <small>{fmtDate(x.date)}</small>
                        </span>
                        <b>{F(x.n)}</b>
                      </div>
                    ))}
                </div>
                <p className="muted">
                  Schedules are reminders, not recorded transactions.
                </p>
              </Card>
            </>
          )}
          {route === "planning" && (
            <>
              <Card title="Budgets" action={action("budgets", "Budget")}>
                {c.budgets.map((b) => {
                  const s =
                      summaryRows.find((x) => x.month === b.month)?.data ??
                      blankSummary(),
                    used = b.category
                      ? (s.categories[b.category] ?? 0)
                      : s.expense;
                  return (
                    <div className="budget-item" key={b.id}>
                      <div className="list-item">
                        <div>
                          <b>
                            {c.categories.find((x) => x.id === b.category)
                              ?.name ?? "Overall"}
                          </b>
                          <small>{monthName(b.month)}</small>
                        </div>
                        <div>
                          <b>
                            {F(used)} / {F(b.amount)}
                          </b>
                          <button
                            className="small"
                            onClick={() => editor("budgets", b)}
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                      <progress
                        max={Math.max(1, b.amount)}
                        value={Math.max(0, Math.min(used, b.amount))}
                      />
                      <small>{F(b.amount - used)} remaining</small>
                    </div>
                  );
                })}
                {!c.budgets.length && (
                  <p className="muted">Set overall or category targets.</p>
                )}
              </Card>
              <div className="grid-2">
                <Card title="People" action={action("people", "Person")}>
                  {c.people.map((p) => (
                    <div className="list-item" key={p.id}>
                      <div>
                        <b>{p.name}</b>
                        <small>
                          Receivable{" "}
                          {F(totals.balance["@receivable:" + p.id] ?? 0)}
                        </small>
                      </div>
                      <div className="row-actions">
                        <button
                          className="small"
                          onClick={() =>
                            addEntry({ kind: "reimbursement", person: p.id })
                          }
                        >
                          Repayment
                        </button>
                        <button
                          className="small"
                          onClick={() => editor("people", p)}
                        >
                          Edit
                        </button>
                        <button
                          className="small"
                          onClick={() => {
                            setRoute("reports");
                            const f = {
                              ...reportFilter,
                              person: p.id,
                              from: "1900-01-01",
                              to: "9999-12-31",
                            };
                            setReportFilter(f);
                            runReport(f);
                          }}
                        >
                          History
                        </button>
                      </div>
                    </div>
                  ))}
                  {!c.people.length && (
                    <p className="muted">
                      Add friends to split purchases and track repayments.
                    </p>
                  )}
                </Card>
                <Card title="Trips & projects" action={action("trips", "Trip")}>
                  {c.trips.map((t) => (
                    <div className="list-item" key={t.id}>
                      <div>
                        <b>{t.name}</b>
                        <small>
                          Total associated costs {F(totals.trips[t.id] ?? 0)}
                        </small>
                      </div>
                      <div className="row-actions">
                        <button
                          className="small"
                          onClick={() =>
                            addEntry({ kind: "expense", trip: t.id })
                          }
                        >
                          Add cost
                        </button>
                        <button
                          className="small"
                          onClick={() => editor("trips", t)}
                        >
                          Edit
                        </button>
                        <button
                          className="small"
                          onClick={() => {
                            setRoute("reports");
                            const f = {
                              ...reportFilter,
                              trip: t.id,
                              from: "1900-01-01",
                              to: "9999-12-31",
                            };
                            setReportFilter(f);
                            runReport(f);
                          }}
                        >
                          Details
                        </button>
                      </div>
                    </div>
                  ))}
                  {!c.trips.length && (
                    <p className="muted">
                      Track spending across people and accounts.
                    </p>
                  )}
                </Card>
              </div>
              <Card title="Earmarked funds" action={action("earmarks", "Fund")}>
                {smallList(c.earmarks, "earmarks", (a) => (
                  <>
                    <b>{a.name}</b>
                    <small>
                      {name(a.account)} · {F(a.amount)} reserved
                    </small>
                  </>
                ))}
              </Card>
            </>
          )}
          {route === "reports" && (
            <>
              <div className="metric-grid">
                <Stat name="Income" value={F(monthly.income)} />
                <Stat
                  name="Personal spending"
                  value={F(monthly.expense)}
                  accent
                />
                <Stat name="Cashback" value={F(monthly.cashback)} />
                <Stat name="Refunds" value={F(monthly.refund)} />
              </div>
              <div className="grid-2">
                <Card title="Category breakdown">
                  <Bars rows={top(monthly.categories, c.categories)} />
                </Card>
                <Card title="Merchant breakdown">
                  <Bars rows={top(monthly.merchants, c.merchants)} />
                </Card>
                <Card title="Spending trend">
                  <Bars
                    rows={summaryRows
                      .slice()
                      .sort((a, b) => b.month.localeCompare(a.month))
                      .slice(0, 12)
                      .reverse()
                      .map((x) => ({
                        name: monthName(x.month),
                        n: x.data.expense,
                      }))}
                  />
                </Card>
                <Card title="Net worth trend">
                  <Bars
                    rows={(() => {
                      let a = blankSummary();
                      return summaryRows
                        .slice()
                        .sort((a, b) => a.month.localeCompare(b.month))
                        .map((x) => ({
                          name: monthName(x.month),
                          n: netWorth(mergeSummary(a, x.data), c),
                        }))
                        .slice(-12);
                    })()}
                  />
                </Card>
              </div>
              <Card title="Custom report">
                <form
                  className="form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget),
                      f = {
                        from: val(fd, "from"),
                        to: val(fd, "to"),
                        account: val(fd, "account"),
                        category: val(fd, "category"),
                        person: val(fd, "person"),
                        trip: val(fd, "trip"),
                        merchant: val(fd, "merchant"),
                        search: val(fd, "search"),
                      };
                    if (f.from > f.to) {
                      setErr("Start date must precede end date");
                      return;
                    }
                    setReportFilter(f);
                    runReport(f);
                  }}
                >
                  <div className="form-grid">
                    <Field label="From">
                      <input
                        name="from"
                        type="date"
                        defaultValue={reportFilter.from}
                        required
                      />
                    </Field>
                    <Field label="To">
                      <input
                        name="to"
                        type="date"
                        defaultValue={reportFilter.to}
                        required
                      />
                    </Field>
                    <Field label="Account">
                      <Select
                        name="account"
                        items={c.accounts}
                        value={reportFilter.account}
                        optional
                      />
                    </Field>
                    <Field label="Category">
                      <Select
                        name="category"
                        items={c.categories}
                        value={reportFilter.category}
                        optional
                      />
                    </Field>
                    <Field label="Person">
                      <Select
                        name="person"
                        items={c.people}
                        value={reportFilter.person}
                        optional
                      />
                    </Field>
                    <Field label="Trip">
                      <Select
                        name="trip"
                        items={c.trips}
                        value={reportFilter.trip}
                        optional
                      />
                    </Field>
                    <Field label="Merchant">
                      <Select
                        name="merchant"
                        items={c.merchants}
                        value={reportFilter.merchant}
                        optional
                      />
                    </Field>
                    <Field label="Search">
                      <input name="search" defaultValue={reportFilter.search} />
                    </Field>
                  </div>
                  <div className="form-actions">
                    <button className="primary" disabled={reportBusy}>
                      Calculate report
                    </button>
                    {reportBusy && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          worker.current?.terminate();
                          worker.current = null;
                          setReportBusy(false);
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
                {reportBusy && <p role="status">Calculating locally…</p>}
                {report && (
                  <>
                    <p className="muted">
                      {report.count} matching journal entries. Figures include
                      complete matching entries (including splits); showing{" "}
                      {report.count ? report.seen - report.first.length + 1 : 0}
                      –{report.seen} of {report.count}.
                    </p>
                    <div className="metric-grid">
                      <Stat name="Income" value={F(report.summary.income)} />
                      <Stat
                        name="Personal spending"
                        value={F(report.summary.expense)}
                      />
                      <Stat name="Cash in" value={F(report.summary.cashIn)} />
                      <Stat name="Cash out" value={F(report.summary.cashOut)} />
                    </div>
                    {showRows(report.first)}
                    <div className="form-actions">
                      {report.seen > report.first.length && (
                        <button
                          className="secondary"
                          disabled={reportBusy}
                          onClick={() => runReport(reportFilter)}
                        >
                          First page
                        </button>
                      )}
                      {report.seen < report.count && (
                        <button
                          className="secondary"
                          disabled={reportBusy}
                          onClick={nextReportPage}
                        >
                          Next page
                        </button>
                      )}
                    </div>
                  </>
                )}
              </Card>
            </>
          )}
          {route === "settings" && (
            <>
              <Card title="Privacy & backups">
                <p className="muted">
                  Install Spendfolio from your browser’s install or
                  add-to-home-screen menu. After setup, the app works offline;
                  stay on this origin to access your vault.
                </p>
                <div className="list-item">
                  <div>
                    <b>Encrypted vault</b>
                    <small>
                      Amounts, names and notes encrypted at rest. Record IDs,
                      dates and types are index metadata.
                    </small>
                  </div>
                  <span className="pill">Active</span>
                </div>
                <div className="list-item">
                  <div>
                    <b>Persistent storage</b>
                    <small>
                      Browser storage can still be cleared. Keep an external
                      backup.
                    </small>
                  </div>
                  <button
                    className="secondary"
                    onClick={() =>
                      navigator.storage?.persist?.().then(setPersistent)
                    }
                  >
                    {" "}
                    {persistent ? "Granted" : "Request"}
                  </button>
                </div>
                {storageUsage && (
                  <div className="list-item">
                    <div>
                      <b>Estimated browser storage</b>
                      <small>
                        {(storageUsage.usage / 1048576).toFixed(1)} MiB used ·{" "}
                        {(storageUsage.quota / 1048576).toFixed(0)} MiB
                        estimated quota for this origin.
                        {storageUsage.usage / storageUsage.quota >= 0.8
                          ? " Back up now and free space before adding large receipts."
                          : " Actual available capacity may change."}
                      </small>
                    </div>
                    <span className="pill">
                      {Math.round(
                        (100 * storageUsage.usage) / storageUsage.quota,
                      )}
                      %
                    </span>
                  </div>
                )}
                <div className="list-item">
                  <div>
                    <b>Encrypted backup</b>
                    <small>
                      Last export: {backupDate || "Never"} · Same vault
                      passphrase required
                    </small>
                  </div>
                  <div className="row-actions">
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={exportVault}
                    >
                      Export backup
                    </button>
                    <button
                      className="secondary"
                      onClick={() => setRestoreOpen(true)}
                    >
                      Restore backup
                    </button>
                  </div>
                </div>
                <button className="secondary" onClick={lock}>
                  Lock vault now
                </button>
              </Card>
              <div className="grid-2">
                {(["categories", "merchants", "tags"] as const).map((type) => (
                  <Card
                    key={type}
                    title={label(type)}
                    action={action(
                      type,
                      type === "categories"
                        ? "Category"
                        : type === "merchants"
                          ? "Merchant"
                          : "Tag",
                    )}
                  >
                    {smallList(c[type], type, (x) => (
                      <b>{x.name}</b>
                    ))}
                  </Card>
                ))}
              </div>
            </>
          )}
        </div>
        <footer className="main-footer">
          Spendfolio · Private by design{" "}
          <span>All calculations take place on your device.</span>
        </footer>
      </main>
      {entryModal && (
        <EntryForm
          catalog={c}
          candidate={entryModal.entry}
          initial={entryModal.initial}
          onSave={doSave}
          onDelete={
            entryModal.entry
              ? async () => {
                  await application.deleteEntry(
                    entryModal.entry!.id,
                    entryModal.entry!.revision,
                  );
                  await load();
                }
              : undefined
          }
          close={() => setEntryModal(null)}
        />
      )}
      {modal && (
        <CatalogEditor
          editor={modal}
          catalog={c}
          onSave={saveCatalog}
          close={() => setModal(null)}
        />
      )}
      {detail && (
        <Modal title={detail.title} close={() => setDetail(null)}>
          {showRows(detail.rows)}
        </Modal>
      )}
      {planDetail && (
        <Modal title={planDetail.plan.name} close={() => setPlanDetail(null)}>
          <div className="two-stats">
            <div>
              <small>Total scheduled</small>
              <strong>
                {F(
                  sum([
                    planDetail.plan.principal,
                    planDetail.plan.interest,
                    planDetail.plan.fees,
                  ]),
                )}
              </strong>
            </div>
            <div>
              <small>Principal recorded paid</small>
              <strong>
                {F(
                  sum(
                    planDetail.rows
                      .filter((e) => e.kind === "loan-payment")
                      .map((e) => e.draft?.principal ?? 0),
                  ),
                )}
              </strong>
            </div>
          </div>
          <p className="muted">
            Manual repayment schedule, actual payments below. Equal allocation
            is an estimate unless you entered the lender’s exact schedule.
          </p>
          {planDetail.purchase && (
            <>
              <h3>Purchase ownership</h3>
              {planDetail.purchase.allocations.map((a, i) => (
                <div className="list-item" key={i}>
                  <span>
                    {a.person
                      ? c.people.find((p) => p.id === a.person)?.name
                      : "Your share"}
                  </span>
                  <b>{F(a.amount)}</b>
                  {a.person && (
                    <button
                      className="small"
                      onClick={() => {
                        setPlanDetail(null);
                        addEntry({
                          kind: "reimbursement",
                          person: a.person,
                          plan: planDetail.plan.id,
                          note: planDetail.plan.name + " repayment",
                        });
                      }}
                    >
                      Record reimbursement
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Date</th>
                  <th>Principal</th>
                  <th>Interest</th>
                  <th>Fees</th>
                  <th>Total</th>
                  <th>Remaining principal (scheduled)</th>
                  <th>Recorded paid</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {schedule(planDetail.plan).map((x) => (
                  <tr key={x.number}>
                    <td>{x.number}</td>
                    <td>{fmtDate(x.date)}</td>
                    {[
                      x.principal,
                      x.interest,
                      x.fees,
                      x.total,
                      x.remaining,
                      sum(
                        planDetail.rows
                          .filter(
                            (e) =>
                              e.kind === "loan-payment" &&
                              e.draft?.installment === x.number,
                          )
                          .map((e) => e.draft?.amount ?? 0),
                      ),
                    ].map((n, i) => (
                      <td key={i}>{F(n)}</td>
                    ))}
                    <td>
                      <button
                        className="small"
                        onClick={() => {
                          setPlanDetail(null);
                          addEntry({
                            kind: "loan-payment",
                            target: planDetail.plan.account,
                            plan: planDetail.plan.id,
                            principal: x.principal,
                            interest: x.interest,
                            fees: x.fees,
                            amount: x.total,
                            date: today(),
                            installment: x.number,
                            trip: planDetail.plan.trip,
                            note: planDetail.plan.name + " #" + x.number,
                          });
                        }}
                      >
                        Record
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {showRows(planDetail.rows)}
        </Modal>
      )}
      {restoreOpen && (
        <Modal
          title="Restore encrypted backup"
          close={() => setRestoreOpen(false)}
        >
          <p className="muted">
            This replaces the current vault after validation. Export your
            current vault first.
          </p>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              if (!confirm("Replace the current vault with this backup?"))
                return;
              setBusy(true);
              try {
                const file = fd.get("file");
                if (!(file instanceof File)) throw Error("Choose backup");
                await application.restore(file, String(fd.get("pass") ?? ""));
                setRestoreOpen(false);
                await load();
                setStatus("Restored encrypted vault.");
              } catch (e) {
                setErr((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="Backup">
              <input type="file" name="file" accept=".spendfolio" required />
            </Field>
            <Field label="Backup passphrase">
              <input name="pass" type="password" required />
            </Field>
            <button className="primary" disabled={busy}>
              Validate and restore
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  window.addEventListener("load", () =>
    navigator.serviceWorker
      .register(new URL("./sw.js", document.baseURI))
      .catch(() => {}),
  );
