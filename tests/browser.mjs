import http from "node:http";
import fs from "node:fs";
import assert from "node:assert/strict";
const pw = await import(process.env.PW || "playwright");
const server = http.createServer((req, res) => {
  const path = req.url.slice(5) || "index.html";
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
          if (req.method() !== "GET") writes.push([p, req.postDataJSON()]);
          const response = {
            "/user": { login: "alex" },
            "/user/repos": [
              {
                full_name: "alex/demo",
                default_branch: "main",
                size: 123,
                description: "<img src=x onerror=alert(1)>",
              },
            ],
            "/user/orgs": [],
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
        await page.goto("http://127.0.0.1:" + server.address().port + "/PAT/");
        const click = (name) =>
          page.getByRole("button", { name, exact: true }).first().click();
        const seen = (text) =>
          page.getByText(text, { exact: false }).first().waitFor();
        await page.fill("#pat", "test-session-fixture");
        await page.click("#submit");
        await seen("Repositories loaded");
        assert.equal(await page.locator("#work img").count(), 0);
        assert.equal(await page.inputValue("#pat"), "");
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
