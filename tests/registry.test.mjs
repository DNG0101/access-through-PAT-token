import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const { operations } = JSON.parse(fs.readFileSync("dist/coverage.json"));
const forms = {};
test("registry IDs, paths, schema records and exclusions", () => {
  assert.ok(operations.length > 900);
  for (let o of operations) {
    const form = (forms[o.category] ??= JSON.parse(
      fs.readFileSync("dist/" + o.category + ".json"),
    ))[o.id];
    assert.ok(form);
    assert.ok(o.path.startsWith("/") && !o.path.startsWith("//"));
    assert.equal(o.dynamic, !o.blocked);
    for (let [, name] of o.path.matchAll(/{([^}]+)}/g))
      assert.ok(
        form.params.some((p) => p.name === name),
        o.id + " " + name,
      );
  }
  assert.equal(new Set(operations.map((o) => o.id)).size, operations.length);
});
test("documented fine-grained permissions are separate from granted access", () => {
  const issue = operations.find((o) => o.id === "issues/create");
  assert.ok(issue.fineGrained);
  assert.match(issue.permissions, /Issues/);
  assert.equal(issue.live, "not tested");
});
import { route } from "../dist/forms.js";
import { safePath } from "../dist/client.js";
test("every dynamic form resolves to an approved API URL", () => {
  for (const op of operations.filter((x) => x.dynamic)) {
    const form = (forms[op.category] ??= JSON.parse(
      fs.readFileSync("dist/" + op.category + ".json"),
    ))[op.id];
    const values = Object.fromEntries(
      form.params.map((p) => [p.name, "example"]),
    );
    const path = route(op, form, values);
    assert.equal(
      new URL(safePath(path)).origin,
      "https://api.github.com",
      op.id,
    );
  }
});
import { section, actions, shortcuts } from "../dist/directory.js";
test("all documented fine-grained operations have a reachable form", () => {
  const supported = operations.filter((o) => o.fineGrained);
  assert.ok(supported.length > 1000);
  for (const op of supported) {
    assert.ok(op.dynamic, op.id);
    assert.ok(section(op));
  }
});
test("quick actions and contextual buttons point to active forms", () => {
  const all = [
    ...Object.values(shortcuts).flat(),
    ...Object.values(actions)
      .flat()
      .map((x) => x[1]),
  ];
  for (const id of all)
    assert.ok(
      operations.find((o) => o.id === id && o.dynamic),
      id,
    );
});
import { checks, checkPath, repoName, accessResult } from "../dist/access.js";
test("access checks only target documented GETs and never infer writes", () => {
  for (const [, read, related] of checks) {
    const o = operations.find((op) => op.id === read);
    assert.equal(o.method, "GET");
    assert.ok(operations.find((op) => op.id === related)?.dynamic);
    const path = checkPath(o, "owner/project");
    assert.equal(new URL(safePath(path)).origin, "https://api.github.com");
    assert.throws(() => checkPath({ ...o, method: "POST" }, "owner/project"));
    assert.doesNotMatch(accessResult(200), /write/i);
  }
  assert.match(accessResult(403, { "x-github-sso": "required" }), /SSO/);
  assert.match(accessResult(403, {}, true), /Rate limited/);
  assert.match(accessResult(404), /hidden/);
  assert.match(
    accessResult(403, { "x-accepted-github-permissions": "issues=read" }),
    /issues=read/,
  );
});
test("repository selector accepts only GitHub repository names", () => {
  assert.equal(
    repoName("https://github.com/alex/test-repo/"),
    "alex/test-repo",
  );
  for (const bad of [
    "https://example.com/a/b",
    "a/..",
    "a/b?token=foo",
    "a/b/c",
    "a/%2e%2e",
  ])
    assert.throws(() => repoName(bad));
});
