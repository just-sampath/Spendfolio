import Dexie, { type Table } from "dexie";
import {
  add,
  apply,
  blankSummary,
  emptyCatalog,
  makeEntry,
  mergeSummary,
  monthOf,
  uid,
  validateEntry,
  type Account,
  type Valuation,
  type Catalog,
  type Draft,
  type Entry,
  type Summary,
} from "./domain";
export type Box = {
  id: string;
  kind: "catalog" | "entry" | "summary" | "history" | "attachment";
  date: string;
  iv: string;
  cipher: string;
  refs?: string[];
};
export type Attachment = {
  id: string;
  entryId: string;
  name: string;
  mime: string;
  data: string;
  size: number;
};
export type Header = {
  id: "vault";
  version: 1;
  vaultId: string;
  salt: string;
  iterations: number;
  iv: string;
  wrapped: string;
  revision: number;
};
type Lookup = { ref: string; date: string; id: string };
class SpendDB extends Dexie {
  meta!: Table<Header, string>;
  records!: Table<Box, string>;
  lookup!: Table<Lookup, [string, string, string]>;
  constructor(name = "spendfolio-v1") {
    super(name, { chromeTransactionDurability: "strict" });
    this.version(1).stores({
      meta: "id",
      records: "id,kind,[kind+date+id],*refs",
      lookup: "[ref+date+id],id",
    });
  }
}
const enc = new TextEncoder(),
  dec = new TextDecoder();
const b64 = (x: Uint8Array) => {
  let s = "";
  for (let i = 0; i < x.length; i += 8192)
    s += String.fromCharCode(...x.subarray(i, i + 8192));
  return btoa(s);
};
const bytes = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const aes = (raw: Uint8Array) =>
  crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
async function derive(pass: string, salt: Uint8Array, it: number) {
  if (it < 600000 || it > 2000000) throw Error("Unsupported key settings");
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(pass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: it,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
async function seal(key: CryptoKey, data: Uint8Array, aad: string) {
  const iv = rand(12);
  const v = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
    key,
    data as BufferSource,
  );
  return { iv: b64(iv), cipher: b64(new Uint8Array(v)) };
}
async function unseal(key: CryptoKey, iv: string, cipher: string, aad: string) {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes(iv) as BufferSource,
        additionalData: enc.encode(aad),
      },
      key,
      bytes(cipher) as BufferSource,
    ),
  );
}
const aad = (b: Pick<Box, "id" | "kind" | "date" | "refs">, vault: string) =>
  JSON.stringify([1, vault, b.id, b.kind, b.date, b.refs ?? []]);
export async function encodeBox(
  key: CryptoKey,
  vault: string,
  id: string,
  kind: Box["kind"],
  date: string,
  value: unknown,
  refs?: string[],
): Promise<Box> {
  const h = { id, kind, date, refs };
  return {
    ...h,
    ...(await seal(key, enc.encode(JSON.stringify(value)), aad(h, vault))),
  };
}
export async function decodeBox<T>(
  key: CryptoKey,
  vault: string,
  box: Box,
): Promise<T> {
  return JSON.parse(
    dec.decode(await unseal(key, box.iv, box.cipher, aad(box, vault))),
  ) as T;
}
async function newHeader(pass: string) {
  if (pass.length < 10)
    throw Error("Use a passphrase of at least 10 characters");
  const salt = rand(16),
    raw = rand(32),
    vaultId = uid(),
    iterations = 600000;
  const kek = await derive(pass, salt, iterations);
  const wrap = await seal(kek, raw, "Spendfolio vault 1:" + vaultId);
  const key = await aes(raw);
  raw.fill(0);
  return {
    header: {
      id: "vault",
      version: 1,
      vaultId,
      salt: b64(salt),
      iterations,
      iv: wrap.iv,
      wrapped: wrap.cipher,
      revision: 0,
    } as Header,
    key,
  };
}
export async function unlockHeader(h: Header, pass: string) {
  if (
    h.version !== 1 ||
    !h.vaultId ||
    !Number.isSafeInteger(h.revision) ||
    h.revision < 0
  )
    throw Error("Unsupported vault");
  try {
    const kek = await derive(pass, bytes(h.salt), h.iterations);
    const raw = await unseal(
      kek,
      h.iv,
      h.wrapped,
      "Spendfolio vault 1:" + h.vaultId,
    );
    const k = await aes(raw);
    raw.fill(0);
    return k;
  } catch {
    throw Error("Incorrect passphrase or damaged vault");
  }
}
async function manifest(records: Box[]) {
  const sorted = records.slice().sort((a, b) => a.id.localeCompare(b.id));
  const hashes: string[] = [];
  for (let i = 0; i < sorted.length; i += 200) {
    hashes.push(
      ...(await Promise.all(
        sorted
          .slice(i, i + 200)
          .map(async (r) =>
            b64(
              new Uint8Array(
                await crypto.subtle.digest(
                  "SHA-256",
                  enc.encode(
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
              ),
            ),
          ),
      )),
    );
  }
  return b64(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", enc.encode(hashes.join(""))),
    ),
  );
}
function refsForEntry(e: Entry) {
  return [
    ...new Set(
      [
        e.linked,
        e.bill,
        e.plan,
        e.subscription,
        e.insurance,
        ...e.postings
          .filter((p) => !p.account.startsWith("@"))
          .map((p) => "account:" + p.account),
        ...e.allocations.flatMap((a) => [
          a.category ? "category:" + a.category : undefined,
          a.person ? "person:" + a.person : undefined,
          a.trip ? "trip:" + a.trip : undefined,
        ]),
        e.merchant ? "merchant:" + e.merchant : undefined,
        ...(e.tags ?? []).map((x) => "tag:" + x),
      ].filter((x): x is string => !!x),
    ),
  ];
}
function lookups(boxes: Box[]): Lookup[] {
  return boxes
    .filter((b) => b.kind === "entry")
    .flatMap((b) =>
      (b.refs ?? [])
        .filter((ref) => ref.includes(":"))
        .map((ref) => ({ ref, date: b.date, id: b.id })),
    );
}
export class Vault {
  db: SpendDB;
  key: CryptoKey | null = null;
  header: Header | null = null;
  catalog: Catalog | null = null;
  channel: BroadcastChannel | null = null;
  constructor(name?: string) {
    this.db = new SpendDB(name);
    if (typeof BroadcastChannel !== "undefined")
      this.channel = new BroadcastChannel(name ?? "spendfolio-v1");
  }
  async exists() {
    return !!(await this.db.meta.get("vault"));
  }
  private auth() {
    if (!this.key || !this.header) throw Error("Vault is locked");
    return { key: this.key, header: this.header };
  }
  async create(pass: string) {
    const { header, key } = await newHeader(pass),
      catalog = emptyCatalog(),
      box = await encodeBox(
        key,
        header.vaultId,
        "catalog",
        "catalog",
        "",
        catalog,
      );
    await this.db.transaction("rw", this.db.meta, this.db.records, async () => {
      if (await this.db.meta.get("vault")) throw Error("Vault already exists");
      await this.db.meta.add(header);
      await this.db.records.add(box);
    });
    this.header = header;
    this.key = key;
    this.catalog = catalog;
    return catalog;
  }
  async unlock(pass: string) {
    const h = await this.db.meta.get("vault");
    if (!h) throw Error("No vault found");
    this.key = await unlockHeader(h, pass);
    this.header = h;
    try {
      return await this.refresh();
    } catch (e) {
      this.lock();
      throw e;
    }
  }
  lock() {
    this.key = null;
    this.header = null;
    this.catalog = null;
  }
  async refresh() {
    const { key, header } = this.auth();
    const snapshot = await this.db.transaction(
      "r",
      this.db.meta,
      this.db.records,
      async () => ({
        h: await this.db.meta.get("vault"),
        box: await this.db.records.get("catalog"),
      }),
    );
    if (!snapshot.h || snapshot.h.vaultId !== header.vaultId || !snapshot.box) {
      this.lock();
      throw Error("Vault was replaced. Unlock again.");
    }
    this.catalog = await decodeBox<Catalog>(key, header.vaultId, snapshot.box);
    this.header = snapshot.h;
    return this.catalog;
  }
  async read<T>(id: string) {
    const { key, header } = this.auth();
    const box = await this.db.records.get(id);
    return box ? decodeBox<T>(key, header.vaultId, box) : undefined;
  }
  private async commit(
    expected: number,
    boxes: Box[],
    remove: string[] = [],
    replaced: string[] = [],
  ) {
    const { header } = this.auth();
    const next = { ...header, revision: expected + 1 };
    await this.db.transaction(
      "rw",
      this.db.records,
      this.db.meta,
      this.db.lookup,
      async () => {
        const h = await this.db.meta.get("vault");
        if (h?.revision !== expected || h.vaultId !== header.vaultId)
          throw Error("Data changed in another window. Refresh and retry.");
        const changed = [...remove, ...replaced];
        if (changed.length)
          await this.db.lookup.where("id").anyOf(changed).delete();
        if (remove.length) await this.db.records.bulkDelete(remove);
        await this.db.records.bulkPut(boxes);
        const index = lookups(boxes);
        if (index.length) await this.db.lookup.bulkPut(index);
        await this.db.meta.put(next);
      },
    );
    this.header = next;
    this.channel?.postMessage({ revision: next.revision });
  }
  async changeCatalog(fn: (c: Catalog) => void, expectedRevision?: number) {
    const c = structuredClone(await this.refresh()),
      { key, header } = this.auth();
    if (expectedRevision !== undefined && header.revision !== expectedRevision)
      throw Error("Data changed; refresh and retry");
    fn(c);
    const box = await encodeBox(
      key,
      header.vaultId,
      "catalog",
      "catalog",
      "",
      c,
    );
    await this.commit(header.revision, [box]);
    this.catalog = c;
    return c;
  }
  async addAccount(
    item: Account,
    opening: number,
    negative: boolean,
    date: string,
  ) {
    const c = structuredClone(await this.refresh()),
      { key, header } = this.auth();
    if (c.accounts.some((a) => a.id === item.id))
      throw Error("Account already exists");
    c.accounts.push(item);
    const boxes = [
      await encodeBox(key, header.vaultId, "catalog", "catalog", "", c),
    ];
    if (opening > 0) {
      const e = makeEntry(
        {
          kind: "opening",
          date,
          amount: opening,
          account: item.id,
          target: negative ? "decrease" : "increase",
          category: "",
          note: "Opening balance",
        },
        c,
      );
      const m = monthOf(date),
        s = (await this.read<Summary>("s:" + m)) ?? blankSummary();
      apply(s, e, c);
      boxes.push(
        await encodeBox(
          key,
          header.vaultId,
          "e:" + e.id,
          "entry",
          date,
          e,
          refsForEntry(e),
        ),
        await encodeBox(key, header.vaultId, "s:" + m, "summary", m, s),
      );
    }
    await this.commit(header.revision, boxes);
    this.catalog = c;
    return c;
  }
  async saveBatch(drafts: Draft[]) {
    if (!drafts.length || drafts.length > 500)
      throw Error("Use batches of 1 to 500 rows");
    const c = await this.refresh(),
      { key, header } = this.auth(),
      entries = drafts.map((d) => {
        if (
          d.kind !== "expense" ||
          d.linked ||
          d.bill ||
          d.plan ||
          d.subscription ||
          d.insurance
        )
          throw Error("Batch supports unlinked expenses");
        return makeEntry(d, c);
      });
    const months = new Map<string, Summary>();
    for (const e of entries) {
      const m = monthOf(e.date);
      if (!months.has(m))
        months.set(m, (await this.read<Summary>("s:" + m)) ?? blankSummary());
      apply(months.get(m)!, e, c);
    }
    const boxes = await Promise.all([
      ...entries.map((e) =>
        encodeBox(
          key,
          header.vaultId,
          "e:" + e.id,
          "entry",
          e.date,
          e,
          refsForEntry(e),
        ),
      ),
      ...Array.from(months, ([m, s]) =>
        encodeBox(key, header.vaultId, "s:" + m, "summary", m, s),
      ),
    ]);
    await this.commit(header.revision, boxes);
    return entries;
  }
  async attach(entryId: string, file: File) {
    const { key, header } = this.auth();
    if (!(await this.read<Entry>("e:" + entryId)))
      throw Error("Save the transaction before attaching a receipt");
    if (
      !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(
        file.type,
      ) ||
      file.size === 0 ||
      file.size > 10 * 1024 * 1024
    )
      throw Error("Choose a PDF, PNG, JPEG or WebP file up to 10 MB");
    const list = await this.attachments(entryId);
    if (list.length >= 5) throw Error("Up to five receipts per transaction");
    const id = uid(),
      value: Attachment = {
        id,
        entryId,
        name: file.name.slice(0, 240),
        mime: file.type,
        data: b64(new Uint8Array(await file.arrayBuffer())),
        size: file.size,
      };
    await this.commit(header.revision, [
      await encodeBox(key, header.vaultId, "a:" + id, "attachment", "", value, [
        entryId,
      ]),
    ]);
    return { id, name: value.name, size: value.size };
  }
  async attachments(entryId: string) {
    const { key, header } = this.auth();
    const rows = (
      await this.db.records.where("refs").equals(entryId).toArray()
    ).filter((x) => x.kind === "attachment");
    return Promise.all(
      rows.map(async (r) => {
        const x = await decodeBox<Attachment>(key, header.vaultId, r);
        return { id: x.id, name: x.name, size: x.size };
      }),
    );
  }
  async attachmentFile(id: string) {
    const x = await this.read<Attachment>("a:" + id);
    if (!x) throw Error("Receipt no longer exists");
    return {
      name: x.name,
      blob: new Blob([bytes(x.data) as BlobPart], { type: x.mime }),
    };
  }
  async removeAttachment(id: string) {
    await this.refresh();
    const { header } = this.auth();
    if (!(await this.db.records.get("a:" + id)))
      throw Error("Receipt not found");
    await this.commit(header.revision, [], ["a:" + id]);
  }
  async recordRounding(billId: string) {
    const c = await this.refresh(),
      b = c.bills.find((x) => x.id === billId);
    if (!b) throw Error("Bill not found");
    if ((await this.related(billId)).some((e) => e.kind === "rounding"))
      throw Error("Rounding already recorded");
    const diff =
      b.amount - Math.max(0, -(await this.balanceAt(b.account, b.end)));
    if (
      !diff ||
      diff !== b.rounding ||
      b.amount % 100 !== 0 ||
      Math.abs(diff) >= 100
    )
      throw Error(
        "The ledger difference does not match confirmed issuer rounding",
      );
    return this.save({
      kind: "rounding",
      account: b.account,
      amount: Math.abs(diff),
      date: b.end,
      target: diff > 0 ? "decrease" : "increase",
      category: "",
      note: "Confirmed issuer bill rounding",
      bill: b.id,
    });
  }
  async recordValuation(v: Valuation) {
    const c = structuredClone(await this.refresh()),
      { key, header } = this.auth();
    if (
      !c.accounts.some(
        (a) =>
          a.id === v.account &&
          ["investment", "fd"].includes(a.type) &&
          !a.archived,
      )
    )
      throw Error("Choose an active investment account");
    if (c.valuations.some((x) => x.account === v.account && x.date > v.date))
      throw Error("Record a valuation on or after the latest valuation");
    const delta = add(v.amount, -(await this.balanceAt(v.account, v.date)));
    c.valuations.push(v);
    const boxes = [
      await encodeBox(key, header.vaultId, "catalog", "catalog", "", c),
    ];
    if (delta) {
      const e = makeEntry(
          {
            kind: "valuation",
            date: v.date,
            amount: Math.abs(delta),
            account: v.account,
            target: delta < 0 ? "decrease" : "increase",
            category: "",
            note: "Investment valuation",
          },
          c,
        ),
        m = monthOf(e.date),
        summary = (await this.read<Summary>("s:" + m)) ?? blankSummary();
      apply(summary, e, c);
      boxes.push(
        await encodeBox(key, header.vaultId, "e:" + e.id, "entry", e.date, e, [
          ...refsForEntry(e),
          v.id,
        ]),
        await encodeBox(key, header.vaultId, "s:" + m, "summary", m, summary),
      );
    }
    await this.commit(header.revision, boxes);
    this.catalog = c;
  }
  async balanceAt(account: string, date: string) {
    const rows = await this.summaries(),
      m = monthOf(date);
    let balance = rows
      .filter((x) => x.month < m)
      .reduce((n, x) => add(n, x.data.balance[account] ?? 0), 0);
    let cursor: Entry | undefined;
    while (true) {
      const batch = await this.page(500, cursor, m + "-01", date);
      for (const e of batch)
        for (const p of e.postings)
          if (p.account === account) balance = add(balance, p.amount);
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1];
    }
    return balance;
  }
  async save(d: Draft, existing?: { id: string; revision: number }) {
    const c = await this.refresh(),
      { key, header } = this.auth(),
      id = existing?.id ?? uid(),
      old = existing ? await this.read<Entry>("e:" + id) : undefined;
    if (existing && (!old || old.revision !== existing.revision))
      throw Error("Transaction was changed in another window");
    if (old?.kind === "rounding")
      throw Error(
        "Delete the rounding entry to reverse it, then reconcile the bill again",
      );
    if (
      old?.kind === "valuation" &&
      (await this.db.records.get("e:" + id))?.refs?.some((x) =>
        c.valuations.some((v) => v.id === x),
      )
    )
      throw Error("Record a new valuation to correct the value");
    if (old && (await this.related(id)).some((x) => x.linked === id))
      throw Error("Remove linked refunds before editing the original purchase");
    if (old && c.plans.some((p) => p.purchase === id))
      throw Error("Unlink the repayment plan before editing this purchase");
    if (d.kind === "rounding") {
      const b = c.bills.find((x) => x.id === d.bill);
      if (!b || (await this.related(b.id)).some((e) => e.kind === "rounding"))
        throw Error("Rounding already recorded or bill missing");
      const diff =
        b.amount - Math.max(0, -(await this.balanceAt(b.account, b.end)));
      if (
        diff !== b.rounding ||
        !diff ||
        Math.abs(diff) !== d.amount ||
        b.amount % 100 !== 0 ||
        Math.abs(diff) >= 100 ||
        d.date !== b.end ||
        d.target !== (diff > 0 ? "decrease" : "increase")
      )
        throw Error("Rounding no longer reconciles");
    }
    const e = makeEntry(d, c, id, (old?.revision ?? 0) + 1);
    if (e.kind === "loan-payment" && e.plan) {
      const plan = c.plans.find((p) => p.id === e.plan)!;
      const paid = (await this.related(plan.id))
        .filter((x) => x.kind === "loan-payment" && x.id !== id)
        .reduce((acc, x) => add(acc, x.draft?.principal ?? 0), 0);
      if (add(paid, d.principal ?? 0) > plan.principal)
        throw Error("Recorded principal exceeds repayment plan principal");
    }
    if (e.linked && e.kind === "refund") {
      const source = await this.read<Entry>("e:" + e.linked);
      if (!source || source.kind !== "expense")
        throw Error("Refund must refer to a purchase");
      const records = await this.related(source.id);
      const previous = records
        .filter(
          (x) => x.kind === "refund" && x.linked === source.id && x.id !== id,
        )
        .reduce(
          (n, x) =>
            add(
              n,
              x.allocations.reduce((a, b) => add(a, b.amount), 0),
            ),
          0,
        );
      if (
        add(previous, d.amount) >
        source.allocations.reduce((a, b) => add(a, b.amount), 0)
      )
        throw Error("Refunds exceed the original purchase");
      const keyOf = (a: Entry["allocations"][number]) =>
        JSON.stringify([a.category, a.person ?? "", a.trip ?? ""]);
      const allowed = new Map<string, number>();
      for (const a of source.allocations)
        allowed.set(keyOf(a), add(allowed.get(keyOf(a)) ?? 0, a.amount));
      for (const a of [
        ...records
          .filter(
            (x) => x.kind === "refund" && x.linked === source.id && x.id !== id,
          )
          .flatMap((x) => x.allocations),
        ...e.allocations,
      ]) {
        const k = keyOf(a),
          left = add(allowed.get(k) ?? 0, -a.amount);
        if (left < 0)
          throw Error(
            "Refund shares must match the original purchase and remaining amount",
          );
        allowed.set(k, left);
      }
    }
    const months = new Map<string, Summary>();
    for (const x of [old, e])
      if (x && !months.has(monthOf(x.date)))
        months.set(
          monthOf(x.date),
          (await this.read<Summary>("s:" + monthOf(x.date))) ?? blankSummary(),
        );
    if (old) apply(months.get(monthOf(old.date))!, old, c, -1);
    apply(months.get(monthOf(e.date))!, e, c);
    const boxes = await Promise.all([
      encodeBox(
        key,
        header.vaultId,
        "e:" + id,
        "entry",
        e.date,
        e,
        refsForEntry(e),
      ),
      ...Array.from(months, ([m, s]) =>
        encodeBox(key, header.vaultId, "s:" + m, "summary", m, s),
      ),
      ...(old
        ? [
            encodeBox(
              key,
              header.vaultId,
              "h:" + id + ":" + old.revision,
              "history",
              old.date,
              old,
            ),
          ]
        : []),
    ]);
    await this.commit(header.revision, boxes, [], old ? ["e:" + id] : []);
    return e;
  }
  async deleteEntry(id: string, revision: number) {
    const c = await this.refresh(),
      { key, header } = this.auth(),
      old = await this.read<Entry>("e:" + id);
    if (!old || old.revision !== revision)
      throw Error("Record changed; refresh first");
    if (
      old.kind === "valuation" &&
      (await this.db.records.get("e:" + id))?.refs?.some((x) =>
        c.valuations.some((v) => v.id === x),
      )
    )
      throw Error("Record a new valuation to correct the value");
    if ((await this.attachments(id)).length)
      throw Error("Remove attached receipts before deleting this transaction");
    if (
      (await this.related(id)).some((e) => e.linked === id) ||
      c.plans.some((p) => p.purchase === id)
    )
      throw Error("Remove linked refunds or plans first");
    const m = monthOf(old.date),
      s = (await this.read<Summary>("s:" + m)) ?? blankSummary();
    apply(s, old, c, -1);
    await this.commit(
      header.revision,
      [
        await encodeBox(key, header.vaultId, "s:" + m, "summary", m, s),
        await encodeBox(
          key,
          header.vaultId,
          "h:" + id + ":" + old.revision,
          "history",
          old.date,
          old,
        ),
      ],
      ["e:" + id],
    );
  }
  async page(
    limit = 50,
    after?: { date: string; id: string },
    from = "0000-00-00",
    to = "9999-99-99",
    ref?: string,
  ) {
    const { key, header } = this.auth();
    if (ref) {
      const matches = await this.db.lookup
        .where("[ref+date+id]")
        .between(
          [ref, from, Dexie.minKey],
          after ? [ref, after.date, "e:" + after.id] : [ref, to, Dexie.maxKey],
          true,
          !after,
        )
        .reverse()
        .limit(limit)
        .toArray();
      const boxes = await this.db.records.bulkGet(matches.map((x) => x.id));
      return Promise.all(
        boxes.map((b) => {
          if (!b) throw Error("Missing indexed record");
          return decodeBox<Entry>(key, header.vaultId, b);
        }),
      );
    }
    const upper = after
      ? ["entry", after.date, "e:" + after.id]
      : ["entry", to, Dexie.maxKey];
    const rows = await this.db.records
      .where("[kind+date+id]")
      .between(["entry", from, Dexie.minKey], upper, true, !after)
      .reverse()
      .limit(limit)
      .toArray();
    return Promise.all(
      rows.map((r) => decodeBox<Entry>(key, header.vaultId, r)),
    );
  }
  async listAll(from = "0000-00-00", to = "9999-99-99") {
    let items: Entry[] = [],
      after: { date: string; id: string } | undefined;
    while (true) {
      const p = await this.page(500, after, from, to);
      items.push(...p);
      if (p.length < 500) break;
      after = p[p.length - 1];
    }
    return items;
  }
  async related(id: string) {
    const { key, header } = this.auth();
    const rows = await this.db.records.where("refs").equals(id).toArray();
    return Promise.all(
      rows
        .filter((r) => r.kind === "entry")
        .map((r) => decodeBox<Entry>(key, header.vaultId, r)),
    );
  }
  async summaries() {
    const { key, header } = this.auth(),
      rows = await this.db.records.where("kind").equals("summary").toArray();
    return Promise.all(
      rows.map(async (b) => ({
        month: b.date,
        data: await decodeBox<Summary>(key, header.vaultId, b),
      })),
    );
  }
  async totals() {
    return (await this.summaries()).reduce(
      (s, r) => mergeSummary(s, r.data),
      blankSummary(),
    );
  }
  async export() {
    const { header, key } = this.auth();
    const data = await this.db.transaction(
      "r",
      this.db.meta,
      this.db.records,
      async () => ({
        header: await this.db.meta.get("vault"),
        records: await this.db.records.toArray(),
      }),
    );
    if (data.header?.vaultId !== header.vaultId) throw Error("Vault changed");
    const index = await manifest(data.records);
    const integrity = await seal(
      key,
      enc.encode(
        JSON.stringify([data.header.revision, data.records.length, index]),
      ),
      "Spendfolio backup 1:" + header.vaultId,
    );
    return JSON.stringify({
      format: "spendfolio-encrypted",
      version: 1,
      ...data,
      integrity,
    });
  }
  async restore(data: string, pass: string) {
    const before = await this.db.meta.get("vault");
    const value = JSON.parse(data);
    if (
      value.format !== "spendfolio-encrypted" ||
      value.version !== 1 ||
      !Array.isArray(value.records) ||
      value.records.length > 3000000
    )
      throw Error("Invalid backup");
    const h = value.header as Header,
      k = await unlockHeader(h, pass),
      records = value.records as Box[];
    if (!value.integrity) throw Error("Missing backup integrity check");
    const verified = dec.decode(
      await unseal(
        k,
        value.integrity.iv,
        value.integrity.cipher,
        "Spendfolio backup 1:" + h.vaultId,
      ),
    );
    if (
      verified !==
      JSON.stringify([h.revision, records.length, await manifest(records)])
    )
      throw Error("Backup is incomplete or damaged");
    const catBox = records.find(
      (r) => r.id === "catalog" && r.kind === "catalog",
    );
    if (!catBox) throw Error("Missing catalog");
    const catalog = await decodeBox<Catalog>(k, h.vaultId, catBox);
    for (const field of Object.keys(emptyCatalog()) as (keyof Catalog)[])
      if (!Array.isArray(catalog[field])) throw Error("Invalid catalog");
    const seen = new Set<string>(),
      summaries = new Map<string, Summary>();
    const canonical: Box[] = [];
    for (let i = 0; i < records.length; i += 200) {
      await Promise.all(
        records.slice(i, i + 200).map(async (r) => {
          if (seen.has(r.id)) throw Error("Duplicate record ID");
          seen.add(r.id);
          const decoded = await decodeBox<unknown>(k, h.vaultId, r);
          if (r.kind === "entry") {
            const e = decoded as Entry;
            if (r.id !== "e:" + e.id || r.date !== e.date)
              throw Error("Invalid entry key");
            validateEntry(e, catalog);
            if (!e.draft) throw Error("Journal source is missing");
            const rebuilt = makeEntry(
              e.draft,
              {
                ...catalog,
                accounts: catalog.accounts.map((a) => ({
                  ...a,
                  archived: false,
                })),
              },
              e.id,
              e.revision,
            );
            if (
              JSON.stringify(rebuilt.postings) !== JSON.stringify(e.postings) ||
              JSON.stringify(rebuilt.allocations) !==
                JSON.stringify(e.allocations) ||
              rebuilt.kind !== e.kind ||
              rebuilt.date !== e.date
            )
              throw Error("Journal source does not match postings");
            const m = monthOf(e.date);
            if (!summaries.has(m)) summaries.set(m, blankSummary());
            apply(summaries.get(m)!, e, catalog);
          }
          if (r.kind !== "summary") canonical.push(r);
        }),
      );
    }
    const newBoxes = await Promise.all(
      [...summaries].map(([m, s]) =>
        encodeBox(k, h.vaultId, "s:" + m, "summary", m, s),
      ),
    );
    await this.db.transaction(
      "rw",
      this.db.meta,
      this.db.records,
      this.db.lookup,
      async () => {
        const current = await this.db.meta.get("vault");
        if (
          current?.vaultId !== before?.vaultId ||
          current?.revision !== before?.revision
        )
          throw Error(
            "Vault changed while restoring. Export the latest data and retry.",
          );
        await this.db.records.clear();
        await this.db.lookup.clear();
        await this.db.records.bulkPut([...canonical, ...newBoxes]);
        const index = lookups(canonical);
        if (index.length) await this.db.lookup.bulkPut(index);
        const next = {
          ...h,
          revision: Math.max(h.revision, before?.revision ?? 0) + 1,
        };
        await this.db.meta.put(next);
      },
    );
    this.key = k;
    this.header = {
      ...h,
      revision: Math.max(h.revision, before?.revision ?? 0) + 1,
    };
    this.catalog = catalog;
    this.channel?.postMessage({ replaced: true });
    return catalog;
  }
}
export const vault = new Vault();
