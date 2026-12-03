// Fails when two modules start importing each other at runtime (part of `yarn deps:check`).
// A module is the first folder under src/lib, src/components or src/app. Pairs that existed
// when the check was adopted are listed in .module-pairs-baseline.json; the list only shrinks.
// `node scripts/module-pairs.mjs --baseline` rewrites it, but only by dropping pairs that are gone.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const BASELINE = ".module-pairs-baseline.json";
const tests = /\.(test|spec)\.tsx?$|^src\/test\//;
const moduleOf = path => path.match(/^src\/(lib|components|app)\/([^/.]+)/)?.slice(1).join("/") ?? null;

const graph = JSON.parse(execFileSync("node_modules/.bin/depcruise", ["src", "--output-type", "json"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
const edges = new Set();
for (const file of graph.modules) {
  const from = moduleOf(file.source);
  if (!from || tests.test(file.source)) continue;
  for (const dep of file.dependencies) {
    const to = moduleOf(dep.resolved);
    if (to && to !== from && !dep.dependencyTypes.includes("type-only")) edges.add(`${from} ${to}`);
  }
}
const pairs = [...edges].map(edge => edge.split(" ")).filter(([a, b]) => a < b && edges.has(`${b} ${a}`)).map(([a, b]) => `${a} <-> ${b}`).sort();

const known = JSON.parse(readFileSync(BASELINE, "utf8"));
const added = pairs.filter(pair => !known.includes(pair));
const gone = known.filter(pair => !pairs.includes(pair));

if (process.argv.includes("--baseline")) {
  writeFileSync(BASELINE, `${JSON.stringify(known.filter(pair => pairs.includes(pair)), null, 2)}\n`);
  console.log(`Removed ${gone.length} pair(s) from ${BASELINE}.`);
  process.exit(added.length ? 1 : 0);
}
if (gone.length) console.log(`No longer mutual (run \`yarn deps:pairs --baseline\` to drop them): ${gone.join(", ")}`);
if (added.length) {
  console.error(`New modules importing each other at runtime:\n  ${added.join("\n  ")}\nMake the dependency go one way: move the shared piece down, or pass it in.`);
  process.exit(1);
}
console.log(`✔ no new mutual module pairs (${pairs.length} known)`);
