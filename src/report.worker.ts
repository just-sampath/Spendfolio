import { Vault, type Header } from "./store";
import type { Catalog } from "./domain";
import {
  calculateReport,
  type ReportFilters,
  type ReportCursor,
} from "./report";
self.onmessage = async (
  e: MessageEvent<
    ReportFilters & {
      key: CryptoKey;
      header: Header;
      catalog: Catalog;
      revision: number;
      after?: ReportCursor;
    }
  >,
) => {
  const p = e.data,
    v = new Vault();
  v.key = p.key;
  v.header = p.header;
  try {
    self.postMessage(
      await calculateReport(v, p.catalog, p, p.revision, p.after),
    );
  } catch (e) {
    self.postMessage({ error: (e as Error).message });
  } finally {
    v.db.close();
    v.channel?.close();
  }
};
