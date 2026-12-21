import { repoName } from "./access.js";
import { actions, selection } from "./directory.js";
import { Session, redact } from "./client.js";
import {
  $,
  work,
  el,
  box,
  row,
  btn,
  notice,
  run,
  link,
  fmt,
  save,
  select,
  input,
  display,
} from "./ui.js";

let session,
  account,
  repos = [],
  orgs = [],
  idle,
  page = 1,
  context,
  monitor,
  dirty = false;
const login = $("#login"),
  shell = $("#shell"),
  pat = $("#pat"),
  picker = $("#repo"),
  search = $("#search"),
  nav = $("#nav");
if (window.top !== window.self) {
  document.body.replaceChildren();
  throw Error("Framing disabled");
}
function touch() {
  clearTimeout(idle);
  if (session) idle = setTimeout(() => disconnect("Session timed out"), 900000);
}
for (const event of ["keydown", "pointerdown", "input"])
  addEventListener(event, touch);
function disconnect(message = "") {
  session?.close();
  context?.access.clear();
  session = account = context = undefined;
  repos = [];
  orgs = [];
  page = 1;
  previous = "";
  dirty = false;
  clearTimeout(idle);
  clearInterval(monitor);
  if ($("dialog").open) $("dialog").close();
  for (let n of [nav, picker, work, $("#limit")]) n.replaceChildren();
  search.value = pat.value = $("#kind").textContent = "";
  pat.type = "password";
  $("#show").textContent = "Show";
  login.hidden = false;
  shell.hidden = true;
  notice(message, !!message);
}
addEventListener("pagehide", () => disconnect());
addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
});
$("#logout").onclick = () => {
  if (leave()) disconnect();
};
$("#stop").onclick = () => {
  session?.cancel();
  notice("Cancelled. Check GitHub before repeating a write.");
};
$("#show").onclick = () => {
  let hidden = pat.type === "password";
  pat.type = hidden ? "text" : "password";
  $("#show").textContent = hidden ? "Hide" : "Show";
};
pat.oninput = () =>
  ($("#kind").textContent = pat.value.startsWith("github_pat_")
    ? "Fine-grained token"
    : pat.value.startsWith("ghp_")
      ? "Classic token"
      : "GitHub will validate this token.");
function leave() {
  return !dirty || confirm("Discard unsaved changes?");
}
function stats(r) {
  let h = r.headers;
  if (h["x-ratelimit-limit"]) {
    $("#limit").textContent =
      h["x-ratelimit-resource"] +
      " · " +
      h["x-ratelimit-remaining"] +
      "/" +
      h["x-ratelimit-limit"];
    $("#limit").title =
      "Reset " + new Date(h["x-ratelimit-reset"] * 1000).toLocaleString();
  }
}
$("#connect").onsubmit = async (e) => {
  e.preventDefault();
  if (session) return;
  const submit = $("#submit");
  submit.disabled = true;
  submit.textContent = "Connecting…";
  try {
    if (!isSecureContext) throw Error("Use HTTPS or localhost");
    const tokenType = pat.value.trim().startsWith("github_pat_")
      ? "Fine-grained PAT"
      : pat.value.trim().startsWith("ghp_")
        ? "Classic PAT"
        : "GitHub token";
    session = new Session(
      pat.value.trim(),
      () => disconnect("Token invalid or expired. Reconnect."),
      stats,
    );
    pat.value = "";
    pat.type = "password";
    touch();
    const s = session,
      r = await s.request("/user");
    if (s !== session) return;
    account = r.data;
    if (!account.login) throw Error("Could not verify GitHub identity");
    account.scopes = r.headers["x-oauth-scopes"] || "Unverified";
    account.expiry =
      r.headers["github-authentication-token-expiration"] || "Not exposed";
    context = {
      api: s,
      tokenType,
      scopes: account.scopes,
      expiry: account.expiry,
      access: new Map(),
      get repo() {
        return picker.value;
      },
      get info() {
        return repos.find((x) => x.full_name === picker.value);
      },
      get user() {
        return account.login;
      },
      go,
      syncRepository(path, method, data) {
        if (s !== session) return;
        const matched = path.match(/^\/repos\/([\w.-]+\/[\w.-]+)$/);
        const old = matched?.[1];
        const exists =
          old &&
          repos.findIndex(
            (r) => r.full_name.toLowerCase() === old.toLowerCase(),
          );
        if (method === "DELETE" && old && exists >= 0) {
          repos.splice(exists, 1);
          picker.remove(exists);
        } else if (data?.full_name && data?.id && repoName(data.full_name)) {
          const index = repos.findIndex(
            (r) => r.id === data.id || r.full_name === data.full_name,
          );
          if (index < 0) {
            repos.push(data);
            picker.add(new Option(data.full_name, data.full_name));
          } else {
            repos[index] = data;
            picker.options[index].text = data.full_name;
            picker.options[index].value = data.full_name;
          }
        }
      },
      selectRepo(full) {
        if (session !== s || !repos.some((r) => r.full_name === full)) return;
        picker.value = full;
        return go("Overview");
      },
      dirty: (v) => (dirty = v),
    };
    login.hidden = true;
    shell.hidden = false;
    const profile = el("b", account.login);
    if (
      /^https:\/\/avatars\.githubusercontent\.com\//.test(account.avatar_url)
    ) {
      let img = el("img");
      img.alt = "";
      img.src = account.avatar_url;
      profile.prepend(img);
    }
    nav.append(profile);
    for (let name of [
      "Overview",
      "My access",
      "All tasks",
      "Repositories",
      "Files & data",
      "Actions",
      "Pages",
      "Issues",
      "Pull requests",
      "Branches",
      "Releases",
      "Security",
      "Secrets",
      "Organizations",
      "Projects",
      "Packages",
      "Codespaces",
      "Gists",
      "Notifications",
      "Search GitHub",
      "Backups",
      "Builder",
      "Automation",
      "REST explorer",
      "GraphQL",
      "Activity",
    ])
      nav.append(btn(name, () => go(name)));
    work.replaceChildren(el("p", "Discovering repositories…"));
    await run(loadRepos);
    if (s !== session) return;
    await go("Overview");
    s.request("/user/orgs?per_page=100")
      .then((r) => {
        if (s === session) {
          orgs = r.data.map((o) => o.login);
          const p = $("#orgs");
          if (p) p.textContent = orgs.join(", ") || "No visible organizations";
        }
      })
      .catch(() => {});
    monitor = setInterval(() => {
      if (!document.hidden && s === session) s.request("/user").catch(() => {});
    }, 300000);
  } catch (err) {
    disconnect(err.message);
  } finally {
    submit.disabled = false;
    submit.textContent = "Connect to GitHub →";
  }
};
async function loadRepos() {
  const s = session,
    r = await s.request("/user/repos?sort=updated&per_page=100&page=" + page);
  if (s !== session) return;
  if (page === 1) {
    repos = [];
    picker.replaceChildren();
  }
  for (let item of r.data)
    if (!repos.some((x) => x.full_name === item.full_name)) {
      repos.push(item);
      picker.add(new Option(item.full_name, item.full_name));
    }
  page++;
  if (!r.data.length) notice("No more repositories visible");
}
let previous = "";
picker.onchange = () => {
  if (!leave()) {
    picker.value = previous;
    return;
  }
  dirty = false;
  run(() => go("Overview"));
};
search.onchange = () => run(() => go("REST explorer", search.value));
addEventListener("keydown", (e) => {
  if (
    e.key === "/" &&
    !shell.hidden &&
    !$("dialog").open &&
    !["TEXTAREA", "INPUT", "SELECT"].includes(e.target.tagName)
  ) {
    e.preventDefault();
    search.focus();
  }
});
const groups = {
  Repositories: "repos",
  Actions: "actions",
  Pages: "/pages",
  Issues: "issues",
  "Pull requests": "pulls",
  Branches: "branch",
  Releases: "release",
  Security: "security",
  Organizations: "orgs",
  Projects: "projects",
  Packages: "packages",
  Codespaces: "codespaces",
  Gists: "gists",
  Notifications: "notifications",
};
async function go(name, arg = "", presets = {}) {
  if (!leave() || !context) return;
  dirty = false;
  previous = picker.value;
  const ctx = { ...context, presets },
    repo = ctx.repo,
    info = ctx.info,
    s = ctx.api;
  for (let b of nav.querySelectorAll("button"))
    b.classList.toggle("active", b.textContent === name);
  const pageRoot = el("div", null, "list");
  work.replaceChildren(el("h2", name), pageRoot);
  if (name === "My access")
    return (await import("./explorer.js")).myAccess(ctx, pageRoot);
  if (name === "Repositories") {
    const query = input("Filter loaded repositories"),
      list = el("div", null, "list");
    function render() {
      const hits = repos.filter((r) =>
        r.full_name.toLowerCase().includes(query.value.toLowerCase()),
      );
      list.replaceChildren(el("small", hits.length + " loaded matches"));
      for (const hit of hits.slice(0, 100))
        list.append(
          btn(
            hit.full_name +
              " · " +
              (hit.visibility || "visibility unknown") +
              " · " +
              hit.default_branch,
            () => ctx.selectRepo(hit.full_name),
          ),
        );
      if (hits.length > 100)
        list.append(el("small", "Narrow your filter to see more matches."));
    }
    query.oninput = render;
    render();
    pageRoot.append(
      box(
        row(
          query,
          btn("Load more repositories", async () => {
            await loadRepos();
            render();
          }),
        ),
        row(
          btn("Create personal repository", () =>
            go("REST explorer", "repos/create-for-authenticated-user"),
          ),
          btn("Create organization repository", () =>
            go("REST explorer", "repos/create-in-org"),
          ),
        ),
        list,
      ),
    );
  }
  if (name === "All tasks")
    return (await import("./explorer.js")).directory(ctx, pageRoot);
  if (name === "Overview") {
    let grid = el("div", null, "grid"),
      org = el("p", orgs.join(", ") || "Unavailable");
    org.id = "orgs";
    grid.append(
      box(
        el("small", "Repositories loaded"),
        el("h2", repos.length),
        btn("Load next 100", async () => {
          await loadRepos();
          await go(name);
        }),
      ),
      box(
        el("small", "Organizations · first 100"),
        org,
        btn("Manage", () => go("Organizations")),
      ),
      box(
        el("small", "Token scopes · classic"),
        el("p", account.scopes),
        el("small", "Expires · " + account.expiry),
      ),
    );
    const target = input("owner/repository or GitHub URL");
    async function openRepo() {
      const full = repoName(target.value);
      const data = (await s.request("/repos/" + full)).data;
      if (!pageRoot.isConnected || session !== s) return;
      if (
        !data.full_name ||
        data.full_name.toLowerCase() !== full.toLowerCase()
      )
        throw Error("Could not verify repository");
      const idx = repos.findIndex((r) => r.full_name === data.full_name);
      if (idx < 0) {
        repos.push(data);
        picker.add(new Option(data.full_name, data.full_name));
      } else repos[idx] = data;
      picker.value = data.full_name;
      await go("Overview");
    }
    pageRoot.append(
      row(target, btn("Open repository", openRepo)),
      row(
        btn("Check my access", () => go("My access"), "primary"),
        btn("Browse all GitHub tasks", () => go("All tasks")),
        btn("GraphQL builder", () => go("GraphQL")),
        btn("Refresh repositories", async () => {
          const current = picker.value;
          page = 1;
          await loadRepos();
          if (repos.some((r) => r.full_name === current))
            picker.value = current;
          await go("Overview");
        }),
      ),
      grid,
      row(
        btn(
          "New repository",
          () => go("REST explorer", "repos/create-for-authenticated-user"),
          "primary",
        ),
        btn("New issue", () => go("REST explorer", "issues/create")),
        btn("Browse files", () => go("Files & data")),
        link("Token settings ↗", "https://github.com/settings/tokens"),
      ),
    );
    if (info)
      pageRoot.append(
        box(
          el("h2", repo),
          el("p", info.description || "No description"),
          el(
            "p",
            [
              info.visibility,
              info.default_branch,
              info.size + " KB",
              "Updated " + info.updated_at,
            ].join(" · "),
          ),
          el(
            "small",
            "Account roles · " +
              Object.keys(info.permissions || {})
                .filter((k) => info.permissions[k])
                .join(", ") +
              " · Token write permission unverified",
          ),
          row(
            btn("Export metadata", () =>
              save("repository.json", redact(fmt(info))),
            ),
            btn("Edit settings", () => go("REST explorer", "repos/update")),
            link("View repository ↗", "https://github.com/" + repo),
          ),
        ),
      );
    return;
  }
  if (name === "Activity") {
    pageRoot.append(
      box(
        el(
          "p",
          s.ok + " successful · " + s.failed + " failed · latest 30 requests",
        ),
        el("pre", s.history.join("\n")),
        btn("Rate limits", () => go("REST explorer", "rate-limit/get")),
      ),
    );
    return;
  }
  if (
    name === "Files & data" ||
    name === "Backups" ||
    name === "Builder" ||
    name === "Secrets"
  )
    return (await import("./tools.js")).tools(ctx, pageRoot, name);
  if (name === "Automation")
    return (await import("./automation.js")).automation(ctx, pageRoot);
  if (name === "Actions" && repo)
    await (await import("./automation.js")).workflows(ctx, pageRoot);
  if (name === "GraphQL")
    return (await import("./explorer.js")).graphql(ctx, pageRoot);
  if (name === "Search GitHub") {
    const q = input("GitHub query"),
      type = select("Resource", [
        "repositories",
        "issues",
        "pull requests",
        "users",
        "code",
        "topics",
        "commits",
      ]),
      out = box();
    let n = 1;
    async function find(i) {
      if (!q.value.trim()) throw Error("Enter a search term");
      const pr = type.value === "pull requests";
      const r = await s.request(
        "/search/" +
          (pr ? "issues" : type.value) +
          "?q=" +
          encodeURIComponent(q.value + (pr ? " is:pr" : "")) +
          "&page=" +
          i,
      );
      n = i;
      display(out, r);
    }
    pageRoot.append(
      row(
        type,
        q,
        btn("Search", () => find(1)),
      ),
      row(
        btn("Previous", () => find(Math.max(1, n - 1))),
        btn("Next", () => find(n + 1)),
      ),
      out,
    );
    return;
  }
  const paths = {
    Actions: "actions/runs",
    Pages: "pages",
    Issues: "issues",
    "Pull requests": "pulls",
    Branches: "branches",
    Releases: "releases",
    Security: "dependabot/alerts",
  };
  if (
    (paths[name] && repo) ||
    ["Gists", "Notifications", "Codespaces", "Organizations"].includes(name)
  ) {
    const url =
      {
        Gists: "/gists",
        Notifications: "/notifications",
        Codespaces: "/user/codespaces",
        Organizations: "/user/orgs",
      }[name] || "/repos/" + repo + "/" + paths[name];
    const out = box();
    let n = 1;
    async function refresh(i) {
      const r = await s.request(url + (name === "Pages" ? "" : "?page=" + i));
      n = i;
      const data = r.data.workflow_runs || r.data.codespaces || r.data;
      if (!Array.isArray(data)) return display(out, r);
      out.replaceChildren(
        el("small", "Page " + i + " · " + data.length + " records"),
      );
      for (let x of data) {
        const d = el("details");
        d.append(
          el(
            "summary",
            [
              x.number ? "#" + x.number : "",
              x.title ||
                x.name ||
                x.login ||
                x.description ||
                x.subject?.title ||
                x.id,
              x.state || x.conclusion || x.status,
            ]
              .filter(Boolean)
              .join(" · "),
          ),
          el("pre", redact(fmt(x))),
        );
        const options = actions[name] || [];
        if (options.length)
          d.append(
            row(
              ...options.map(([title, id]) =>
                btn(title, () => go("REST explorer", id, selection(name, x))),
              ),
            ),
          );
        out.append(d);
      }
    }
    pageRoot.append(
      row(
        btn("Load " + name.toLowerCase(), () => refresh(1)),
        ...(name === "Pages"
          ? []
          : [
              btn("Previous", () => refresh(Math.max(1, n - 1))),
              btn("Next", () => refresh(n + 1)),
            ]),
      ),
      out,
    );
  }
  const explorer = el("div", null, "list");
  pageRoot.append(explorer);
  await (
    await import("./explorer.js")
  ).explore(ctx, explorer, arg || groups[name] || "");
}
