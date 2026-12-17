import { describe, expect, it } from "vitest";
import { activityList, homeView, recurringView, seedDemo, wealthView } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-16T09:00:00+05:30");
const BUDGET_MS = 300;

/** AC12.2: the dashboard renders in under 300 ms with 10,000 local transactions.
 * This measures the queries behind the screens on sql.js (the web engine, slower than SQLCipher on the phone),
 * not the drawing. The median of several runs is used so one slow run does not decide it. */
describe("dashboard speed (AC12.2)", () => {
  it("answers the Home, Activity, Recurring and Wealth queries in under 300 ms with 10,000 transactions", async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-perf", () => NOW);
    await seedDemo(d, { now: NOW });
    const { db } = d;

    const cats = db.all("SELECT id, flow_type FROM categories WHERE deleted = 0 AND level = 2 LIMIT 12") as { id: string; flow_type: string | null }[];
    const acc = (db.all("SELECT id FROM accounts WHERE deleted = 0 LIMIT 1")[0] as { id: string }).id;
    db.run("BEGIN");
    for (let i = 0; i < 10_000; i++) {
      const c = cats[i % cats.length]!;
      const day = 1 + (i % 28);
      const month = 1 + (i % 12);
      const when = `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T10:00:00+05:30`;
      db.run(
        `INSERT INTO transactions (id, hlc, deleted, account_id, occurred_at, amount_paise, direction, mode, flow_type, category_id, status, source, source_hash) VALUES (?, ?, 0, ?, ?, ?, ?, 'upi', ?, ?, 'auto', 'sms', ?)`,
        [`perf-${i}`, "0000000000000-0000-perf", acc, when, 10_000 + (i % 500) * 100, i % 9 === 0 ? "credit" : "debit", c.flow_type, c.id, `perf-hash-${i}`],
      );
    }
    db.run("COMMIT");
    const count = (db.all("SELECT COUNT(*) AS n FROM transactions")[0] as { n: number }).n;
    expect(count).toBeGreaterThanOrEqual(10_000);

    const screens = {
      home: () => homeView(db, "2026-12", NOW),
      activity: () => activityList(db, { filter: "all", month: "2026-12", limit: 200 }),
      activitySearch: () => activityList(db, { query: "swiggy", limit: 200 }),
      recurring: () => recurringView(db, NOW),
      wealth: () => wealthView(db),
    };
    for (const [name, run] of Object.entries(screens)) {
      run(); // warm up
      const times: number[] = [];
      for (let k = 0; k < 7; k++) {
        const t0 = performance.now();
        run();
        times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      const median = times[3]!;
      console.log(`${name}: median ${median.toFixed(1)} ms`);
      expect(median, `${name} took ${median.toFixed(0)} ms`).toBeLessThan(BUDGET_MS);
    }
  }, 60_000);
});
