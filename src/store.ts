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
type ByteValue = string | Uint8Array;
export type Box = {
  id: string;
  kind:
    | "catalog"
    | "catalog-item"
    | "entry"
    | "summary"
    | "history"
    | "attachment"
    | "attachment-data"
    | "operation";
  date: string;
  iv: ByteValue;
  cipher: ByteValue;
  refs?: string[];
  links?: string[];
};
export type Attachment = {
  id: string;
  entryId: string;
  name: string;
  mime: string;
  /** Only legacy receipts store Base64 here. */
  data?: string;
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
    // The new relationship index already handles prefixed references. Keep
    // only unprefixed links in the multi-entry index for direct relationships.
    this.version(2)
      .stores({
        meta: "id",
        records: "id,kind,[kind+date+id],*links",
        lookup: "[ref+date+id],id",
      })
      .upgrade((tx) =>
        tx
          .table<Box>("records")
          .toCollection()
          .modify((box) => {
            Object.assign(box, storedBox(box));
          }),
      );
  }
}
const enc = new TextEncoder(),
  dec = new TextDecoder();
const b64 = (x: Uint8Array) => {
  const native = (x as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(x);
  let s = "";
  for (let i = 0; i < x.length; i += 8192)
    s += String.fromCharCode(...x.subarray(i, i + 8192));
  return btoa(s);
};
const bytes = (s: ByteValue): Uint8Array => {
  if (typeof s !== "string") return s;
  const native = (
    Uint8Array as typeof Uint8Array & {
      fromBase64?: (value: string) => Uint8Array;
    }
  ).fromBase64;
  if (typeof native === "function") return native.call(Uint8Array, s);
  return Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
};
const base64 = (x: ByteValue) => (typeof x === "string" ? x : b64(x));
function storedBox(box: Box): Box {
  return {
    ...box,
    iv: bytes(box.iv),
    cipher: bytes(box.cipher),
    links: (box.refs ?? []).filter((r) => !r.includes(":")),
  };
}
function portableBox(box: Box) {
  const { links: _links, ...rest } = box;
  return { ...rest, iv: base64(box.iv), cipher: base64(box.cipher) };
}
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
  return { iv, cipher: new Uint8Array(v) };
}
async function unseal(
  key: CryptoKey,
  iv: ByteValue,
  cipher: ByteValue,
  aad: string,
) {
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
  return storedBox({
    ...h,
    ...(await seal(key, enc.encode(JSON.stringify(value)), aad(h, vault))),
  });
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
      iv: b64(wrap.iv),
      wrapped: b64(wrap.cipher),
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
                      base64(r.iv),
                      base64(r.cipher),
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

// V3 uses bounded record batches and authenticated order. Portable v1/v2 JSON
// backups retain their original manifest algorithm for existing users.
const STREAM_FORMAT = "spendfolio-encrypted-stream";
const GROUPED_MANIFEST = "grouped-lines-v1";
const hashText = async (value: string) =>
  b64(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))));
class StreamManifest {
  private groups: string[] = [];
  private pending: string[] = [];
  count = 0;
  constructor(private readonly grouped = false) {}
  async append(lines: string[]) {
    if (!lines.length) return;
    // A group boundary is deterministic: at most 128 records or about 2 MiB
    // of line text. Raw lines cannot contain an unescaped newline. One digest
    // per group avoids a WebCrypto call for every small ledger record.
    if (this.grouped) {
      this.groups.push(await hashText(lines.join("\n")));
      this.count += lines.length;
      return;
    }
    const hashes = await Promise.all(lines.map(hashText));
    for (const hash of hashes) {
      this.pending.push(hash);
      this.count++;
      if (this.pending.length === 128) {
        this.groups.push(await hashText(this.pending.join("")));
        this.pending = [];
      }
    }
  }
  async finish() {
    if (this.pending.length) {
      this.groups.push(await hashText(this.pending.join("")));
      this.pending = [];
    }
    return hashText(this.groups.join(""));
  }
}
async function* backupLines(blob: Blob) {
  const reader = blob.stream().getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let start = 0,
        end: number;
      while ((end = pending.indexOf("\n", start)) !== -1) {
        const line = pending.slice(start, end);
        if (line.length > 24 * 1024 * 1024 || !line.length)
          throw Error("Invalid backup record");
        yield line;
        start = end + 1;
      }
      pending = pending.slice(start);
      if (pending.length > 24 * 1024 * 1024)
        throw Error("Backup record too large");
      if (done) break;
    }
    if (pending) yield pending;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
type ParsedBackup = {
  header: Header;
  records: Box[];
  integrity: { iv: string; cipher: string };
  index: string;
  version: number;
};
async function parseBackup(input: string | Blob): Promise<ParsedBackup> {
  const blob = typeof input === "string" ? new Blob([input]) : input;
  const prefix = await blob.slice(0, 256).text();
  if (prefix.startsWith('{"format":"' + STREAM_FORMAT + '",')) {
    const records: Box[] = [];
    let manifest: StreamManifest | undefined;
    let head:
      | { format: string; version: number; header: Header; manifest?: string }
      | undefined;
    let integrity: ParsedBackup["integrity"] | undefined;
    let lines: string[] = [],
      length = 0;
    for await (const line of backupLines(blob)) {
      if (!head) {
        head = JSON.parse(line);
        if (
          head?.format !== STREAM_FORMAT ||
          head.version !== 3 ||
          !head.header ||
          (head.manifest !== undefined && head.manifest !== GROUPED_MANIFEST)
        )
          throw Error("Invalid backup header");
        manifest = new StreamManifest(head.manifest === GROUPED_MANIFEST);
        continue;
      }
      if (integrity) throw Error("Unexpected data after backup footer");
      const row = JSON.parse(line);
      if (row.integrity) {
        integrity = row.integrity;
        continue;
      }
      if (
        typeof row.id !== "string" ||
        typeof row.iv !== "string" ||
        typeof row.cipher !== "string" ||
        records.length >= 3000000
      )
        throw Error("Invalid backup record");
      const box = storedBox(row);
      if (records.length && records.at(-1)!.id >= box.id)
        throw Error("Backup records are not uniquely ordered");
      records.push(box);
      lines.push(line);
      length += line.length;
      if (lines.length >= 128 || length >= 2 * 1024 * 1024) {
        await manifest!.append(lines);
        lines = [];
        length = 0;
      }
    }
    if (!head || !integrity || !manifest) throw Error("Incomplete backup");
    await manifest.append(lines);
    return {
      header: head.header,
      records,
      integrity,
      index: await manifest.finish(),
      version: 3,
    };
  }
  const value = JSON.parse(
    typeof input === "string" ? input : await input.text(),
  );
  if (
    value.format !== "spendfolio-encrypted" ||
    ![1, 2].includes(value.version) ||
    !Array.isArray(value.records) ||
    value.records.length > 3000000 ||
    !value.integrity
  )
    throw Error("Invalid backup");
  return { ...value, index: await manifest(value.records) };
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
// Keep frequently used, small configuration in one record. Growing financial
// collections are independently authenticated; their ordering is preserved.
const partitionedCollections = [
  "bills",
  "plans",
  "subscriptions",
  "insurance",
  "valuations",
  "budgets",
  "rewards",
] as const;
type Partition = (typeof partitionedCollections)[number];
type CatalogPart = {
  type: Partition;
  order: number;
  item: Catalog[Partition][number];
};
type CatalogBase = { layout: 2; base: Catalog };
const partKey = (type: Partition, id: string) => "c:" + type + ":" + id;
const partRows = (c: Catalog) =>
  partitionedCollections.flatMap((type) =>
    c[type].map((item, order): CatalogPart => ({ type, order, item })),
  );
function baseOf(c: Catalog): CatalogBase {
  return {
    layout: 2,
    base: {
      ...c,
      bills: [],
      plans: [],
      subscriptions: [],
      insurance: [],
      valuations: [],
      budgets: [],
      rewards: [],
    },
  };
}
async function unpackCatalog(
  key: CryptoKey,
  vault: string,
  box: Box,
  parts: Box[],
) {
  const stored = await decodeBox<Catalog | CatalogBase>(key, vault, box);
  const partitioned = "layout" in stored && stored.layout === 2;
  const catalog = partitioned
    ? (stored as CatalogBase).base
    : (stored as Catalog);
  for (const field of Object.keys(emptyCatalog()) as (keyof Catalog)[])
    if (!Array.isArray(catalog[field])) throw Error("Invalid catalog");
  if (!partitioned && parts.length) throw Error("Invalid catalog layout");
  // Decrypt in bounded batches; retain only small catalog records, never journal rows.
  const decoded: CatalogPart[] = [];
  for (let i = 0; i < parts.length; i += 100) {
    decoded.push(
      ...(await Promise.all(
        parts.slice(i, i + 100).map(async (part) => {
          const value = await decodeBox<CatalogPart>(key, vault, part);
          if (
            !partitionedCollections.includes(value.type) ||
            part.date !== value.type ||
            part.id !== partKey(value.type, value.item?.id) ||
            !Number.isSafeInteger(value.order) ||
            value.order < 0
          )
            throw Error("Invalid catalog item");
          return value;
        }),
      )),
    );
  }
  for (const type of partitionedCollections) {
    if (!partitioned) continue;
    if (catalog[type].length) throw Error("Duplicate catalog storage");
    const rows = decoded
      .filter((x) => x.type === type)
      .sort((a, b) => a.order - b.order);
    if (rows.some((x, i) => x.order !== i))
      throw Error("Invalid catalog order");
    (catalog[type] as CatalogPart["item"][]).push(...rows.map((x) => x.item));
  }
  return { catalog, partitioned };
}
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
function operationId(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw Error("Invalid operation ID");
  return id;
}
type Projection<T> = { revision: number; vaultId: string; value: T };
const matchProjection = (p: Projection<unknown> | null, h: Header) =>
  p?.revision === h.revision && p.vaultId === h.vaultId;
const latestFirst = (a: Entry, b: Entry) =>
  a.date < b.date
    ? 1
    : a.date > b.date
      ? -1
      : a.id < b.id
        ? 1
        : a.id > b.id
          ? -1
          : 0;
function quotaError(e: unknown): never {
  const cause = e as {
    name?: string;
    inner?: { name?: string };
    message?: string;
  };
  if (
    cause?.name === "QuotaExceededError" ||
    cause?.inner?.name === "QuotaExceededError" ||
    /quota exceeded|quotaexceeded/i.test(cause?.message ?? "")
  )
    throw Error(
      "Not enough browser storage. No changes were committed. Back up your vault and free device space or remove unneeded receipts before retrying.",
    );
  throw e;
}
export class Vault {
  db: SpendDB;
  key: CryptoKey | null = null;
  header: Header | null = null;
  catalog: Catalog | null = null;
  private catalogRevision = -1;
  private partitionedCatalog = false;
  private summaryCache: Projection<{ month: string; data: Summary }[]> | null =
    null;
  private firstPageCache: Projection<Entry[]> | null = null;
  private generation = 0;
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
    const generation = this.generation;
    const { header, key } = await newHeader(pass),
      catalog = emptyCatalog(),
      box = await encodeBox(
        key,
        header.vaultId,
        "catalog",
        "catalog",
        "",
        baseOf(catalog),
      );
    await this.db.transaction("rw", this.db.meta, this.db.records, async () => {
      if (generation !== this.generation) throw Error("Vault is locked");
      if (await this.db.meta.get("vault")) throw Error("Vault already exists");
      await this.db.meta.add(header);
      await this.db.records.add(box);
    });
    if (generation !== this.generation) throw Error("Vault is locked");
    this.header = header;
    this.key = key;
    this.catalog = catalog;
    this.catalogRevision = header.revision;
    this.partitionedCatalog = true;
    return catalog;
  }
  async unlock(pass: string) {
    const generation = this.generation;
    const h = await this.db.meta.get("vault");
    if (!h) throw Error("No vault found");
    const key = await unlockHeader(h, pass);
    if (generation !== this.generation) throw Error("Vault is locked");
    this.key = key;
    this.header = h;
    try {
      return await this.refresh();
    } catch (e) {
      this.lock();
      throw e;
    }
  }
  lock() {
    this.generation++;
    this.key = null;
    this.header = null;
    this.catalog = null;
    this.catalogRevision = -1;
    this.partitionedCatalog = false;
    this.summaryCache = null;
    this.firstPageCache = null;
  }
  async refresh(): Promise<Catalog> {
    const { key, header } = this.auth();
    const generation = this.generation;
    const snapshot = await this.db.transaction(
      "r",
      this.db.meta,
      this.db.records,
      async () => {
        const h = await this.db.meta.get("vault");
        if (
          h?.vaultId === header.vaultId &&
          this.catalog &&
          h.revision === this.catalogRevision
        )
          return { h, cached: this.catalog };
        return {
          h,
          box: await this.db.records.get("catalog"),
          parts: await this.db.records
            .where("kind")
            .equals("catalog-item")
            .toArray(),
        };
      },
    );
    if (generation !== this.generation || this.key !== key)
      throw Error("Vault is locked");
    if (!snapshot.h || snapshot.h.vaultId !== header.vaultId) {
      this.lock();
      throw Error("Vault was replaced. Unlock again.");
    }
    if (snapshot.cached) {
      if (this.header!.revision > snapshot.h.revision) return this.refresh();
      this.header = snapshot.h;
      return snapshot.cached;
    }
    if (!snapshot.box) throw Error("Catalog missing from vault");
    const decoded = await unpackCatalog(
      key,
      header.vaultId,
      snapshot.box,
      snapshot.parts ?? [],
    );
    if (generation !== this.generation || this.key !== key)
      throw Error("Vault is locked");
    if (this.header!.revision > snapshot.h.revision) return this.refresh();
    this.catalog = decoded.catalog;
    this.catalogRevision = snapshot.h.revision;
    this.partitionedCatalog = decoded.partitioned;
    this.header = snapshot.h;
    return decoded.catalog;
  }
  private async packCatalog(
    old: Catalog,
    next: Catalog,
    key: CryptoKey,
    header: Header,
  ) {
    if (this.key !== key) throw Error("Vault session changed");
    const before = this.partitionedCatalog
      ? new Map(partRows(old).map((r) => [partKey(r.type, r.item.id), r]))
      : new Map<string, CatalogPart>();
    const rows = partRows(next);
    const after = new Set(rows.map((r) => partKey(r.type, r.item.id)));
    if (after.size !== rows.length) throw Error("Duplicate catalog item");
    const boxes: Box[] = [];
    const base = baseOf(next);
    if (
      !this.partitionedCatalog ||
      JSON.stringify(base) !== JSON.stringify(baseOf(old))
    )
      boxes.push(
        await encodeBox(key, header.vaultId, "catalog", "catalog", "", base),
      );
    for (const row of rows) {
      const id = partKey(row.type, row.item.id);
      if (JSON.stringify(before.get(id)) !== JSON.stringify(row))
        boxes.push(
          await encodeBox(
            key,
            header.vaultId,
            id,
            "catalog-item",
            row.type,
            row,
          ),
        );
    }
    return { boxes, remove: [...before.keys()].filter((id) => !after.has(id)) };
  }
  async read<T>(id: string) {
    const { key, header } = this.auth();
    const box = await this.db.records.get(id);
    const value = box
      ? await decodeBox<T>(key, header.vaultId, box)
      : undefined;
    if (this.key !== key) throw Error("Vault is locked");
    return value;
  }
  private async commit(
    header: Header,
    key: CryptoKey,
    boxes: Box[],
    remove: string[] = [],
    replaced: string[] = [],
    catalog?: Catalog,
  ) {
    if (this.key !== key || this.header?.vaultId !== header.vaultId)
      throw Error("Vault session changed");
    const expected = header.revision;
    const generation = this.generation;
    const next = { ...header, revision: expected + 1 };
    // Warm projections are updated using only changed records. Decode before
    // committing, so a cache failure cannot turn a successful write into a retry.
    const summaryCache = matchProjection(this.summaryCache, {
      ...header,
      revision: expected,
    })
      ? this.summaryCache
      : null;
    const firstCache = matchProjection(this.firstPageCache, {
      ...header,
      revision: expected,
    })
      ? this.firstPageCache
      : null;
    const summaries = summaryCache
      ? new Map(summaryCache.value.map((r) => [r.month, r.data]))
      : null;
    if (summaries) {
      for (const id of remove)
        if (id.startsWith("s:")) summaries.delete(id.slice(2));
      for (const box of boxes)
        if (box.kind === "summary")
          summaries.set(
            box.date,
            await decodeBox<Summary>(key, header.vaultId, box),
          );
    }
    const invalidatesPage = [...remove, ...replaced].some((id) =>
      id.startsWith("e:"),
    );
    const firstEntries =
      firstCache && !invalidatesPage ? [...firstCache.value] : null;
    if (firstEntries) {
      for (const box of boxes)
        if (box.kind === "entry")
          firstEntries.push(await decodeBox<Entry>(key, header.vaultId, box));
      firstEntries.sort(latestFirst);
    }
    try {
      await this.db.transaction(
        "rw",
        this.db.records,
        this.db.meta,
        this.db.lookup,
        async () => {
          const h = await this.db.meta.get("vault");
          if (this.generation !== generation || this.key !== key)
            throw Error("Vault is locked");
          if (h?.revision !== expected || h.vaultId !== header.vaultId)
            throw Error("Data changed in another window. Refresh and retry.");
          const changed = [...remove, ...replaced];
          if (changed.length)
            await this.db.lookup.where("id").anyOf(changed).delete();
          if (remove.length) await this.db.records.bulkDelete(remove);
          if (boxes.length) await this.db.records.bulkPut(boxes);
          const index = lookups(boxes);
          if (index.length) await this.db.lookup.bulkPut(index);
          await this.db.meta.put(next);
        },
      );
    } catch (e) {
      quotaError(e);
    }
    // A commit that completed just before lock remains durable, but must not
    // resurrect decrypted state or expose it in the next session.
    if (
      generation === this.generation &&
      this.key === key &&
      this.header!.revision <= next.revision
    ) {
      this.header = next;
      if (catalog) {
        this.catalog = catalog;
        this.catalogRevision = next.revision;
        this.partitionedCatalog = true;
      } else if (this.catalogRevision === expected)
        this.catalogRevision = next.revision;
      this.summaryCache = summaries
        ? {
            vaultId: next.vaultId,
            revision: next.revision,
            value: [...summaries].map(([month, data]) => ({ month, data })),
          }
        : null;
      this.firstPageCache = firstEntries
        ? {
            vaultId: next.vaultId,
            revision: next.revision,
            value: firstEntries.slice(0, 50),
          }
        : null;
    }
    try {
      this.channel?.postMessage({ revision: next.revision });
    } catch {
      /* notification is not the commit */
    }
  }
  async changeCatalog(fn: (c: Catalog) => void, expectedRevision?: number) {
    const old = await this.refresh(),
      c = structuredClone(old),
      { key, header } = this.auth();
    if (expectedRevision !== undefined && header.revision !== expectedRevision)
      throw Error("Data changed; refresh and retry");
    fn(c);
    const { boxes, remove } = await this.packCatalog(old, c, key, header);
    await this.commit(header, key, boxes, remove, [], c);
    return c;
  }
  async addAccount(
    item: Account,
    opening: number,
    negative: boolean,
    date: string,
  ) {
    const old = await this.refresh(),
      c = structuredClone(old),
      { key, header } = this.auth();
    if (c.accounts.some((a) => a.id === item.id))
      throw Error("Account already exists");
    c.accounts.push(item);
    const { boxes, remove } = await this.packCatalog(old, c, key, header);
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
    await this.commit(header, key, boxes, remove, [], c);
    return c;
  }
  async saveBatch(drafts: Draft[], op?: string) {
    if (!drafts.length || drafts.length > 500)
      throw Error("Use batches of 1 to 500 rows");
    const c = await this.refresh(),
      { key, header } = this.auth();
    const batchId = op ? "op:" + operationId(op) : undefined;
    const fingerprint = op
      ? b64(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              enc.encode(canonical(drafts)),
            ),
          ),
        )
      : undefined;
    if (batchId) {
      const prior = await this.read<{ fingerprint: string; ids: string[] }>(
        batchId,
      );
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          throw Error(
            "This batch operation was already used for different transactions.",
          );
        return Promise.all(
          prior.ids.map(async (id) => {
            const past = await this.entryAtRevision(id, 1);
            if (!past) throw Error("Committed batch revision is missing");
            return past;
          }),
        );
      }
    }
    const entries = drafts.map((d) => {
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
    if (batchId)
      boxes.push(
        await encodeBox(key, header.vaultId, batchId, "operation", "", {
          fingerprint,
          ids: entries.map((e) => e.id),
        }),
      );
    await this.commit(header, key, boxes);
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
        size: file.size,
      };
    const payload = {
      id: "a-data:" + id,
      kind: "attachment-data" as const,
      date: "",
    };
    await this.commit(header, key, [
      await encodeBox(key, header.vaultId, "a:" + id, "attachment", "", value, [
        entryId,
      ]),
      storedBox({
        ...payload,
        ...(await seal(
          key,
          new Uint8Array(await file.arrayBuffer()),
          aad(payload, header.vaultId),
        )),
      }),
    ]);
    return { id, name: value.name, size: value.size };
  }
  async attachments(entryId: string) {
    const { key, header } = this.auth();
    const rows = (
      await this.db.records.where("links").equals(entryId).toArray()
    ).filter((x) => x.kind === "attachment");
    const result = await Promise.all(
      rows.map(async (r) => {
        const x = await decodeBox<Attachment>(key, header.vaultId, r);
        return { id: x.id, name: x.name, size: x.size };
      }),
    );
    if (this.key !== key) throw Error("Vault is locked");
    return result;
  }
  async attachmentFile(id: string) {
    const { key, header } = this.auth();
    const [meta, payload] = await this.db.transaction(
      "r",
      this.db.records,
      async () => this.db.records.bulkGet(["a:" + id, "a-data:" + id]),
    );
    if (!meta) throw Error("Receipt no longer exists");
    const x = await decodeBox<Attachment>(key, header.vaultId, meta);
    const content =
      x.data !== undefined
        ? bytes(x.data)
        : payload
          ? await unseal(
              key,
              payload.iv,
              payload.cipher,
              aad(payload, header.vaultId),
            )
          : undefined;
    if (this.key !== key) throw Error("Vault is locked");
    if (!content || content.byteLength !== x.size)
      throw Error("Receipt is damaged");
    return {
      name: x.name,
      blob: new Blob([content as BlobPart], { type: x.mime }),
    };
  }
  async removeAttachment(id: string) {
    await this.refresh();
    const { key, header } = this.auth();
    if (!(await this.db.records.get("a:" + id)))
      throw Error("Receipt not found");
    await this.commit(header, key, [], ["a:" + id, "a-data:" + id]);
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
    const old = await this.refresh(),
      c = structuredClone(old),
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
    const { boxes, remove } = await this.packCatalog(old, c, key, header);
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
    await this.commit(header, key, boxes, remove, [], c);
  }
  async balanceAt(account: string, date: string) {
    const rows = await this.summaries(),
      m = monthOf(date);
    let balance = rows
      .filter((x) => x.month < m)
      .reduce((n, x) => add(n, x.data.balance[account] ?? 0), 0);
    let cursor: Entry | undefined;
    while (true) {
      const batch = await this.page(
        500,
        cursor,
        m + "-01",
        date,
        "account:" + account,
      );
      for (const e of batch)
        for (const p of e.postings)
          if (p.account === account) balance = add(balance, p.amount);
      if (batch.length < 500) break;
      cursor = batch[batch.length - 1];
    }
    return balance;
  }
  private async entryAtRevision(id: string, revision: number) {
    const current = await this.read<Entry>("e:" + id);
    if (current?.revision === revision) return current;
    return this.read<Entry>("h:" + id + ":" + revision);
  }
  async save(
    d: Draft,
    existing?: { id: string; revision: number },
    op?: string,
  ) {
    const c = await this.refresh(),
      { key, header } = this.auth(),
      id = existing?.id ?? (op ? operationId(op) : uid()),
      old = existing ? await this.read<Entry>("e:" + id) : undefined;
    if (op) {
      operationId(op);
      const prior = await this.entryAtRevision(
        id,
        (existing?.revision ?? 0) + 1,
      );
      if (prior?.operationId === op) {
        if (canonical(prior.draft) !== canonical(d))
          throw Error(
            "This operation was already used for a different transaction.",
          );
        return prior;
      }
      if (!existing && (prior || (await this.read<Entry>("e:" + id))))
        throw Error("Transaction operation ID already exists.");
    }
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
    const e: Entry = makeEntry(d, c, id, (old?.revision ?? 0) + 1);
    if (op) e.operationId = op;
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
    await this.commit(header, key, boxes, [], old ? ["e:" + id] : []);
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
      header,
      key,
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
    const cacheable =
      !ref &&
      !after &&
      limit === 50 &&
      from === "0000-00-00" &&
      to === "9999-99-99";
    const { h, rows, cached } = await this.db.transaction(
      "r",
      this.db.meta,
      this.db.records,
      this.db.lookup,
      async () => {
        const h = await this.db.meta.get("vault");
        if (!h || h.vaultId !== header.vaultId)
          throw Error("Vault was replaced");
        if (cacheable && matchProjection(this.firstPageCache, h))
          return {
            h,
            cached: this.firstPageCache!.value,
            rows: [] as (Box | undefined)[],
          };
        if (ref) {
          const matches = await this.db.lookup
            .where("[ref+date+id]")
            .between(
              [ref, from, Dexie.minKey],
              after
                ? [ref, after.date, "e:" + after.id]
                : [ref, to, Dexie.maxKey],
              true,
              !after,
            )
            .reverse()
            .limit(limit)
            .toArray();
          return {
            h,
            rows: await this.db.records.bulkGet(matches.map((x) => x.id)),
            cached: null,
          };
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
        return { h, rows, cached: null };
      },
    );
    if (this.key !== key) throw Error("Vault is locked");
    if (cached) return structuredClone(cached);
    const entries = await Promise.all(
      rows.map((r) => {
        if (!r) throw Error("Missing indexed record");
        return decodeBox<Entry>(key, header.vaultId, r);
      }),
    );
    if (this.key !== key) throw Error("Vault is locked");
    if (
      cacheable &&
      (!this.firstPageCache || this.firstPageCache.revision <= h.revision)
    )
      this.firstPageCache = {
        vaultId: h.vaultId,
        revision: h.revision,
        value: structuredClone(entries),
      };
    return entries;
  }
  async countByRef(ref: string, from: string, to: string) {
    this.auth();
    return this.db.lookup
      .where("[ref+date+id]")
      .between([ref, from, Dexie.minKey], [ref, to, Dexie.maxKey], true, true)
      .count();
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
    const rows = await this.db.records.where("links").equals(id).toArray();
    const result = await Promise.all(
      rows
        .filter((r) => r.kind === "entry")
        .map((r) => decodeBox<Entry>(key, header.vaultId, r)),
    );
    if (this.key !== key) throw Error("Vault is locked");
    return result;
  }
  async summaries() {
    const { key, header } = this.auth();
    const { h, rows, cached } = await this.db.transaction(
      "r",
      this.db.meta,
      this.db.records,
      async () => {
        const h = await this.db.meta.get("vault");
        if (!h || h.vaultId !== header.vaultId)
          throw Error("Vault was replaced");
        if (matchProjection(this.summaryCache, h))
          return { h, rows: [] as Box[], cached: this.summaryCache!.value };
        return {
          h,
          rows: await this.db.records.where("kind").equals("summary").toArray(),
          cached: null,
        };
      },
    );
    if (this.key !== key) throw Error("Vault is locked");
    if (cached) return structuredClone(cached);
    const result = await Promise.all(
      rows.map(async (b) => ({
        month: b.date,
        data: await decodeBox<Summary>(key, header.vaultId, b),
      })),
    );
    if (this.key !== key) throw Error("Vault is locked");
    if (!this.summaryCache || this.summaryCache.revision <= h.revision)
      this.summaryCache = {
        vaultId: h.vaultId,
        revision: h.revision,
        value: structuredClone(result),
      };
    return result;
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
      version: 2,
      header: data.header,
      records: data.records.map(portableBox),
      integrity: { iv: b64(integrity.iv), cipher: b64(integrity.cipher) },
    });
  }
  async exportFile(): Promise<Blob> {
    const { header, key } = this.auth();
    const captured = await this.db.meta.get("vault");
    if (!captured || captured.vaultId !== header.vaultId || this.key !== key)
      throw Error("Vault changed");
    const chunks: BlobPart[] = [
      JSON.stringify({
        format: STREAM_FORMAT,
        version: 3,
        manifest: GROUPED_MANIFEST,
        header: captured,
      }) + "\n",
    ];
    const manifest = new StreamManifest(true);
    let cursor: string | undefined;
    let lines: string[] = [],
      length = 0;
    const flush = async () => {
      if (!lines.length) return;
      await manifest.append(lines);
      chunks.push(new Blob([lines.join("\n") + "\n"]));
      lines = [];
      length = 0;
    };
    const append = async (row: Box | undefined) => {
      if (!row || this.key !== key)
        throw Error("Vault changed during backup. Export again.");
      const line = JSON.stringify(portableBox(row));
      lines.push(line);
      length += line.length;
      if (length >= 2 * 1024 * 1024 || lines.length >= 128) await flush();
    };
    while (true) {
      const batch = await this.db.transaction(
        "r",
        this.db.meta,
        this.db.records,
        async () => {
          const h = await this.db.meta.get("vault");
          if (
            h?.revision !== captured.revision ||
            h.vaultId !== captured.vaultId
          )
            throw Error("Vault changed during backup. Export again.");
          const query =
            cursor === undefined
              ? this.db.records.orderBy("id")
              : this.db.records.where("id").above(cursor);
          const ids = await query.limit(500).primaryKeys();
          const ordinary = ids.filter(
            (id) => !id.startsWith("a:") && !id.startsWith("a-data:"),
          );
          return { ids, ordinary: await this.db.records.bulkGet(ordinary) };
        },
      );
      if (!batch.ids.length) break;
      // Keep large receipt reads separate. For a journal-only keyset range,
      // keys and values are captured together in one read transaction.
      let i = 0;
      for (const id of batch.ids) {
        if (id.startsWith("a:") || id.startsWith("a-data:"))
          await append(await this.db.records.get(id));
        else await append(batch.ordinary[i++]);
      }
      cursor = batch.ids.at(-1);
      if (batch.ids.length < 500) break;
    }
    await flush();
    const current = await this.db.meta.get("vault");
    if (
      current?.revision !== captured.revision ||
      current.vaultId !== captured.vaultId ||
      this.key !== key
    )
      throw Error("Vault changed during backup. Export again.");
    const integrity = await seal(
      key,
      enc.encode(
        JSON.stringify([
          captured.revision,
          manifest.count,
          await manifest.finish(),
        ]),
      ),
      "Spendfolio backup 3:" + captured.vaultId,
    );
    if (this.key !== key) throw Error("Vault is locked");
    chunks.push(
      JSON.stringify({
        integrity: { iv: b64(integrity.iv), cipher: b64(integrity.cipher) },
      }) + "\n",
    );
    return new Blob(chunks, { type: "application/octet-stream" });
  }
  async restore(data: string | Blob, pass: string) {
    const generation = this.generation;
    const before = await this.db.meta.get("vault");
    const value = await parseBackup(data);
    const h = value.header,
      k = await unlockHeader(h, pass),
      records = value.records;
    const verified = dec.decode(
      await unseal(
        k,
        value.integrity.iv,
        value.integrity.cipher,
        (value.version === 3
          ? "Spendfolio backup 3:"
          : "Spendfolio backup 1:") + h.vaultId,
      ),
    );
    if (verified !== JSON.stringify([h.revision, records.length, value.index]))
      throw Error("Backup is incomplete or damaged");
    const catBox = records.find(
      (r) => r.id === "catalog" && r.kind === "catalog",
    );
    if (!catBox) throw Error("Missing catalog");
    const { catalog, partitioned } = await unpackCatalog(
      k,
      h.vaultId,
      catBox,
      records.filter((r) => r.kind === "catalog-item"),
    );
    const seen = new Set<string>(),
      summaries = new Map<string, Summary>();
    const canonical: Box[] = [];
    const receiptMeta = new Map<
        string,
        { entryId: string; size: number; legacy: boolean }
      >(),
      receiptData = new Map<string, number>();
    const operationRows: { fingerprint: string; ids: string[] }[] = [];
    const originalIds = new Set<string>(),
      activeEntryIds = new Set<string>();
    const allowedKinds = new Set([
      "catalog",
      "catalog-item",
      "entry",
      "summary",
      "history",
      "attachment",
      "attachment-data",
      "operation",
    ]);
    // Receipts can be multi-megabyte. Do not decrypt multiple large records
    // in parallel with each other, even when the journal has millions of rows.
    const validateRecord = async (r: Box) => {
      if (!allowedKinds.has(r.kind) || seen.has(r.id))
        throw Error("Invalid or duplicate record");
      seen.add(r.id);
      const decoded =
        r.kind === "attachment-data"
          ? await unseal(k, r.iv, r.cipher, aad(r, h.vaultId))
          : await decodeBox<unknown>(k, h.vaultId, r);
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
        const expected = refsForEntry(e),
          actual = r.refs ?? [];
        // Investment valuation records carry a separate catalog link.
        const extras = actual.filter((ref) => !expected.includes(ref));
        const validValuationLink =
          e.kind === "valuation" &&
          extras.length === 1 &&
          catalog.valuations.some(
            (value) =>
              value.id === extras[0] &&
              value.date === e.date &&
              e.postings.some((p) => p.account === value.account),
          );
        if (
          new Set(actual).size !== actual.length ||
          expected.some((ref) => !actual.includes(ref)) ||
          (extras.length && !validValuationLink)
        )
          throw Error("Journal references do not match source");
        activeEntryIds.add(e.id);
        const m = monthOf(e.date);
        if (!summaries.has(m)) summaries.set(m, blankSummary());
        apply(summaries.get(m)!, e, catalog);
      }
      if (r.kind === "catalog" && r.id !== "catalog")
        throw Error("Invalid catalog key");
      if (r.kind === "history") {
        const e = decoded as Entry;
        if (
          r.id !== "h:" + e.id + ":" + e.revision ||
          r.date !== e.date ||
          !Number.isSafeInteger(e.revision) ||
          e.revision < 1
        )
          throw Error("Invalid history key");
        if (e.revision === 1) originalIds.add(e.id);
      }
      if (r.kind === "entry" && (decoded as Entry).revision === 1)
        originalIds.add((decoded as Entry).id);
      if (r.kind === "attachment") {
        const a = decoded as Attachment;
        if (
          r.id !== "a:" + a.id ||
          r.refs?.length !== 1 ||
          r.refs[0] !== a.entryId ||
          !Number.isSafeInteger(a.size) ||
          a.size <= 0 ||
          a.size > 10 * 1024 * 1024 ||
          (a.data !== undefined && bytes(a.data).byteLength !== a.size)
        )
          throw Error("Invalid receipt metadata");
        receiptMeta.set(a.id, {
          entryId: a.entryId,
          size: a.size,
          legacy: a.data !== undefined,
        });
      }
      if (r.kind === "attachment-data") {
        if (!r.id.startsWith("a-data:") || (r.refs?.length ?? 0) !== 0)
          throw Error("Invalid receipt payload key");
        receiptData.set(r.id.slice(7), (decoded as Uint8Array).byteLength);
      }
      if (r.kind === "operation") {
        const op = decoded as { fingerprint: string; ids: string[] };
        if (
          !r.id.startsWith("op:") ||
          !Array.isArray(op.ids) ||
          !op.ids.length ||
          op.ids.length > 500 ||
          new Set(op.ids).size !== op.ids.length ||
          typeof op.fingerprint !== "string"
        )
          throw Error("Invalid operation marker");
        operationRows.push(op);
      }
      if (r.kind !== "summary") canonical.push(storedBox(r));
    };
    let pending: Box[] = [];
    for (const r of records) {
      if (
        (typeof r.cipher === "string"
          ? r.cipher.length * 0.75
          : r.cipher.byteLength) >
        256 * 1024
      ) {
        await Promise.all(pending.map(validateRecord));
        pending = [];
        await validateRecord(r);
      } else {
        pending.push(r);
        if (pending.length >= 128) {
          await Promise.all(pending.map(validateRecord));
          pending = [];
        }
      }
    }
    await Promise.all(pending.map(validateRecord));
    for (const [id, a] of receiptMeta) {
      if (
        !activeEntryIds.has(a.entryId) ||
        (!a.legacy ? receiptData.get(id) !== a.size : receiptData.has(id))
      )
        throw Error("Receipt is missing its transaction or payload");
    }
    for (const id of receiptData.keys())
      if (!receiptMeta.has(id)) throw Error("Orphan receipt payload");
    for (const op of operationRows)
      if (op.ids.some((id) => !originalIds.has(id)))
        throw Error("Operation marker refers to missing history");
    const newBoxes = await Promise.all(
      [...summaries].map(([m, s]) =>
        encodeBox(k, h.vaultId, "s:" + m, "summary", m, s),
      ),
    );
    try {
      await this.db.transaction(
        "rw",
        this.db.meta,
        this.db.records,
        this.db.lookup,
        async () => {
          if (generation !== this.generation)
            throw Error("Vault session changed");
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
          for (let i = 0; i < canonical.length; i += 500) {
            const batch = canonical.slice(i, i + 500);
            await this.db.records.bulkPut(batch);
            const index = lookups(batch);
            if (index.length) await this.db.lookup.bulkPut(index);
          }
          await this.db.records.bulkPut(newBoxes);
          const next = {
            ...h,
            revision: Math.max(h.revision, before?.revision ?? 0) + 1,
          };
          await this.db.meta.put(next);
        },
      );
    } catch (e) {
      quotaError(e);
    }
    try {
      this.channel?.postMessage({ replaced: true });
    } catch {
      /* notification is not the commit */
    }
    if (generation !== this.generation)
      throw Error("Vault restored. Unlock again.");
    this.key = k;
    this.header = {
      ...h,
      revision: Math.max(h.revision, before?.revision ?? 0) + 1,
    };
    this.catalog = catalog;
    this.catalogRevision = this.header.revision;
    this.partitionedCatalog = partitioned;
    this.summaryCache = null;
    this.firstPageCache = null;
    return catalog;
  }
}
export const vault = new Vault();
