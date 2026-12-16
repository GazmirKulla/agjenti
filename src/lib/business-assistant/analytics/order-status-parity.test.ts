import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { COUNTED_ORDER_STATUSES, ORDER_STATUS_FILTER } from "./catalog";
import { ORDER_STATUSES } from "@/lib/orders/status";

/**
 * Which orders count as placed is defined twice: COUNTED_ORDER_STATUSES in TypeScript (order search summary, Home,
 * briefing, analytics catalog) and status literals in the SQL that computes the reports (assistant_analytics,
 * business_report) and stock (sync_order_stock). These checks read the latest definition of each function in the
 * migration history, so a change on one side fails here until the other follows.
 */
const dir = join(process.cwd(), "supabase/migrations");
const migrations = readdirSync(dir).filter(f => f.endsWith(".sql")).sort().map(f => readFileSync(join(dir, f), "utf8"));
const latest = (name: string) => {
  let body: string | undefined;
  for (const sql of migrations) {
    const re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+public\\.${name}\\s*\\(`, "gi");
    for (let match = re.exec(sql); match; match = re.exec(sql)) {
      const open = sql.indexOf("$", match.index);
      const tag = sql.slice(open, sql.indexOf("$", open + 1) + 1);
      body = sql.slice(match.index, sql.indexOf(tag, open + tag.length) + tag.length);
    }
  }
  if (!body) throw new Error(`no definition of ${name}`);
  return body;
};
/** Every status list in a body (status in (...), not in (...)), as sorted arrays. */
const lists = (body: string) => [...body.matchAll(/status\s+(?:not\s+)?in\s*\(([^)]*)\)/gi)]
  .map(m => [...m[1].matchAll(/'([a-z_]+)'/g)].map(s => s[1]).sort()).filter(l => l.length);
const sorted = (values: readonly string[]) => [...values].sort();
const placed = sorted(COUNTED_ORDER_STATUSES), filter = sorted(ORDER_STATUS_FILTER);
const notPlaced = sorted(Object.keys(ORDER_STATUSES).filter(s => !(ORDER_STATUS_FILTER as readonly string[]).includes(s)));

it("the order statuses in TypeScript are exactly the database's orders_status_check", () => {
  const constraint = migrations.flatMap(sql => [...sql.matchAll(/add constraint orders_status_check\s+check\s*\(\s*status\s+in\s*\(([^)]*)\)/gi)]).at(-1);
  expect(constraint, "orders_status_check").toBeDefined();
  expect([...constraint![1].matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort()).toEqual(sorted(Object.keys(ORDER_STATUSES)));
});

it("assistant_analytics counts as placed, filters and excludes the same statuses as the TypeScript catalog", () => {
  const found = lists(latest("assistant_analytics")).filter(l => l.some(s => s in ORDER_STATUSES) && !l.includes("pending") && !l.includes("cancelled"));
  expect(found).toContainEqual(placed);
  expect(found).toContainEqual(filter);
  expect(found).toContainEqual(notPlaced);
  for (const list of found) expect([placed, filter, notPlaced], JSON.stringify(list)).toContainEqual(list);
});

it("business_report (Raportet) and stock deduction use the same placed definition", () => {
  for (const name of ["business_report", "sync_order_stock"]) {
    const found = lists(latest(name)).filter(l => l.some(s => s in ORDER_STATUSES));
    expect(found, name).toContainEqual(placed);
    for (const list of found) expect([placed, filter, notPlaced], `${name}: ${JSON.stringify(list)}`).toContainEqual(list);
  }
});
