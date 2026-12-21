// Small, explicit allowlist. Never infer write privileges or probe GET routes
// that start jobs, generate credentials or return secret plaintext.
export const checks = [
  ["Profile", "users/get-authenticated", "users/update-authenticated"],
  [
    "Repositories",
    "repos/list-for-authenticated-user",
    "repos/create-for-authenticated-user",
  ],
  ["Organizations", "orgs/list-for-authenticated-user", "teams/list"],
  [
    "Notifications",
    "activity/list-notifications-for-authenticated-user",
    "activity/mark-notifications-as-read",
  ],
  ["Gists", "gists/list", "gists/create"],
  [
    "Starred repositories",
    "activity/list-repos-starred-by-authenticated-user",
    "activity/star-repo-for-authenticated-user",
  ],
  [
    "Codespaces",
    "codespaces/list-for-authenticated-user",
    "codespaces/create-for-authenticated-user",
  ],
  ["Repository settings", "repos/get", "repos/update"],
  [
    "Files and commits",
    "repos/list-commits",
    "repos/create-or-update-file-contents",
  ],
  ["Branches", "repos/list-branches", "git/create-ref"],
  ["Tags", "repos/list-tags", "git/create-tag"],
  ["Issues", "issues/list-for-repo", "issues/create"],
  ["Labels", "issues/list-labels-for-repo", "issues/create-label"],
  ["Pull requests", "pulls/list", "pulls/create"],
  [
    "Workflows",
    "actions/list-repo-workflows",
    "actions/create-workflow-dispatch",
  ],
  [
    "Workflow runs",
    "actions/list-workflow-runs-for-repo",
    "actions/re-run-workflow",
  ],
  ["Artifacts", "actions/list-artifacts-for-repo", "actions/delete-artifact"],
  [
    "Action secret names",
    "actions/list-repo-secrets",
    "actions/create-or-update-repo-secret",
  ],
  ["Pages", "repos/get-pages", "repos/create-pages-site"],
  ["Releases", "repos/list-releases", "repos/create-release"],
  ["Deployments", "repos/list-deployments", "repos/create-deployment"],
  [
    "Environments",
    "repos/get-all-environments",
    "repos/create-or-update-environment",
  ],
  ["Collaborators", "repos/list-collaborators", "repos/add-collaborator"],
  ["Webhooks", "repos/list-webhooks", "repos/create-webhook"],
  ["Rulesets", "repos/get-repo-rulesets", "repos/create-repo-ruleset"],
  ["Topics", "repos/get-all-topics", "repos/replace-all-topics"],
];
export function repoName(value) {
  const match = value
    .trim()
    .match(/^(?:https:\/\/github\.com\/)?([a-z\d-]+)\/([a-z\d._-]+)\/?$/i);
  if (!match || /^\.{1,2}$/.test(match[2]))
    throw Error("Enter owner/repository or its github.com URL");
  return match[1] + "/" + match[2];
}
export function checkPath(op, repo) {
  if (
    !op ||
    op.method !== "GET" ||
    !op.dynamic ||
    !checks.some((x) => x[1] === op.id)
  )
    throw Error("This task cannot be checked automatically");
  const path = op.path.includes("{owner}")
    ? op.path.replace("{owner}/{repo}", repoName(repo))
    : op.path;
  if (path.includes("{")) throw Error("A specific target is required");
  return path + (op.id.includes("/list") ? "?per_page=1" : "");
}
export function accessResult(status, headers = {}, limited = false) {
  const required =
    headers["x-accepted-github-permissions"] ||
    headers["x-accepted-oauth-scopes"];
  const hint = required ? " · Endpoint accepts " + required : "";
  if (status === 304 || (status >= 200 && status < 300))
    return "Read confirmed · HTTP " + status + hint;
  if (
    limited ||
    status === 429 ||
    headers["retry-after"] ||
    headers["x-ratelimit-remaining"] === "0"
  )
    return "Rate limited · wait before checking again";
  if (status === 403 && headers["x-github-sso"])
    return "SSO authorization required · HTTP 403";
  if (status === 403)
    return (
      "Forbidden · HTTP 403 · check token, organization policy and plan" + hint
    );
  if (status === 404)
    return "Unavailable · HTTP 404 · resource missing or hidden" + hint;
  if (status === 401) return "Reconnect · HTTP 401";
  return (
    "Unverified" +
    (status ? " · HTTP " + status : " · check connection or retry later")
  );
}
