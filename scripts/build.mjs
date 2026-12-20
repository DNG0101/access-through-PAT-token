import fs from "node:fs";
import { createHash } from "node:crypto";
import { stripTypeScriptTypes } from "node:module";
import { execFileSync } from "node:child_process";
const read = (p) => fs.readFileSync(p, "utf8"),
  write = (p, v) =>
    fs.writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v));
const pin = JSON.parse(read("pin.json")),
  update = process.argv.includes("--update");
async function get(url) {
  const r = await fetch(url, { redirect: "error" });
  if (!r.ok) throw Error(String(r.status));
  return r;
}
if (update)
  pin.revision = (
    await (
      await get(
        "https://api.github.com/repos/github/rest-api-description/commits/main",
      )
    ).json()
  ).sha;
if (!/^[a-f0-9]{40}$/.test(pin.revision)) throw Error("Invalid revision");
const raw = process.env.SPEC
  ? read(process.env.SPEC)
  : await (
      await get(
        "https://raw.githubusercontent.com/github/rest-api-description/" +
          pin.revision +
          "/descriptions-next/api.github.com/api.github.com.json",
      )
    ).text();
const blob = createHash("sha1")
  .update("blob " + Buffer.byteLength(raw) + "\0")
  .update(raw)
  .digest("hex");
if (update) pin.blob = blob;
if (blob !== pin.blob) throw Error("Schema integrity failure");
const s = JSON.parse(raw);
if (
  s.openapi !== "3.1.0" ||
  s.info["x-github-plan"] !== "api.github.com" ||
  s.servers[0].url !== "https://api.github.com"
)
  throw Error("Unexpected GitHub specification");
const resolve = (x) => {
  if (!x?.$ref) return x;
  const v = x.$ref
    .slice(2)
    .split("/")
    .reduce((a, b) => a[b], s);
  if (!v) throw Error(x.$ref);
  return v;
};
const clean = (x, depth = 0) => {
  if (!x || depth > 10) return {};
  x = resolve(x);
  let o = {};
  for (let k of [
    "type",
    "required",
    "enum",
    "default",
    "minimum",
    "maximum",
    "minLength",
    "description",
    "maxLength",
    "format",
  ])
    if (x[k] !== undefined) o[k] = x[k];
  if (x.properties)
    o.properties = Object.fromEntries(
      Object.entries(x.properties).map(([k, v]) => [k, clean(v, depth + 1)]),
    );
  if (x.items) o.items = clean(x.items, depth + 1);
  for (let k of ["oneOf", "anyOf", "allOf"])
    if (x[k]) o[k] = x[k].map((v) => clean(v, depth + 1));
  return o;
};
fs.rmSync("dist", { recursive: true, force: true });
fs.cpSync("src", "dist", { recursive: true });
write("dist/client.js", stripTypeScriptTypes(read("src/client.ts")));
fs.unlinkSync("dist/client.ts");
let ops = [],
  forms = {},
  seen = new Set();
const permissionIndex = JSON.parse(read("permissions.json"));
for (const [path, group] of Object.entries(s.paths))
  for (const [verb, x] of Object.entries(group)) {
    if (!["get", "head", "post", "put", "patch", "delete"].includes(verb))
      continue;
    const id = x.operationId,
      category = x.tags[0],
      method = verb.toUpperCase(),
      writeOp = !["GET", "HEAD"].includes(method);
    if (!id || seen.has(id) || !/^[-\w]+$/.test(category)) throw Error(id);
    seen.add(id);
    const params = [...(group.parameters || []), ...(x.parameters || [])]
      .map(resolve)
      .map((p) => ({
        name: p.name,
        in: p.in,
        required: p.required,
        schema: clean(p.schema),
        description: p.description,
      }));
    const req = resolve(x.requestBody),
      body = clean(req?.content?.["application/json"]?.schema);
    const transport =
      id === "repos/upload-release-asset"
        ? "asset"
        : id === "markdown/render-raw"
          ? "markdown"
          : "json";
    const blocked =
      transport === "json" &&
      (x.servers || (req && !req.content["application/json"]))
        ? "Requires alternative transport"
        : /^\/(app\/|app$|applications\/|app-manifests\/|login\/)/.test(path)
          ? "Requires other authentication"
          : /\{(access_token|token|code)\}/.test(path)
            ? "Sensitive URL excluded"
            : null;
    const form = {
      params,
      body,
      required: req?.required,
      description: x.description,
      responses: Object.fromEntries(
        Object.entries(x.responses).map(([k, v]) => [
          k,
          resolve(v).content?.["application/json"]?.schema?.$ref ||
            resolve(v).description,
        ]),
      ),
    };
    (forms[category] ??= {})[id] = form;
    const required = permissionIndex.map[method + " " + path];
    ops.push({
      id,
      path,
      category,
      method,
      title: x.summary,
      docs: x.externalDocs?.url,
      blocked,
      transport,
      deprecated: !!x.deprecated,
      permissions:
        [...new Set(required || [])].join(" / ") ||
        "Check endpoint documentation",
      fineGrained: !!required,
      pat: blocked || (required ? "Fine-grained listed" : "unverified"),
      browser: blocked || "subject to CORS",
      risk: writeOp ? "confirmation required" : "read",
      dynamic: !blocked,
      dedicated: [
        "users/get-authenticated",
        "repos/list-for-authenticated-user",
        "repos/get-content",
        "repos/create-or-update-file-contents",
        "repos/delete-file",
        "actions/list-workflow-runs-for-repo",
        "repos/get-pages",
        "issues/list-for-repo",
        "pulls/list",
      ].includes(id),
      automated: blocked
        ? "registry checks only"
        : "registry and URL construction",
      live: "not tested",
      status: blocked || (x.deprecated ? "Deprecated" : "Not yet verified"),
      hash: createHash("sha256")
        .update(JSON.stringify(x))
        .update(JSON.stringify(form))
        .digest("hex"),
    });
  }
if (ops.length < 900) throw Error("Incomplete registry");
for (let [k, v] of Object.entries(forms)) write("dist/" + k + ".json", v);
write("dist/coverage.json", {
  pin,
  permissionsRevision: permissionIndex.source,
  total: ops.length,
  dynamic: ops.filter((o) => o.dynamic).length,
  operations: ops,
});
const snapshot = Object.fromEntries(ops.map((o) => [o.id, o.hash]));
if (update || !fs.existsSync("catalog.json")) {
  const old = fs.existsSync("catalog.json")
    ? JSON.parse(read("catalog.json"))
    : {};
  write("changes.json", {
    added: ops.filter((o) => !old[o.id]).map((o) => o.id),
    removed: Object.keys(old).filter((k) => !snapshot[k]),
    changed: ops
      .filter((o) => old[o.id] && old[o.id] !== o.hash)
      .map((o) => o.id),
    deprecated: ops.filter((o) => o.deprecated).map((o) => o.id),
  });
  write("pin.json", pin);
  write("catalog.json", JSON.stringify(snapshot, null, 2));
}
if (!process.env.CORE_ONLY) {
  const { build } = await import("esbuild");
  await build({
    entryPoints: ["scripts/extras.js"],
    outfile: "dist/extras.js",
    bundle: true,
    format: "esm",
    minify: true,
    platform: "browser",
  });
}
console.log(
  ops.length,
  "operations",
  ops.filter((o) => o.dynamic).length,
  "dynamic forms",
);
fs.rmSync("local.zip", { force: true });
execFileSync("zip", ["-qr", "../local.zip", "."], { cwd: "dist" });
fs.renameSync("local.zip", "dist/local.zip");
