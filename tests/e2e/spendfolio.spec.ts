import { test, expect, type Page } from "@playwright/test";
const password = "synthetic-test-passphrase";
async function nav(page: Page, name: string) {
  if (
    (await page.locator(".mobile-menu").isVisible()) &&
    (await page.locator(".mobile-menu").getAttribute("aria-expanded")) !==
      "true"
  )
    await page.locator(".mobile-menu").click();
  await page.locator("nav").getByRole("button", { name, exact: false }).click();
}
async function create(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase", { exact: true }).fill(password);
  await page.getByLabel("Confirm passphrase").fill(password);
  await page.getByRole("button", { name: "Create vault" }).click();
  await expect(page.getByText("Your money, at a glance.")).toBeVisible();
}
async function account(
  page: Page,
  name: string,
  type: string,
  opening = "0",
  neg = false,
) {
  await nav(page, "Accounts");
  await page
    .getByRole("button", { name: "+ Account", exact: true })
    .first()
    .click();
  const dlg = page.locator("dialog");
  await dlg.getByLabel("Name", { exact: true }).fill(name);
  await dlg.locator("select").first().selectOption(type);
  await dlg.locator("input[name=opening]").fill(opening);
  if (neg) await dlg.locator("select[name=sign]").selectOption("negative");
  await dlg.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dlg).not.toBeVisible();
}
async function entry(
  page: Page,
  kind: string,
  account: string,
  amount: string,
  note: string,
  target?: string,
) {
  await page
    .getByRole("button", { name: "+ Transaction", exact: false })
    .first()
    .click();
  let d = page.locator("dialog");
  await d.getByLabel("Transaction type").selectOption(kind);
  await d.locator("input[name=amount]").fill(amount);
  await d.locator("select[name=account]").selectOption({ label: account });
  if (target)
    await d.locator("select[name=target]").selectOption({ label: target });
  else if (await d.locator("select[name=category]").count())
    await d
      .locator("select[name=category]")
      .selectOption({ label: "Shopping" });
  await d.locator("textarea[name=note]").fill(note);
  await d.getByRole("button", { name: "Save transaction" }).click();
  await expect(d).not.toBeVisible();
}
test("encrypted offline ledger, reporting, backups and seven device layouts", async ({
  page,
  context,
}) => {
  let errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const remote: string[] = [];
  page.on("request", (r) => {
    if (
      !r.url().startsWith("http://127.0.0.1:4173") &&
      !r.url().startsWith("blob:")
    )
      remote.push(r.url());
  });
  await create(page);
  await account(page, "Everyday bank", "bank", "100000");
  await account(page, "Rewards card", "card");
  await account(page, "Pocket cash", "cash", "5000");
  await entry(page, "expense", "Rewards card", "10000", "Home electronics");
  await entry(
    page,
    "transfer",
    "Everyday bank",
    "10000",
    "Card bill repayment",
    "Rewards card",
  );
  await entry(page, "expense", "Pocket cash", "250", "Groceries");
  await entry(page, "income", "Everyday bank", "35000", "Monthly salary");
  await nav(page, "Overview");
  await expect(page.locator(".metric-grid")).toContainText("₹10,250.00");
  await nav(page, "Reports");
  await page.getByRole("button", { name: "Calculate report" }).click();
  await expect(
    page.getByText("6 matching journal entries.", { exact: false }),
  ).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await context.setOffline(true);
  await page.reload();
  await page.getByLabel("Passphrase", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Unlock Spendfolio" }).click();
  await expect(page.locator(".metric-grid")).toContainText("₹10,250.00");
  await nav(page, "Settings");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.spendfolio$/);
  for (const [width, height] of [
    [412, 915],
    [393, 873],
    [800, 1280],
    [1280, 800],
    [1536, 864],
    [1280, 720],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    if (process.env.CAPTURE_DIR) {
      await nav(page, "Overview");
      await page.screenshot({
        path:
          process.env.CAPTURE_DIR +
          "/viewport-" +
          width +
          "x" +
          height +
          ".png",
        fullPage: true,
      });
    }
    for (const view of [
      "Overview",
      "Transactions",
      "Accounts",
      "Credit cards",
      "Commitments",
      "Planning",
      "Reports",
      "Settings",
    ]) {
      await nav(page, view);
      const size = await page.evaluate(() => ({
        w: document.documentElement.scrollWidth,
        viewport: innerWidth,
      }));
      expect(size.w).toBeLessThanOrEqual(size.viewport + 1);
    }
  }
  await page.setViewportSize({ width: 412, height: 915 });
  await nav(page, "Overview");
  const session = await context.newCDPSession(page);
  const rect = await page
    .getByRole("button", { name: "+ Transaction", exact: false })
    .first()
    .boundingBox();
  expect(rect).not.toBeNull();
  await page.evaluate(() => {
    (window as any).penSeen = false;
    addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType === "pen") (window as any).penSeen = true;
      },
      { once: true },
    );
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: rect!.x + rect!.width / 2,
    y: rect!.y + rect!.height / 2,
    button: "left",
    clickCount: 1,
    pointerType: "pen",
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: rect!.x + rect!.width / 2,
    y: rect!.y + rect!.height / 2,
    button: "left",
    clickCount: 1,
    pointerType: "pen",
  });
  await expect(page.locator("dialog")).toBeVisible();
  expect(await page.evaluate(() => (window as any).penSeen)).toBe(true);
  await page
    .locator("dialog")
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  expect(errors).toEqual([]);
  expect(remote).toEqual([]);
});

test("specialized manual finance workflows and linked plans", async ({
  page,
}) => {
  await create(page);
  await account(page, "Bank", "bank", "50000");
  await account(page, "Card", "card");
  await account(page, "EMI loan", "loan");
  await account(page, "Investments", "investment", "1000");
  await nav(page, "Planning");
  for (const n of ["Friend A", "Friend B"]) {
    await page.getByRole("button", { name: "+ Person", exact: true }).click();
    await page.locator("dialog input[name=name]").fill(n);
    await page
      .locator("dialog")
      .getByRole("button", { name: "Save", exact: true })
      .click();
    await expect(page.locator("dialog")).not.toBeVisible();
  }
  await page.getByRole("button", { name: "+ Trip", exact: true }).click();
  await page.locator("dialog input[name=name]").fill("Hill trip");
  await page
    .locator("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(page.locator("dialog")).not.toBeVisible();
  await page
    .getByRole("button", { name: "+ Transaction", exact: false })
    .first()
    .click();
  let d = page.locator("dialog");
  await d.locator("input[name=amount]").fill("9000");
  await d.locator("select[name=account]").selectOption({ label: "Card" });
  await d.locator("textarea[name=note]").fill("Shared hotel");
  for (let i = 0; i < 3; i++) {
    await d
      .getByRole("button", { name: "+ Split among people / categories" })
      .click();
    await d.locator(`input[name=shareAmount${i}]`).fill("3000");
    await d
      .locator(`select[name=shareTrip${i}]`)
      .selectOption({ label: "Hill trip" });
  }
  await d
    .locator("select[name=sharePerson1]")
    .selectOption({ label: "Friend A" });
  await d
    .locator("select[name=sharePerson2]")
    .selectOption({ label: "Friend B" });
  await d.getByRole("button", { name: "Save transaction" }).click();
  await expect(d).not.toBeVisible();
  await expect(
    page.getByText("Total associated costs ₹9,000.00"),
  ).toBeVisible();
  await expect(page.getByText("Receivable ₹3,000.00").first()).toBeVisible();
  await page
    .getByText("Friend A", { exact: true })
    .locator("..")
    .locator("..")
    .getByRole("button", { name: "Repayment" })
    .click();
  d = page.locator("dialog");
  await d.locator("input[name=amount]").fill("1000");
  await d.locator("select[name=account]").selectOption({ label: "Bank" });
  await d.getByRole("button", { name: "Save transaction" }).click();
  await expect(d).not.toBeVisible();
  await expect(page.getByText("Receivable ₹2,000.00")).toBeVisible();
  if (process.env.CAPTURE_DIR)
    await page.screenshot({
      path: process.env.CAPTURE_DIR + "/planning.png",
      fullPage: true,
    });
  await nav(page, "Transactions");
  const row = page.locator(".transaction").filter({ hasText: "Shared hotel" });
  await row.locator("summary").click();
  await row.getByRole("button", { name: "Create EMI plan" }).click();
  d = page.locator("dialog");
  await d.locator("select[name=account]").selectOption({ label: "EMI loan" });
  await d.locator("input[name=interest]").fill("300");
  await d.getByRole("button", { name: "Save", exact: true }).click();
  await expect(d).not.toBeVisible();
  await entry(
    page,
    "emi-conversion",
    "EMI loan",
    "9000",
    "Refinance existing expense",
    "Card",
  );
  await nav(page, "Commitments");
  await page.getByRole("button", { name: "Full plan" }).click();
  await expect(page.locator("dialog")).toContainText("₹9,300.00");
  await expect(page.locator("dialog")).toContainText("Friend A");
  if (process.env.CAPTURE_DIR)
    await page.screenshot({
      path: process.env.CAPTURE_DIR + "/repayment-plan.png",
      fullPage: false,
    });
  await page.locator("dialog").getByRole("button", { name: "Close" }).click();
  await page
    .getByRole("button", { name: "+ Subscription", exact: true })
    .click();
  d = page.locator("dialog");
  await d.locator("input[name=name]").fill("Example AI");
  await d.locator("select[name=account]").selectOption({ label: "Card" });
  await d.locator("input[name=amount]").fill("2000");
  await d.getByRole("button", { name: "Save", exact: true }).click();
  await expect(d).not.toBeVisible();
  await expect(page.getByText("Example AI", { exact: true })).toBeVisible();
  if (process.env.CAPTURE_DIR)
    await page.screenshot({
      path: process.env.CAPTURE_DIR + "/commitments.png",
      fullPage: true,
    });
  await nav(page, "Accounts");
  await page.getByRole("button", { name: "+ Valuation", exact: true }).click();
  d = page.locator("dialog");
  await d
    .locator("select[name=account]")
    .selectOption({ label: "Investments" });
  await d.locator("input[name=amount]").fill("1200");
  await d.getByRole("button", { name: "Save", exact: true }).click();
  await expect(d).not.toBeVisible();
  await expect(
    page.locator(".account-tile").filter({ hasText: "Investments" }),
  ).toContainText("₹1,200.00");
  await nav(page, "Overview");
  await expect(page.locator(".metric-grid")).toContainText("₹3,000.00");
});

test("paginated report, storage estimate and encrypted archive roundtrip", async ({
  page,
}) => {
  await create(page);
  await account(page, "Everyday bank", "bank");
  await nav(page, "Transactions");
  await page.getByText("Bulk manual entry", { exact: true }).click();
  await page
    .locator("details.bulk select[name=account]")
    .selectOption({ label: "Everyday bank" });
  const date = await page.evaluate(() => {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");
  });
  await page
    .locator("textarea[name=rows]")
    .fill(
      Array.from(
        { length: 275 },
        (_, i) => date + ", 1.00, Synthetic expense " + i,
      ).join("\n"),
    );
  await page.getByRole("button", { name: "Save batch" }).click();
  await expect(page.getByText("275 transactions saved.")).toBeVisible({
    timeout: 30000,
  });
  await nav(page, "Reports");
  await page.getByRole("button", { name: "Calculate report" }).click();
  await expect(
    page.getByText("showing 1–250 of 275.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(
    page.getByText("showing 251–275 of 275.", { exact: false }),
  ).toBeVisible();
  expect(await page.locator(".transaction").count()).toBe(25);
  await page.evaluate(() => window.scrollTo(0, 0));
  if (process.env.CAPTURE_DIR)
    await page.screenshot({
      path: process.env.CAPTURE_DIR + "/report-pagination.png",
      fullPage: false,
    });
  await nav(page, "Settings");
  await expect(page.getByText("Estimated browser storage")).toBeVisible();
  if (process.env.CAPTURE_DIR)
    await page.screenshot({
      path: process.env.CAPTURE_DIR + "/storage-estimate.png",
      fullPage: false,
    });
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const file = await (await dl).path();
  expect(file).not.toBeNull();
  await page.getByRole("button", { name: "Restore", exact: false }).click();
  const dialog = page.locator("dialog");
  await dialog.locator("input[type=file]").setInputFiles(file!);
  await dialog.getByLabel("Backup passphrase").fill(password);
  page.once("dialog", (d) => d.accept());
  await dialog.getByRole("button", { name: "Validate and restore" }).click();
  await expect(dialog).not.toBeVisible({ timeout: 60000 });
  await nav(page, "Overview");
  await expect(page.locator(".metric-grid")).toContainText("₹275.00");
});
