import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * supabase/schema-requirements.json lists, per migration, the objects deployed code reads and what that code does
 * while the migration is not applied; scripts/db/schema-check.mjs reports which are present in a database. These
 * checks keep the list honest: each migration exists, creates each object it is credited with, and comes in order.
 */
type Requirement = { name: string; objects: ({ table: string } | { column: string } | { function: string } | { revoked: string })[]; without: string };
const root = process.cwd();
const { migrations } = JSON.parse(readFileSync(join(root, "supabase/schema-requirements.json"), "utf8")) as { migrations: Requirement[] };
const text = (name: string) => readFileSync(join(root, "supabase/migrations", `${name}.sql`), "utf8").toLowerCase();

describe("the schema each deployed path reads", () => {
  it("names migrations that exist, in the order they apply", () => {
    for (const { name } of migrations) expect(existsSync(join(root, "supabase/migrations", `${name}.sql`)), name).toBe(true);
    expect(migrations.map(m => m.name)).toEqual([...migrations.map(m => m.name)].sort());
  });

  it("credits each object to the migration that creates it", () => {
    for (const migration of migrations) {
      const sql = text(migration.name);
      for (const object of migration.objects) {
        const created = "table" in object ? sql.includes(`create table if not exists public.${object.table} (`) || sql.includes(`create table public.${object.table} (`)
          : "revoked" in object ? sql.includes(`revoke all on public.${object.revoked.split(":")[1]} from ${object.revoked.split(":")[0]};`)
          : "column" in object ? sql.includes(`alter table public.${object.column.split(".")[0]} add column if not exists ${object.column.split(".")[1]} `)
          : sql.includes(`function public.${object.function}(`);
        expect(created, `${migration.name}: ${JSON.stringify(object)}`).toBe(true);
      }
      expect(migration.without.length, migration.name).toBeGreaterThan(20);
    }
  });
});
