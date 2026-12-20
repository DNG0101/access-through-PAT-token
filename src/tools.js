import {
  el,
  box,
  row,
  label,
  btn,
  select,
  input,
  approve,
  fmt,
  notice,
  display,
  save,
  run,
} from "./ui.js";
import { segment, encode, decode, bytesToBase64, branchName } from "./forms.js";
import { redact } from "./client.js";
const extras = () => import("./extras.js");
const pathOf = (p) => p.split("/").map(segment).join("/");
export async function tools(ctx, root, name) {
  const repo = ctx.repo,
    base = "/repos/" + repo,
    api = ctx.api;
  if (name === "Secrets") return secrets(ctx, root);
  if (!repo) throw Error("Select a repository first");
  const branch = input("Branch", ctx.info.default_branch),
    message = input("Commit message", "Update project files");
  const contents = (p) => base + "/contents/" + pathOf(p);
  const read = async (p, ref) =>
    (await api.request(contents(p) + "?ref=" + encodeURIComponent(ref))).data;
  async function commit(files, expected) {
    const ref = branch.value,
      commitMessage = message.value;
    if (!commitMessage.trim() || !files.length)
      throw Error("Choose files and enter a commit message");
    const refPath = pathOf(ref),
      tip = async () =>
        (await api.request(base + "/git/ref/heads/" + refPath)).data.object.sha;
    const parent = await tip();
    if (expected && parent !== expected)
      throw Error("Branch changed. Reload before committing.");
    const tree = (await api.request(base + "/git/commits/" + parent)).data.tree
      .sha;
    const names = new Set();
    for (let f of files) {
      pathOf(f.path);
      if (names.has(f.path)) throw Error("Duplicate file path");
      names.add(f.path);
      if (f.content && redact(f.content) !== f.content)
        throw Error("Remove detected credentials before committing");
    }
    const summary =
      repo +
      " @ " +
      ref +
      " · " +
      parent +
      "\nExisting paths will be replaced. Workflow changes may run code.\n" +
      commitMessage +
      "\n" +
      files
        .map(
          (f) =>
            f.path +
            "\n" +
            (f.bytes
              ? "Binary file · " + f.bytes.length + " bytes"
              : (f.content ??
                (f.sha === null ? "DELETE" : "Existing blob " + f.sha))),
        )
        .join("\n");
    if (!(await approve(repo, summary))) return;
    if (parent !== (await tip())) throw Error("Branch changed. Review again.");
    const entries = [];
    for (const f of files) {
      if (f.bytes) {
        const blob = await api.request(base + "/git/blobs", "POST", {
          encoding: "base64",
          content: bytesToBase64(f.bytes),
        });
        if (!blob.data.sha) throw Error("GitHub did not return a blob SHA");
        entries.push({ path: f.path, sha: blob.data.sha });
      } else entries.push(f);
    }
    const newTree = (
      await api.request(base + "/git/trees", "POST", {
        base_tree: tree,
        tree: entries.map((f) => ({ mode: "100644", type: "blob", ...f })),
      })
    ).data;
    const c = (
      await api.request(base + "/git/commits", "POST", {
        message: commitMessage,
        tree: newTree.sha,
        parents: [parent],
      })
    ).data;
    await api.request(base + "/git/refs/heads/" + refPath, "PATCH", {
      sha: c.sha,
      force: false,
    });
    notice("Committed " + c.sha);
    ctx.dirty(false);
    return true;
  }
  if (name === "Backups") return backups(ctx, root, branch, message, commit);
  if (name === "Builder") return builder(root, branch, message, commit);
  const path = input("File or folder path"),
    area = input("UTF-8 file content", "", 20),
    pane = el("div", null, "list"),
    actions = el("div", null, "list"),
    filter = input("Filter directory"),
    branchList = select("Select branch", ["Select branch"]);
  let generation = 0,
    opened = null,
    changed = false;
  function mark(value = true) {
    changed = value;
    ctx.dirty(value);
  }
  area.oninput = () => mark();
  function reset() {
    if (changed && !confirm("Discard changes?")) return false;
    mark(false);
    generation++;
    opened = null;
    pane.replaceChildren();
    actions.replaceChildren();
    area.value = "";
    return true;
  }
  async function browse(p, ref = branch.value) {
    if (!reset()) return;
    const current = generation;
    path.value = p;
    const r = await api.request(
        base +
          "/contents" +
          (p ? "/" + pathOf(p) : "") +
          "?ref=" +
          encodeURIComponent(ref),
      ),
      data = r.data;
    if (current !== generation || !root.isConnected) return;
    if (Array.isArray(data)) {
      const list = el("div", null, "list");
      function render() {
        list.replaceChildren();
        for (let f of data.filter((f) =>
          f.name.toLowerCase().includes(filter.value.toLowerCase()),
        ))
          list.append(
            btn(
              (f.type === "dir" ? "▸ " : "") + f.name + " · " + f.size + " B",
              () => browse(f.path),
            ),
          );
      }
      filter.value = "";
      filter.oninput = render;
      render();
      pane.append(filter, list);
      return;
    }
    if (data.encoding !== "base64" || data.type !== "file")
      throw Error(
        "Only small regular files can be edited. Use Git blobs for larger files.",
      );
    const bytes = Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0));
    pane.append(
      row(
        el("small", data.size + " B · " + data.sha),
        btn("Download", () => save(data.name, bytes)),
        btn("History", async () =>
          display(
            actions,
            await api.request(
              base +
                "/commits?path=" +
                encodeURIComponent(p) +
                "&sha=" +
                encodeURIComponent(ref),
            ),
          ),
        ),
      ),
    );
    try {
      area.value = decode(data.content);
      if (area.value.includes("\0")) throw Error();
    } catch {
      pane.append(el("p", "Binary file · download only"));
      return;
    }
    opened = { p, ref, sha: data.sha, text: area.value };
    edit();
  }
  function edit() {
    const find = input("Find"),
      replace = input("Replace"),
      dest = input("New path"),
      preview = el("pre");
    function current() {
      if (opened && (opened.ref !== branch.value || opened.p !== path.value))
        throw Error("Reopen file after changing path or branch");
    }
    async function write(del) {
      current();
      const p = path.value,
        ref = branch.value,
        text = area.value,
        sha = opened?.sha;
      if (!message.value.trim() || (del && !sha))
        throw Error("Choose a file and commit message");
      const url = contents(p),
        body = {
          branch: ref,
          message: message.value,
          sha,
          ...(del ? {} : { content: encode(text) }),
        };
      if (!del && redact(text) !== text)
        throw Error("Remove recognized credentials before saving");
      if (
        !(await approve(
          repo,
          (del ? "DELETE " : "SAVE ") +
            repo +
            "/" +
            p +
            " @ " +
            ref +
            "\n" +
            body.message +
            "\nPrevious\n" +
            (opened?.text || "") +
            "\nNew\n" +
            (del ? "Deleted" : text),
        ))
      )
        return;
      const currentGeneration = generation;
      await api.request(url, del ? "DELETE" : "PUT", body);
      if (
        !root.isConnected ||
        generation !== currentGeneration ||
        text !== area.value
      ) {
        notice("Commit accepted. Reload and compare before saving again.");
        return;
      }
      mark(false);
      notice("GitHub accepted the commit");
      await browse(del ? p.split("/").slice(0, -1).join("/") : p);
    }
    pane.append(
      area,
      row(
        find,
        replace,
        btn("Replace all", () => {
          if (find.value) {
            area.value = area.value.replaceAll(find.value, () => replace.value);
            mark();
          }
        }),
      ),
      row(
        btn("Format JSON", () => {
          area.value = fmt(JSON.parse(area.value));
          mark();
        }),
        btn("Remove duplicate JSON rows", () => {
          const arr = JSON.parse(area.value);
          area.value = fmt(
            [...new Set(arr.map((x) => fmt(x)))].map((s) => JSON.parse(s)),
          );
          mark();
        }),
        btn("Validate YAML", async () => {
          (await extras()).parse(area.value);
          notice("Valid YAML");
        }),
        btn("Full screen", () => pane.requestFullscreen()),
      ),
      message,
      row(
        btn("Review and save", () => write(false), "primary"),
        ...(opened ? [btn("Delete file", () => write(true), "danger")] : []),
      ),
      preview,
    );
    if (opened) {
      async function transfer(move) {
        current();
        const ref = branch.value,
          head = (await api.request(base + "/git/ref/heads/" + pathOf(ref)))
            .data.object.sha;
        if ((await read(opened.p, head)).sha !== opened.sha)
          throw Error("Source changed");
        if (
          await commit(
            [
              { path: dest.value, sha: opened.sha },
              ...(move ? [{ path: opened.p, sha: null }] : []),
            ],
            head,
          )
        )
          await browse(dest.value);
      }
      const version = input("Commit SHA");
      pane.append(
        row(
          dest,
          btn("Copy committed file", () => transfer(false)),
          btn("Move", () => transfer(true)),
        ),
        row(
          version,
          btn("Load earlier version", async () => {
            const f = await read(opened.p, version.value);
            area.value = decode(f.content);
            mark();
          }),
        ),
      );
    }
  }
  const upload = input("Upload files"),
    folder = input("Target folder (optional)"),
    newBranch = input("New branch name");
  async function createBranch() {
    if (changed) throw Error("Save your edits before switching branches.");
    const source = branch.value,
      name = newBranch.value,
      ref = branchName(name);
    const sha = (await api.request(base + "/git/ref/heads/" + pathOf(source)))
      .data.object.sha;
    if (
      !(await approve(
        repo,
        "Create " + ref + " in " + repo + " from " + source + " at " + sha,
      ))
    )
      return;
    await api.request(base + "/git/refs", "POST", { ref, sha });
    notice("Branch created");
    branch.value = name;
    newBranch.value = "";
    await browse("");
  }
  upload.type = "file";
  upload.multiple = true;
  root.append(
    el(
      "p",
      "Committed files remain in history. Review private data before saving. Use a slash in a new file path to create folders.",
    ),
    row(
      branch,
      branchList,
      btn("List branches", async () => {
        let r = await api.request(base + "/branches?per_page=100");
        for (let b of r.data) branchList.add(new Option(b.name, b.name));
      }),
    ),
    row(newBranch, btn("Create branch", createBranch)),
    row(
      path,
      btn("Open", () => browse(path.value)),
      btn("Root", () => browse("")),
      btn("Up", () => browse(path.value.split("/").slice(0, -1).join("/"))),
      btn("New file", () => {
        if (reset()) {
          path.value = "";
          edit();
          path.focus();
        }
      }),
    ),
    row(
      upload,
      folder,
      btn("Review file uploads", async () => {
        if (changed) throw Error("Save your edits before uploading files.");
        const selected = [...upload.files];
        if (!selected.length) throw Error("Select files to upload");
        if (selected.reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024)
          throw Error("Select up to 25 MiB at a time for browser uploads");
        const prefix = folder.value.replace(/\/+$/, "");
        const files = await Promise.all(
          selected.map(async (f) => {
            const path = (prefix ? prefix + "/" : "") + f.name;
            const bytes = new Uint8Array(await f.arrayBuffer());
            const content = new TextDecoder("utf-8", {
              ignoreBOM: true,
            }).decode(bytes);
            if (redact(content) !== content)
              throw Error("Remove detected credentials from " + f.name);
            if (content.includes("\uFFFD") || content.includes("\0")) {
              if (path.startsWith(".github/workflows/"))
                throw Error("Workflows must be readable text");
              return { path, bytes };
            }
            return { path, content };
          }),
        );
        if (await commit(files)) {
          upload.value = "";
          await browse(prefix);
        }
      }),
    ),
    pane,
    actions,
  );
  branchList.onchange = () => {
    if (branchList.selectedIndex) {
      branch.value = branchList.value;
      run(() => browse(""));
    }
  };
  await browse("");
}
async function secrets(ctx, root) {
  const scope = select("Scope", [
      "Repository",
      "Organization",
      "Environment",
      "User",
    ]),
    service = select("Service", [
      "actions",
      "dependabot",
      "codespaces",
      "agents",
    ]),
    owner = input("Organization or environment"),
    name = input("Secret name"),
    value = input("Secret value"),
    visibility = select("Organization visibility", ["private", "all"]),
    out = box();
  value.type = "password";
  value.autocomplete = "new-password";
  function path() {
    const repo = "/repos/" + ctx.repo;
    if (scope.value === "Organization")
      return "/orgs/" + segment(owner.value) + "/" + service.value + "/secrets";
    if (scope.value === "User") return "/user/codespaces/secrets";
    if (!ctx.repo) throw Error("Select a repository");
    return (
      repo +
      (scope.value === "Environment"
        ? "/environments/" + segment(owner.value)
        : "/" + service.value) +
      "/secrets"
    );
  }
  async function change(del) {
    const p = path(),
      url = p + "/" + segment(name.value),
      target = name.value,
      vis = visibility.value,
      org = scope.value === "Organization";
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(target) || /^github_/i.test(target))
      throw Error("Invalid secret name");
    if (!del && !value.value) throw Error("Enter a secret");
    if (
      !(await approve(
        target,
        (del ? "Delete " : "Create or replace ") +
          url +
          (org ? " visibility " + vis : ""),
      ))
    )
      return;
    let body;
    if (!del) {
      try {
        const lib = await extras(),
          key = (await ctx.api.request(p + "/public-key")).data;
        body = {
          key_id: key.key_id,
          encrypted_value: await lib.seal(value.value, key.key),
          ...(org ? { visibility: vis } : {}),
        };
      } finally {
        value.value = "";
      }
    }
    display(out, await ctx.api.request(url, del ? "DELETE" : "PUT", body));
  }
  root.append(
    box(
      el(
        "p",
        "Stored values cannot be retrieved. Values are encrypted locally with GitHub’s public key. User scope uses Codespaces. Environment scope uses Actions.",
      ),
      row(scope, service),
      owner,
      label("Organization visibility", visibility),
      name,
      value,
      row(
        btn("List names", async () =>
          display(out, await ctx.api.request(path())),
        ),
        btn("Encrypt and save", () => change(false), "primary"),
        btn("Delete", () => change(true), "danger"),
      ),
    ),
    out,
  );
}
async function digest(text) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
}
function backups(ctx, root, branch, message, commit) {
  const choices = [
      "metadata",
      "issues",
      "pulls",
      "releases",
      "labels",
      "milestones",
      "actions/workflows",
    ],
    checks = choices.map((k) => {
      let e = input(k);
      e.type = "checkbox";
      e.checked = k === "metadata";
      return e;
    }),
    paths = input("Text file paths, one per line", "", 4),
    out = box(),
    file = input("Backup JSON");
  file.type = "file";
  async function create(zip) {
    const base = "/repos/" + ctx.repo,
      data = {
        repo: ctx.repo,
        time: new Date().toISOString(),
        branch: branch.value,
        records: {},
        files: [],
      };
    for (let k of choices.filter((_, i) => checks[i].checked)) {
      const url = base + (k === "metadata" ? "" : "/" + k);
      if (k === "metadata") {
        data.records[k] = (await ctx.api.request(url)).data;
        continue;
      }
      data.records[k] = [];
      for (let i = 1; ; i++) {
        const r = await ctx.api.request(
          url +
            "?per_page=100&page=" +
            i +
            (["issues", "pulls", "milestones"].includes(k) ? "&state=all" : ""),
        );
        data.records[k].push(...(r.data.workflows || r.data));
        if (!r.headers.link?.includes('rel="next"')) break;
      }
    }
    for (let path of paths.value.split("\n").filter(Boolean)) {
      const f = (
        await ctx.api.request(
          base +
            "/contents/" +
            pathOf(path) +
            "?ref=" +
            encodeURIComponent(data.branch),
        )
      ).data;
      if (f.encoding !== "base64") throw Error("Choose small UTF-8 files only");
      data.files.push({ path, content: decode(f.content) });
    }
    const text = fmt(data);
    if (redact(text) !== text)
      throw Error("Possible credentials in backup. Review selection.");
    const manifest = fmt({ sha256: await digest(text), data });
    save(
      zip ? "snapshot.zip" : "snapshot.json",
      zip ? (await extras()).archive({ "snapshot.json": manifest }) : manifest,
    );
  }
  async function preview() {
    const { sha256, data } = JSON.parse(await file.files[0].text());
    if (sha256 !== (await digest(fmt(data)))) throw Error("Checksum mismatch");
    out.replaceChildren(
      el(
        "p",
        "Source " +
          data.repo +
          " · " +
          data.time +
          " · select text files to overwrite in " +
          ctx.repo,
      ),
    );
    const selected = data.files.map((f) => {
      let c = input(f.path);
      c.type = "checkbox";
      out.append(label(f.path, c), el("pre", redact(f.content)));
      return c;
    });
    out.append(
      btn("Review selected files", () =>
        commit(
          data.files
            .filter((_, i) => selected[i].checked)
            .map(({ path, content }) => {
              if (typeof content !== "string") throw Error("Expected text");
              return { path, content };
            }),
        ),
      ),
    );
  }
  root.append(
    el(
      "p",
      "Export selected metadata and UTF-8 files. Check for sensitive content before downloading. Only text files can be restored. Extract ZIP first.",
    ),
    branch,
    row(...checks.map((c, i) => label(choices[i], c))),
    paths,
    row(
      btn("Export JSON", () => create(false)),
      btn("Export ZIP", () => create(true)),
    ),
    file,
    message,
    btn("Preview restore", preview),
    out,
  );
}
function builder(root, branch, message, commit) {
  const templates = {
    Documentation:
      "<main><h1>Project guide</h1><h2>Getting started</h2><p>Edit this page to document your project.</p></main>",
    Calculator:
      '<input type="number" id="a"> + <input type="number" id="b"><button onclick="result.textContent=Number(a.value)+Number(b.value)">Add</button><output id="result"></output>',
    Notes:
      '<textarea id="notes" rows="18" placeholder="Device-only notes"></textarea><script>notes.value=localStorage.notes||"";notes.oninput=()=>localStorage.notes=notes.value</script>',
    "JSON dashboard":
      '<input type="file" id="source"><pre id="view"></pre><script>source.onchange=async()=>{const data=JSON.parse(await source.files[0].text());view.textContent=JSON.stringify(data,null,2)}</script>',
    Invoice:
      '<h1>Invoice</h1><section contenteditable>Enter customer, items and total</section><button onclick="print()">Print</button>',
    "Voice input":
      '<button onclick="listen()">Dictate</button><p id="words"></p><script>function listen(){const r=new (window.SpeechRecognition||window.webkitSpeechRecognition)();r.onresult=e=>words.textContent=e.results[0][0].transcript;r.start()}</script>',
  };
  const type = select("Starter", Object.keys(templates)),
    editor = input("Generated file", "", 14),
    path = input("Target path", "index.html"),
    trigger = select("Trigger", [
      "workflow_dispatch",
      "push",
      "pull_request",
      "schedule",
      "repository_dispatch",
    ]),
    command = input("Run command", "node --test"),
    cron = input("UTC cron", "17 5 * * 1");
  function website() {
    path.value = "index.html";
    editor.value =
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' +
      type.value +
      "</title><style>body{font:18px system-ui;max-width:800px;margin:8vh auto;padding:20px}button,input,textarea{font:inherit;padding:10px}textarea{width:90%}</style>" +
      templates[type.value];
  }
  async function workflow() {
    path.value = ".github/workflows/check.yml";
    editor.value = (await extras()).stringify({
      name: "Project checks",
      on: {
        [trigger.value]:
          trigger.value === "schedule" ? [{ cron: cron.value }] : {},
      },
      permissions: { contents: "read" },
      concurrency: {
        group: "checks-${{ github.ref }}",
        "cancel-in-progress": true,
      },
      jobs: {
        check: {
          "runs-on": "ubuntu-latest",
          "timeout-minutes": 10,
          steps: [
            {
              uses: "actions/checkout@11d5960a326750d5838078e36cf38b85af677262",
              with: { "persist-credentials": false },
            },
            { run: command.value },
          ],
        },
      },
    });
  }
  website();
  root.append(
    box(
      el(
        "p",
        "Generate one editable starter or workflow. Existing paths are replaced. Actions may execute commands and consume billable minutes. Configure publishing separately in Pages.",
      ),
      row(type, btn("Generate website", website)),
      row(trigger, cron),
      command,
      btn("Generate workflow", workflow),
      branch,
      path,
      editor,
      message,
      btn(
        "Review installation",
        async () => {
          if (path.value.startsWith(".github/workflows/"))
            (await extras()).parse(editor.value);
          await commit([{ path: path.value, content: editor.value }]);
        },
        "primary",
      ),
    ),
  );
}
