import { Session } from "../dist/client.js";
import assert from "node:assert/strict";
// Use only the runner's short-lived read-only repository credential.
const repo = process.env.GITHUB_REPOSITORY;
assert.ok(/^[\w.-]+\/[\w.-]+$/.test(repo));
const api = new Session(
  process.env.GH_TOKEN,
  () => {},
  () => {},
);
try {
  const result = await api.request("/repos/" + repo);
  assert.equal(result.status, 200);
  assert.equal(result.data.full_name.toLowerCase(), repo.toLowerCase());
  console.log("Repository metadata read verified with workflow identity");
} finally {
  api.close();
}
