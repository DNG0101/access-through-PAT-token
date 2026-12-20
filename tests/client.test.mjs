import { test } from "node:test";
import assert from "node:assert/strict";
import { Session, safePath, redact } from "../dist/client.js";
import { validate, route, encode, decode, typed } from "../dist/forms.js";
const token = "temporary-fixture-value";
const session = () =>
  new Session(
    token,
    () => {},
    () => {},
  );
test("rejects off-origin, traversal and malformed paths", () => {
  for (const path of [
    "//evil.com",
    "http://evil.com",
    "/\\evil.com",
    "/%2e%2e/file",
    "/a#frag",
    "/a b",
  ])
    assert.throws(() => safePath(path));
});
test("redacts recognizable credentials", () => {
  assert.equal(redact("ghp_" + "example"), "[redacted]");
  assert.ok(!redact('{"password":"example"}').includes("example"));
});
test("UTF-8 and binary rejection", () => {
  assert.equal(decode(encode("తెలుగు 🍎")), "తెలుగు 🍎");
  assert.throws(() => decode("/w=="));
});
test("typed confirmation requires exact match", () => {
  assert.equal(typed("repo", "Repo"), false);
  assert.ok(typed("repo", "repo"));
  assert.ok(!typed("", ""));
});
test("schema validation and request construction", () => {
  assert.throws(() => validate({}, { required: ["name"] }));
  assert.throws(() =>
    validate([2], { items: { type: "integer", maximum: 1 } }),
  );
  assert.equal(
    route(
      { path: "/repos/{owner}/{repo}" },
      {
        params: [
          { in: "path", name: "owner" },
          { in: "path", name: "repo" },
          { in: "query", name: "q" },
        ],
      },
      { owner: "a", repo: "b", q: "a&b" },
    ),
    "/repos/a/b?q=a%26b",
  );
});
test("origin lock, credential isolation, coalescing, ETag and logout", async () => {
  let n = 0;
  global.fetch = async (url, o) => {
    assert.equal(url, "https://api.github.com/user");
    assert.equal(o.headers.Authorization, "Bearer " + token);
    assert.equal(o.redirect, "error");
    assert.equal(o.credentials, "omit");
    assert.equal(o.cache, "no-store");
    if (n++) {
      assert.equal(o.headers["If-None-Match"], "tag");
      return new Response(null, { status: 304 });
    }
    return Response.json({ login: "test" }, { headers: { etag: "tag" } });
  };
  const s = session();
  await Promise.all([s.request("/user"), s.request("/user")]);
  assert.equal(n, 1);
  assert.equal((await s.request("/user")).data.login, "test");
  assert.throws(() => s.request("/user?x=" + token));
  assert.throws(() => s.request("/a", "POST", { token }));
  s.close();
  assert.throws(() => s.request("/user"));
  assert.deepEqual(s.history, []);
});
for (const status of [401, 403, 404, 409, 422, 429, 500])
  test("HTTP " + status + " never replays writes", async () => {
    let calls = 0,
      expired = false;
    global.fetch = async () => {
      calls++;
      return new Response(token, { status });
    };
    const s = new Session(
      token,
      () => (expired = true),
      () => {},
    );
    await assert.rejects(
      s.request("/repos/a/b", "PATCH", {}),
      (e) => !e.message.includes(token) && e.message.includes(status),
    );
    assert.equal(calls, 1);
    assert.equal(expired, status === 401);
  });
test("network failures and cancellation", async () => {
  global.fetch = async () => {
    throw Error("network");
  };
  const s = session();
  await assert.rejects(s.request("/user"), /Network/);
  const pending = s.request("/user");
  s.close();
  await assert.rejects(pending);
});
test(
  "local sealed box round trip",
  { skip: !!process.env.CORE_ONLY },
  async () => {
    const { seal } = await import("../scripts/extras.js");
    const { default: lib } = await import("libsodium-wrappers");
    await lib.ready;
    const kp = lib.crypto_box_keypair(),
      variant = lib.base64_variants.ORIGINAL;
    const result = await seal(
      "test value",
      lib.to_base64(kp.publicKey, variant),
    );
    assert.equal(
      lib.to_string(
        lib.crypto_box_seal_open(
          lib.from_base64(result, variant),
          kp.publicKey,
          kp.privateKey,
        ),
      ),
      "test value",
    );
  },
);
import { planFor } from "../dist/planner.js";
test("batch planner limits targets and maps variables", () => {
  assert.throws(() => planFor(Array(21).fill("x/y"), [{}]));
  assert.throws(() => planFor(["../demo"], [{ action: "Repository details" }]));
  assert.deepEqual(
    planFor(
      ["a/b", "c/d"],
      [{ action: "Create issue", argument: "Test {repo}" }],
    ).map((x) => x.body.title),
    ["Test a/b", "Test c/d"],
  );
});
