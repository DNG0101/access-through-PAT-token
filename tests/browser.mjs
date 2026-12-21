import http from "node:http";
import fs from "node:fs";
import assert from "node:assert/strict";
const pw = await import(process.env.PW || "playwright");
const basePath = "/access-through-PAT-token/";
const server = http.createServer((req, res) => {
  if (!req.url.startsWith(basePath)) return res.writeHead(404).end();
  const path = req.url.slice(basePath.length) || "index.html";
  if (!/^[\w.-]+$/.test(path) || !fs.existsSync("dist/" + path)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader(
    "Content-Type",
    path.endsWith(".js")
      ? "application/javascript"
      : path.endsWith(".css")
        ? "text/css"
        : path.endsWith(".json")
          ? "application/json"
          : "text/html",
  );
  res.end(fs.readFileSync("dist/" + path));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
try {
  for (const engine of (process.env.ENGINES || "chromium").split(",")) {
    const browser = await pw[engine].launch({
      executablePath: process.env.BROWSER || undefined,
    });
    try {
      for (const width of [390, 1280]) {
        const page = await browser.newPage({
          viewport: { width, height: 860 },
        });
        page.setDefaultTimeout(5000);
        let writes = [],
          errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("console", (m) => {
          if (
            m.type() === "error" &&
            !m.text().includes("Failed to load resource")
          )
            errors.push(m.text());
        });
        await page.route("https://api.github.com/**", async (route) => {
          const req = route.request(),
            p = new URL(req.url()).pathname;
          assert.equal(
            req.headers().authorization,
            "Bearer test-session-fixture",
          );
          if (
            p === "/graphql" &&
            req.postDataJSON().query.startsWith("query ControlType")
          ) {
            const key = req.postDataJSON().variables.name;
            const scalar = { kind: "SCALAR", name: "String" };
            const fields =
              key === "Query"
                ? [
                    {
                      name: "viewer",
                      args: [],
                      type: { kind: "OBJECT", name: "User" },
                    },
                  ]
                : key === "User"
                  ? [{ name: "login", args: [], type: scalar }]
                  : [
                      {
                        name: "testChange",
                        args: [
                          {
                            name: "title",
                            type: { kind: "NON_NULL", ofType: scalar },
                          },
                        ],
                        type: scalar,
                      },
                    ];
            return route.fulfill({
              json: { data: { __type: { fields } } },
              headers: { "access-control-allow-origin": "*" },
            });
          }
          if (req.method() !== "GET") writes.push([p, req.postDataJSON()]);
          const response = {
            "/user": { login: "alex" },
            "/repos/alex/other": {
              full_name: "alex/other",
              default_branch: "main",
              id: 42,
            },
            "/user/repos": [
              {
                full_name: "alex/demo",
                default_branch: "main",
                size: 123,
                description: "<img src=x onerror=alert(1)>",
              },
            ],
            "/user/orgs": [],
            "/repos/alex/demo/releases": [{ name: "Demo release", id: 231 }],
            "/repos/alex/demo/actions/workflows": {
              total_count: 1,
              workflows: [
                {
                  id: 10,
                  path: ".github/workflows/report.yml",
                  name: "Report",
                  state: "active",
                },
              ],
            },
            "/repos/alex/demo/contents/.github/workflows/report.yml": {
              sha: "abc",
              content: Buffer.from(
                "on:\n  workflow_dispatch:\n    inputs:\n      region:\n        description: Region\n        required: true",
              ).toString("base64"),
            },
            "/repos/alex/demo/actions/secrets/public-key": {
              key_id: "fixture",
              key: Buffer.from([9, ...Array(31).fill(0)]).toString("base64"),
            },
            "/repos/alex/demo/contents": [
              { name: "test.txt", type: "file", size: 3, path: "test.txt" },
            ],
            "/repos/alex/demo/contents/test.txt": {
              type: "file",
              encoding: "base64",
              content: "YWJj",
              sha: "before",
              name: "test.txt",
            },
            "/graphql": { data: { viewer: { login: "alex" } } },
            "/repos/alex/demo/pages": { status: "built" },
            "/repos/alex/demo/actions/runs": {
              workflow_runs: [{ name: "Build", status: "completed" }],
            },
          };
          await route.fulfill({
            json: response[p] || { number: 7 },
            headers: { "access-control-allow-origin": "*" },
          });
        });
        await page.goto("http://127.0.0.1:" + server.address().port + basePath);
        const click = (name) =>
          page.getByRole("button", { name, exact: true }).first().click();
        const seen = (text) =>
          page.getByText(text, { exact: false }).first().waitFor();
        await page.fill("#pat", "test-session-fixture");
        await page.click("#submit");
        await seen("Repositories loaded");
        assert.equal(await page.locator("#work img").count(), 0);
        assert.equal(await page.inputValue("#pat"), "");
        if (engine === "chromium" && width === 1280) {
          const total = await page.evaluate(async () => {
            const { explore } = await import("./explorer.js");
            const { operations } = await (
              await fetch("./coverage.json")
            ).json();
            const original = window.fetch,
              cache = new Map();
            window.fetch = async (url) => {
              if (!cache.has(url))
                cache.set(url, await (await original(url)).json());
              return { ok: true, json: () => cache.get(url) };
            };
            let count = 0;
            try {
              for (const op of operations) {
                const root = document.createElement("div");
                await explore({ repo: "alex/demo", user: "alex" }, root, op.id);
                const execute = [...root.querySelectorAll("button")].some(
                  (b) => b.textContent === "Execute",
                );
                if (execute !== op.dynamic) throw Error(op.id + " form failed");
                if (execute) count++;
              }
            } finally {
              window.fetch = original;
            }
            return count;
          });
          console.log(total, "operation forms rendered");
          assert.ok(total > 1200);
        }
        assert.equal(
          await page.locator("#login a").first().getAttribute("href"),
          "https://github.com/DNG0101/access-through-PAT-token",
        );
        await click("Check my access");
        await click("Check reads");
        await seen("19 confirmed · 19 checked");
        await page.getByLabel("Check target").selectOption("Account");
        await click("Check reads");
        await seen("7 confirmed · 7 checked");
        assert.equal(writes.length, 0);
        await click("Overview");
        await page
          .getByLabel("owner/repository or GitHub URL")
          .fill("https://github.com/alex/other");
        await click("Open repository");
        await page.getByRole("heading", { name: "alex/other" }).waitFor();
        await click("My access");
        await seen("0 confirmed · 0 checked");
        await click("Repositories");
        await page.getByLabel("Filter loaded repositories").fill("demo");
        await page.getByRole("button", { name: /alex\/demo ·/ }).click();
        await click("Browse all GitHub tasks");
        await page
          .getByLabel("What do you want to do?")
          .fill("repos/upload-release-asset");
        await seen("1 matching operation");
        await click("Releases");
        await click("Load releases");
        await page
          .locator("summary")
          .filter({ hasText: "Demo release" })
          .click();
        await click("Upload asset");
        await page.getByLabel("Release asset", { exact: true }).setInputFiles({
          name: "example.bin",
          mimeType: "application/octet-stream",
          buffer: Buffer.from([0, 5, 255]),
        });
        await click("Preview");
        await seen("/releases/231/assets?name=example.bin");
        await click("Overview");
        await click("New issue");
        await page.getByLabel("title", { exact: true }).fill("A new issue");
        await click("Execute");
        await page.fill("#confirm", "wrong");
        assert.ok(await page.isDisabled("#apply"));
        await page.click("#back");
        assert.equal(writes.length, 0);
        await click("Execute");
        await page.fill("#confirm", "demo");
        await page.click("#apply");
        await seen("HTTP 200");
        assert.deepEqual(writes.shift(), [
          "/repos/alex/demo/issues",
          { title: "A new issue" },
        ]);
        await click("GraphQL");
        await click("Run GraphQL");
        await seen("HTTP 200");
        assert.equal(writes.shift()[0], "/graphql");
        await click("Browse GraphQL queries and mutations");
        await seen("matching fields");
        await click("Configure field");
        await click("Prepare query");
        assert.match(
          await page.getByLabel("GraphQL document").inputValue(),
          /viewer \{ login/,
        );
        await page.getByLabel("GraphQL operation").selectOption("Mutation");
        await page
          .locator('option[value="testChange"]')
          .waitFor({ state: "attached" });
        await click("Configure field");
        await page.getByLabel("title", { exact: true }).fill("Test");
        await click("Prepare mutation");
        await click("Run GraphQL");
        await page.click("#back");
        assert.equal(writes.length, 0);
        await click("Actions");
        await click("Load actions");
        await seen("Build · completed");
        await click("Pages");
        await click("Load pages");
        await seen("built");
        await click("Files & data");
        await click("test.txt · 3 B");
        await page.getByLabel("UTF-8 file content").fill("updated");
        await click("Review and save");
        await page.fill("#confirm", "alex/demo");
        await page.click("#apply");
        await seen("GitHub accepted");
        assert.equal(writes.shift()[1].sha, "before");
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await click("Automation");
        await click("Add step");
        await click("Dry run");
        await seen("/repos/alex/demo");
        assert.equal(writes.length, 0);
        await click("Backups");
        const waitDownload = page.waitForEvent("download");
        await click("Export JSON");
        const downloaded = await waitDownload;
        await page.getByLabel("Backup JSON").setInputFiles({
          name: "backup.json",
          mimeType: "application/json",
          buffer: fs.readFileSync(await downloaded.path()),
        });
        await click("Preview restore");
        await seen("Source alex/demo");
        if (fs.existsSync("dist/extras.js")) {
          await click("Actions");
          await click("Browse workflow files");
          await click("Report · active");
          await page
            .getByRole("button", { name: "Review dispatch" })
            .or(page.locator("#notice.error:visible"))
            .first()
            .waitFor();
          if (await page.locator("#notice.error").isVisible())
            throw Error(await page.locator("#notice").innerText());
          await page.getByLabel("region", { exact: true }).fill("India");
          await click("Review dispatch");
          await page.fill("#confirm", "alex/demo");
          await page.click("#apply");
          await seen("Dispatch accepted");
          assert.equal(writes.shift()[1].inputs.region, "India");
          await click("Secrets");
          await page.getByLabel("Secret name").fill("DEMO");
          await page.getByLabel("Secret value").fill("fictional value");
          await click("Encrypt and save");
          await page.fill("#confirm", "DEMO");
          await page.click("#apply");
          await page
            .getByText("HTTP 200", { exact: false })
            .or(page.locator("#notice.error:visible"))
            .first()
            .waitFor();
          if (await page.locator("#notice.error").isVisible())
            throw Error(await page.locator("#notice").innerText());
          await seen("HTTP 200");
          const request = writes.shift()[1];
          assert.equal(request.key_id, "fixture");
          assert.ok(
            request.encrypted_value &&
              !JSON.stringify(request).includes("fictional value"),
          );
          assert.equal(await page.getByLabel("Secret value").inputValue(), "");
        }
        await click("Disconnect");
        assert.equal(await page.locator("#work").innerText(), "");
        assert.ok(
          await page.evaluate(
            () => !localStorage.length && !sessionStorage.length,
          ),
        );
        assert.deepEqual(errors, []);
        console.log(engine, width, "passed");
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
