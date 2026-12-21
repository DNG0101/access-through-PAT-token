import { fieldsFor } from "./fields.js";
import { section, shortcuts } from "./directory.js";
import { save } from "./ui.js";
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
              (o.blocked ? " · " + o.blocked : o.deprecated ? " · legacy" : ""),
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
    if (
      o.id === "repos/create-for-authenticated-user" ||
      o.id === "repos/create-in-org"
    )
      card.append(
        el(
          "p",
          "Choose a name, visibility and initialization. Set auto_init to true to start with a README and a default branch.",
        ),
      );
    const [owner, repo] = ctx.repo.split("/"),
      defaults = { owner, repo, username: ctx.user, ...ctx.presets };
    if (o.deprecated)
      card.append(
        el(
          "b",
          "Legacy operation. GitHub may return 404 or 410 if this endpoint has been retired.",
        ),
      );
    function field(...args) {
      return fieldsFor(card, ...args);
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
    const asset = o.transport === "asset",
      markdown = o.transport === "markdown";
    const file = input("Release asset");
    file.type = "file";
    const text = input("Markdown text", "", 8);
    if (asset) {
      card.append(
        label("Choose the release file", file),
        el(
          "small",
          "Binary upload to uploads.github.com. Browser cross-origin rules may prevent this operation.",
        ),
      );
      file.onchange = () => {
        const name = card.querySelector('[aria-label="name"]');
        if (name && file.files[0]) name.value = file.files[0].name;
      };
    } else if (markdown) card.append(label("Markdown text", text));
    else if (Object.keys(body).length || form.required) {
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
        ...(o.method === "GET" ? ["application/octet-stream"] : []),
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
      if (asset || markdown) {
        const data = asset ? file.files[0] : text.value;
        if (!data) throw Error("Supply the request content");
        if (markdown && new Blob([data]).size > 400 * 1024)
          throw Error("Markdown exceeds 400 KB");
        const summary = asset
          ? "Upload to https://uploads.github.com" +
            path +
            "\n" +
            data.name +
            " · " +
            data.size +
            " bytes"
          : "Render Markdown\n" + data;
        if (redact(summary) !== summary)
          throw Error("Remove credentials from the request");
        preview.textContent = summary;
        return { path, data, summary, target: p.repo || ctx.user };
      }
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
      if (r.data instanceof Blob) {
        out.replaceChildren(
          el("b", "HTTP " + r.status + " · " + r.data.size + " bytes"),
          btn("Save binary response", () =>
            save("github-response.bin", r.data),
          ),
        );
        return;
      }
      display(out, r);
      if (o.method !== "GET" && o.method !== "HEAD") ctx.access?.clear();
      if (
        [
          "repos/get",
          "repos/create-for-authenticated-user",
          "repos/create-in-org",
          "repos/create-using-template",
          "repos/create-fork",
          "repos/update",
          "repos/delete",
        ].includes(o.id)
      ) {
        ctx.syncRepository?.(path, o.method, r.data);
        if (r.data?.full_name)
          out.prepend(
            btn(
              "Open " + r.data.full_name,
              () => ctx.selectRepo(r.data.full_name),
              "primary",
            ),
          );
        if (o.id === "repos/delete" || o.id === "repos/update")
          card.querySelectorAll("button").forEach((button) => {
            if (button.textContent === "Execute") button.remove();
          });
      }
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
        ...(asset || markdown
          ? []
          : [
              language,
              btn("Copy example", async () => {
                const { path, data } = prepare();
                await navigator.clipboard.writeText(
                  example(language.value, o.method, path, data),
                );
                notice("Copied without authentication");
              }),
            ]),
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
    btn("Browse GraphQL queries and mutations", async () => {
      const builder = await import("./graph.js");
      await builder.build(ctx, root, query, vars);
    }),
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

export async function directory(ctx, root) {
  const ops = (registry ??= (await json("coverage")).operations);
  const search = input("What do you want to do?"),
    method = select("Task type", [
      "All tasks",
      "Read",
      "Change",
      "Fine-grained listed",
      "Legacy",
      "Other authentication",
    ]),
    grid = el("div", null, "grid directory"),
    count = el("small");
  const go = (o) => ctx.go("REST explorer", o.id);
  const common = el("div", null, "grid directory");
  for (const [title, ids] of Object.entries(shortcuts)) {
    const items = ids.map((id) => ops.find((o) => o.id === id)).filter(Boolean);
    common.append(
      box(el("h3", title), ...items.map((o) => btn(o.title, () => go(o)))),
    );
  }
  root.append(
    el(
      "p",
      "Choose a task to open its form. Check the repository and permissions before submitting. Changes require review.",
    ),
    row(search, method),
    count,
    common,
    grid,
  );
  function render() {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    common.hidden = !!search.value || method.selectedIndex !== 0;
    const groups = new Map();
    let hits = 0;
    for (const o of ops) {
      const title = section(o),
        read = o.method === "GET" || o.method === "HEAD";
      if (
        ![
          true,
          read && !o.blocked,
          !read && !o.blocked,
          o.fineGrained,
          o.deprecated,
          o.blocked,
        ][method.selectedIndex]
      )
        continue;
      const keywords = [title, o.title, o.id, o.method, o.path, o.permissions]
        .join(" ")
        .toLowerCase();
      if (!terms.every((t) => keywords.includes(t))) continue;
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(o);
      hits++;
    }
    count.textContent =
      hits +
      (hits === 1 ? " matching operation · " : " matching operations · ") +
      ops.filter((o) => o.dynamic).length +
      " forms · permissions depend on token and target";
    grid.replaceChildren();
    for (const [title, items] of [...groups].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const group = el("details", null, "nested"),
        list = el("div", null, "list");
      group.append(el("summary", title + " · " + items.length), list);
      group.ontoggle = () => {
        if (group.open && !list.childElementCount)
          for (const o of items)
            list.append(
              btn(
                o.method + " · " + o.title + (o.deprecated ? " (legacy)" : ""),
                () => go(o),
              ),
            );
      };
      group.open = hits <= 40;
      grid.append(group);
    }
    if (!hits)
      grid.append(
        el(
          "p",
          "No matching REST operations. Try a shorter search or use the GraphQL builder.",
        ),
      );
  }
  search.oninput = method.onchange = render;
  render();
}

export async function myAccess(ctx, root) {
  const { checks, checkPath, accessResult } = await import("./access.js");
  const ops = (registry ??= (await json("coverage")).operations);
  const lookup = new Map(ops.map((o) => [o.id, o]));
  const verified = ctx.access;
  const scope = select("Check target", ["Selected repository", "Account"]);
  if (!ctx.repo) scope.selectedIndex = 1;
  const list = el("div", null, "grid"),
    summary = el("p"),
    progress = el("small");
  progress.setAttribute("role", "status");
  let entries = [],
    busy = false;
  const batch = btn("Check reads", () => verify(entries), "primary");
  function render() {
    list.replaceChildren();
    const repository = scope.selectedIndex === 0;
    entries = [];
    for (const [name, id, related] of checks) {
      const op = lookup.get(id),
        next = lookup.get(related);
      if (
        !op ||
        op.path.includes("{owner}") !== repository ||
        (repository && !ctx.repo)
      )
        continue;
      const path = checkPath(op, ctx.repo);
      const result = el("p", verified.get(path) || "Not checked");
      const single = btn("Check " + name, () => verify([entry]));
      const entry = { path, result, single };
      entries.push(entry);
      const options = el("details");
      options.append(
        el("summary", "Permissions and related task"),
        el("p", op.permissions),
      );
      if (next)
        options.append(
          btn(next.title, () =>
            related === "actions/create-or-update-repo-secret"
              ? ctx.go("Secrets")
              : ctx.go("REST explorer", related),
          ),
          el(
            "small",
            "Access to this separate task is unverified. " + next.permissions,
          ),
        );
      list.append(
        box(
          el("b", name),
          result,
          row(
            single,
            btn("Open task", () => ctx.go("REST explorer", id)),
          ),
          options,
        ),
      );
    }
    batch.disabled = !entries.length;
    summary.textContent = entries.length
      ? (repository ? ctx.repo : ctx.user) +
        " · " +
        entries.length +
        " read checks available. Each uses one GET request."
      : "Select a repository to check its access.";
    tally();
  }
  function tally() {
    progress.textContent =
      entries.filter((e) => verified.get(e.path)?.startsWith("Read confirmed"))
        .length +
      " confirmed · " +
      entries.filter((e) => verified.has(e.path)).length +
      " checked";
  }
  async function verify(items) {
    if (busy) return;
    busy = true;
    const signal = ctx.api.signal;
    const buttons = [batch, scope, ...entries.map((e) => e.single)];
    buttons.forEach((b) => (b.disabled = true));
    try {
      for (const e of items) {
        if (!root.isConnected || signal.aborted) break;
        e.result.textContent = "Checking…";
        let stop = false;
        try {
          const r = await ctx.api.request(e.path);
          e.result.textContent = accessResult(r.status, r.headers);
          stop = r.headers["x-ratelimit-remaining"] === "0";
        } catch (err) {
          if (signal.aborted) {
            e.result.textContent = verified.get(e.path) || "Cancelled";
            break;
          }
          e.result.textContent = accessResult(
            err.status,
            err.headers,
            err.limited,
          );
          stop =
            !err.status ||
            err.limited ||
            err.status === 401 ||
            err.status >= 500;
        }
        if (!root.isConnected) break;
        verified.set(e.path, e.result.textContent);
        tally();
        if (stop) {
          progress.textContent += " · stopped early";
          break;
        }
      }
    } finally {
      buttons.forEach((b) => (b.disabled = false));
      busy = false;
    }
  }
  root.append(
    box(
      el("b", ctx.user + " · " + ctx.tokenType),
      el(
        "small",
        "Classic scopes · " + ctx.scopes + " · Expires " + ctx.expiry,
      ),
      el(
        "p",
        "Read checks only verify the indicated request. Public data can be readable with no extra permissions. Writes are never tested automatically.",
      ),
      row(
        scope,
        batch,
        btn("All tasks", () => ctx.go("All tasks")),
      ),
      summary,
      progress,
    ),
    list,
  );
  scope.onchange = render;
  render();
}
