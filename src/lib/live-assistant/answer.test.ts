import { expect, it } from "vitest";
import { answerParts } from "./answer";

it("separates code from text and keeps its indentation", () => {
  expect(answerParts("Use a set:\n\n```python\ndef unique(xs):\n    return list(set(xs))\n```\nOrder is lost.")).toEqual([
    { kind: "text", text: "Use a set:", language: "" },
    { kind: "code", text: "def unique(xs):\n    return list(set(xs))", language: "python" },
    { kind: "text", text: "Order is lost.", language: "" },
  ]);
});

it("shows code while its block is still being written", () => {
  expect(answerParts("Try:\n```ts\nconst a = 1;")).toEqual([
    { kind: "text", text: "Try:", language: "" },
    { kind: "code", text: "const a = 1;", language: "ts" },
  ]);
  expect(answerParts("Plain `inline` text")).toEqual([{ kind: "text", text: "Plain `inline` text", language: "" }]);
});
