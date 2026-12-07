import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const NAME = /^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/;
const FORBIDDEN = new Set([
  "then",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
  "toJSON",
]);
const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

type Op = { route: string; method: string; operationId: string | null; declared: string | null };

function readOperations(): Op[] {
  const lines = readFileSync(join(import.meta.dir, "..", "openapi.yaml"), "utf8").split("\n");
  const ops: Op[] = [];
  let inPaths = false;
  let route = "";
  let current: Op | null = null;
  for (const line of lines) {
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths && /^\S/.test(line)) inPaths = false;
    if (!inPaths) continue;
    const r = /^  (\/\S*):\s*$/.exec(line);
    if (r) {
      route = r[1]!;
      current = null;
      continue;
    }
    const m = /^    ([a-z]+):\s*$/.exec(line);
    if (m && HTTP_METHODS.includes(m[1]!)) {
      current = { route, method: m[1]!, operationId: null, declared: null };
      ops.push(current);
      continue;
    }
    if (!current) continue;
    const id = /^      operationId:\s*(\S+)\s*$/.exec(line);
    if (id) current.operationId = id[1]!;
    const x = /^      x-k9o-method:\s*"?([^"\s]*)"?\s*$/.exec(line);
    if (x) current.declared = x[1]!;
  }
  return ops;
}

describe("openapi.yaml declares x-k9o-method for every operation", () => {
  const ops = readOperations();

  test("the spec has operations", () => {
    expect(ops.length).toBe(5);
  });

  test("every operation declares x-k9o-method", () => {
    const missing = ops.filter((o) => o.declared === null).map((o) => `${o.method.toUpperCase()} ${o.route}`);
    expect(missing).toEqual([]);
  });

  test("every name is group.verb and avoids the forbidden words", () => {
    for (const o of ops) {
      const name = o.declared ?? "";
      expect(NAME.test(name)).toBe(true);
      for (const part of name.split(".")) expect(FORBIDDEN.has(part)).toBe(false);
    }
  });

  test("no two operations share a name", () => {
    const names = ops.map((o) => o.declared);
    expect(new Set(names).size).toBe(names.length);
  });
});
