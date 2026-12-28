import "fake-indexeddb/auto";
import { it, expect } from "vitest";
import { Vault } from "../src/store";
import { FinanceApplication } from "../src/application";
import { uid } from "../src/domain";
it("does not expose an in-flight snapshot after the vault is locked", async () => {
  const engine = new Vault("session-" + uid()),
    app = new FinanceApplication(engine);
  await app.create("synthetic-test-passphrase");
  try {
    await app.saveCatalog(
      "accounts",
      { id: "bank", name: "Bank", type: "bank" },
      { opening: 1000 },
    );
    const original = engine.summaries.bind(engine);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    engine.summaries = async () => {
      const result = await original();
      await gate;
      return result;
    };
    const pending = app.snapshot();
    await new Promise((r) => setTimeout(r, 20));
    app.lock();
    release();
    await expect(pending).rejects.toThrow();
    expect(app.isUnlocked()).toBe(false);
  } finally {
    engine.channel?.close();
    await engine.db.delete();
  }
});
