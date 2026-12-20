import {
  el,
  box,
  row,
  label,
  btn,
  select,
  input,
  link,
  approve,
  display,
  fmt,
  run,
  notice,
} from "./ui.js";
import { route, validate } from "./forms.js";
import { redact } from "./client.js";
let registry;
async function json(path) {
  const r = await fetch("./" + path + ".json", { credentials: "omit" });
  if (!r.ok) throw Error("Catalog unavailable");
  return r.json();
}
export async function explore(ctx, root, q) {
  const ops = (registry ??= (await json("coverage")).operations);
  const search = input("Find operation, path or ID", q),
    category = select("Category", [
      "All categories",
      ...new Set(ops.map((o) => o.category)),
    ]),
    method = select("Method", [
      "All methods",
      "GET",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "HEAD",
    ]),
    compat = select("Compatibility", [
      "All operations",
      "Dynamic forms",
      "Excluded",
      "Fine-grained listed",
    ]),
    list = el("div", null, "list"),
    editor = el("div", null, "list");
  root.append(row(search, category, method, compat), editor, list);
  let timer,
    index = 0;
  function filter() {
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    const hits = ops.filter(
      (o) =>
        (!category.selectedIndex || o.category === category.value) &&
        (!method.selectedIndex || o.method === method.value) &&
        (compat.selectedIndex === 3
          ? o.fineGrained
          : !compat.selectedIndex ||
            o.dynamic === (compat.selectedIndex === 1)) &&
        terms.every((t) =>
          (o.id + " " + o.path + " " + o.title).toLowerCase().includes(t),
        ),
    );
    list.replaceChildren(
      el("small", hits.length + " operations · " + ops.length + " in catalog"),
    );
    function more(offset) {
      for (let o of hits.slice(offset, offset + 35))
        list.append(
          btn(
            o.method +
              " · " +
              o.title +
              "   " +
              o.path +
              (o.blocked ? " · " + o.blocked : ""),
            () => open(o),
          ),
        );
      if (hits.length > offset + 35) {
        const b = btn("Load more", () => {
          b.remove();
          more(offset + 35);
        });
        list.append(b);
      }
    }
    more(0);
  }
  async function open(o) {
    const current = ++index;
    editor.replaceChildren(el("p", "Loading definition…"));
    const form = (await json(o.category))[o.id];
    if (current !== index) return;
    const card = box(
      row(
        el("h2", o.title),
        btn("Close", () => editor.replaceChildren()),
      ),
      el("pre", o.method + " " + o.path),
      el(
        "p",
        o.blocked ||
          "Permission unverified · " +
            o.pat +
            " · " +
            o.permissions +
            ". Check token type, role, organization policy and plan.",
      ),
    );
    if (o.docs?.startsWith("https://docs.github.com/"))
      card.append(link("GitHub documentation ↗", o.docs));
    const details = el("details");
    details.append(
      el("summary", "Description and schema"),
      el("pre", form.description),
      el("pre", fmt(form)),
    );
    card.append(details);
    editor.replaceChildren(card);
    editor.scrollIntoView({ block: "start" });
    if (o.blocked) return;
    if (/codespaces|billing|runner/.test(o.id))
      card.append(el("b", "Compute and storage may incur charges."));
    if (o.category === "gists")
      card.append(
        el("b", "Secret gists are accessible to anyone with the link."),
      );
    if (o.category === "actions")
      card.append(
        el(
          "b",
          "Dispatch and rerun can execute code. Review workflow files and permissions first.",
        ),
      );
    const [owner, repo] = ctx.repo.split("/"),
      defaults = { owner, repo, username: ctx.user };
    function field(name, s, required, value = "", desc = "") {
      const type = [s.type].flat()[0],
        options = s.enum || (type === "boolean" ? [true, false] : null);
      const complex =
        ["array", "object"].includes(type) ||
        (!type && s.oneOf && !s.oneOf.some((x) => x.type === "string"));
      let node = options
        ? select(name, ["", ...options])
        : input(name, value ?? "", complex || name === "body" ? 4 : 0);
      if (!options && s.default !== undefined)
        node.placeholder = "Default · " + String(s.default);
      const l = label(
        name + (required ? " *" : "") + (complex ? " (JSON)" : ""),
        node,
      );
      l.title = desc;
      card.append(l);
      return () => {
        if (node.value === "") return undefined;
        const v =
          complex || ["number", "integer", "boolean"].includes(type)
            ? JSON.parse(node.value)
            : node.value;
        validate(v, s, name);
        return v;
      };
    }
    let params = form.params.map((p) => [
      p.name,
      field(
        p.name,
        p.schema,
        p.required,
        p.in === "path" ? defaults[p.name] : "",
        p.description,
      ),
    ]);
    const body = form.body,
      fields = [];
    const raw = input("Optional JSON body override", "", 6);
    if (Object.keys(body).length || form.required) {
      card.append(el("b", "Request body"));
      for (const [name, s] of Object.entries(body.properties || {}))
        fields.push([name, field(name, s, body.required?.includes(name))]);
      card.append(
        label("JSON override · takes priority over body fields", raw),
      );
    }
    function values(items) {
      return Object.fromEntries(
        items.map(([k, f]) => [k, f()]).filter(([, v]) => v !== undefined),
      );
    }
    const preview = el("pre"),
      out = box(),
      accept = select("Response format", [
        "application/vnd.github+json",
        "application/vnd.github.diff",
        "application/vnd.github.patch",
        "application/vnd.github.raw+json",
      ]);
    const language = select("Example language", [
      "cURL",
      "JavaScript",
      "Python",
      "PowerShell",
      "C#",
    ]);
    function prepare() {
      const p = values(params),
        path = route(o, form, p);
      let data = raw.value.trim() ? JSON.parse(raw.value) : values(fields);
      if (!raw.value.trim() && !Object.keys(data).length && !form.required)
        data = undefined;
      if (data !== undefined) validate(data, body);
      const summary =
        o.method + " " + path + "\n" + (data === undefined ? "" : fmt(data));
      if (redact(summary) !== summary)
        throw Error("Remove sensitive credentials from request data.");
      preview.textContent = summary;
      return {
        path,
        data,
        summary,
        target: p.repo || p.org || p.username || data?.name || o.id,
      };
    }
    async function execute() {
      const { path, data, summary, target } = prepare(),
        media = accept.value;
      if (!["GET", "HEAD"].includes(o.method)) {
        let extra = "";
        if (data?.content && o.path.includes("/contents/")) {
          try {
            extra =
              "\nDecoded file\n" +
              new TextDecoder().decode(
                Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0)),
              );
          } catch {
            throw Error("Invalid Base64");
          }
        }
        if (!(await approve(String(target), summary + extra))) return;
      }
      const r = await ctx.api.request(path, o.method, data, media);
      display(out, r);
      out.prepend(
        el(
          "small",
          (o.method === "GET" ? "Read available" : "Write accepted") +
            " for this request only. " +
            (r.headers["x-accepted-github-permissions"] || ""),
        ),
      );
      if (r.headers.link)
        for (let [, url, rel] of r.headers.link.matchAll(
          /<([^>]+)>; rel="(next|prev)"/g,
        )) {
          const u = new URL(url);
          if (u.origin === "https://api.github.com")
            out.append(
              btn(rel, () => {
                for (let l of card.querySelectorAll("label")) {
                  const n = l.firstChild.textContent.split(" ")[0];
                  if (
                    ["page", "before", "after", "since"].includes(n) &&
                    u.searchParams.has(n)
                  )
                    l.lastChild.value = u.searchParams.get(n);
                }
                return execute();
              }),
            );
        }
    }
    card.append(
      accept,
      row(
        btn("Preview", prepare),
        btn("Execute", execute, "primary"),
        language,
        btn("Copy example", async () => {
          const { path, data } = prepare();
          await navigator.clipboard.writeText(
            example(language.value, o.method, path, data),
          );
          notice("Copied without authentication");
        }),
      ),
      preview,
      out,
    );
  }
  for (let n of [category, method, compat]) n.onchange = filter;
  search.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(filter, 150);
  };
  filter();
  const match = ops.find((o) => o.id === q);
  if (match) await open(match);
}
function example(lang, method, path, data) {
  const url = JSON.stringify("https://api.github.com" + path),
    body = JSON.stringify(JSON.stringify(data ?? null)),
    quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
  const payload =
    data === undefined ? "" : " --data " + quote(JSON.stringify(data));
  return {
    cURL:
      "curl -X " +
      method +
      " " +
      quote(JSON.parse(url)) +
      " -H 'Content-Type: application/json'" +
      payload,
    JavaScript:
      "await fetch(" +
      url +
      ', {method:"' +
      method +
      '", headers:{"Content-Type":"application/json"}' +
      (payload ? ", body:" + body : "") +
      "})",
    Python:
      'import requests\nrequests.request("' +
      method +
      '", ' +
      url +
      (payload ? ", data=" + body : "") +
      ")",
    PowerShell:
      "Invoke-RestMethod -Method " +
      method +
      " -Uri '" +
      JSON.parse(url).replaceAll("'", "''") +
      "'" +
      (payload
        ? " -ContentType application/json -Body '" +
          JSON.stringify(data).replaceAll("'", "''") +
          "'"
        : ""),
    "C#":
      'using var client = new HttpClient();\nawait client.SendAsync(new HttpRequestMessage(new HttpMethod("' +
      method +
      '"), ' +
      url +
      ")" +
      (payload
        ? " { Content = new StringContent(" +
          body +
          ', System.Text.Encoding.UTF8, "application/json") }'
        : "") +
      ");",
  }[lang];
}
export function graphql(ctx, root) {
  const templates = {
    Viewer: "query {viewer {login name} rateLimit {cost remaining resetAt}}",
    Repositories:
      "query($after:String){viewer{repositories(first:20,after:$after){nodes{nameWithOwner} pageInfo{endCursor hasNextPage}}} rateLimit{cost remaining}}",
    Organizations: "query {viewer{organizations(first:20){nodes{login}}}}",
    Projects: "query {viewer{projectsV2(first:20){nodes{id title url}}}}",
    Issues: "query {viewer{issues(first:20){nodes{title url state}}}}",
    "Pull requests":
      "query {viewer{pullRequests(first:20){nodes{title url state}}}}",
    Schema: "query {__schema{types{name description}}}",
  };
  const t = select("Template", Object.keys(templates)),
    query = input("GraphQL document", templates.Viewer, 12),
    vars = input("Variables", "{}", 4),
    out = box();
  t.onchange = () => {
    query.value = templates[t.value];
    vars.value = "{}";
  };
  async function execute() {
    const body = { query: query.value, variables: JSON.parse(vars.value) };
    if (
      !body.query.trim() ||
      !body.variables ||
      typeof body.variables !== "object" ||
      Array.isArray(body.variables)
    )
      throw Error("Provide a document and JSON variables object");
    if (
      !/^\s*(query\b|\{)/.test(body.query) ||
      /\bmutation\b/i.test(body.query)
    ) {
      if (!(await approve(ctx.user, fmt(body)))) return;
    }
    const r = await ctx.api.request("/graphql", "POST", body);
    display(out, r);
    if (r.data.errors)
      notice(
        "GitHub returned GraphQL errors. Review partial data before retrying.",
        true,
      );
    const cursor = r.data.data?.viewer?.repositories?.pageInfo;
    if (cursor?.hasNextPage)
      out.append(
        btn("Next repositories", () => {
          vars.value = fmt({ ...body.variables, after: cursor.endCursor });
          return execute();
        }),
      );
  }
  root.append(
    box(
      t,
      label("Query or mutation", query),
      label("Variables", vars),
      row(
        link(
          "GraphQL reference ↗",
          "https://docs.github.com/graphql/reference",
        ),
        btn("Run GraphQL", execute, "primary"),
      ),
    ),
    out,
  );
}
