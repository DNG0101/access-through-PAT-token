// Every registered operation belongs to exactly one directory section.
const groups = [
  ["Profile & account", /^(users|activity|interactions)\//],
  [
    "Files, commits & branches",
    /^git\/|^repos\/.*(branch|commit|content|tag|archive|merge|readme|compare)/,
  ],
  ["Actions & runners", /^actions\//],
  ["Pages & deployments", /^repos\/.*(pages|deploy|environment)/],
  ["Releases & assets", /^repos\/.*release/],
  ["Secrets & variables", /secret(?!-scanning)|variable/],
  ["Issues & discussions", /^(issues|reactions)\//],
  ["Pull requests & checks", /^(pulls|checks|merge-queue)\//],
  [
    "Security & dependencies",
    /security|scanning|dependabot|dependency-graph|advisories|ruleset|protection/,
  ],
  ["Webhooks & apps", /webhook|^apps\//],
  ["Teams & organizations", /^(orgs|teams)\//],
  ["Repositories", /^repos\//],
  ["Projects", /^projects\//],
  ["Gists", /^gists\//],
  ["Packages", /^packages\//],
  ["Codespaces", /^codespaces\//],
  ["Billing & usage", /^billing\//],
  ["Search", /^search\//],
  ["Copilot & agents", /^(copilot|agent)/],
];
export function section(o) {
  if (o.blocked) return "Other authentication";
  if (/\/(?:secrets|variables)(?:\/|$)/.test(o.path))
    return "Secrets & variables";
  return (
    groups.find(([, re]) => re.test(o.id))?.[0] ||
    o.category.replaceAll("-", " ")
  );
}
export const shortcuts = {
  "Repository settings": [
    "repos/update",
    "repos/create-for-authenticated-user",
    "repos/create-fork",
    "repos/list-collaborators",
    "repos/add-collaborator",
    "repos/transfer",
    "repos/delete",
  ],
  Account: [
    "users/get-authenticated",
    "users/update-authenticated",
    "users/list-emails-for-authenticated-user",
    "users/list-public-ssh-keys-for-authenticated-user",
    "activity/list-repos-starred-by-authenticated-user",
    "users/follow",
  ],
  Workflows: [
    "actions/list-repo-workflows",
    "actions/list-workflow-runs-for-repo",
    "actions/create-workflow-dispatch",
    "actions/list-artifacts-for-repo",
    "actions/list-repo-variables",
    "actions/create-repo-variable",
  ],
  "Publish & deploy": [
    "repos/create-pages-site",
    "repos/update-information-about-pages-site",
    "repos/request-pages-build",
    "repos/create-release",
    "repos/upload-release-asset",
    "repos/list-releases",
  ],
  Collaboration: [
    "issues/create",
    "issues/list-for-repo",
    "pulls/create",
    "pulls/list",
    "repos/create-webhook",
    "orgs/list-for-authenticated-user",
    "teams/list",
  ],
  "Version control": [
    "repos/list-branches",
    "git/create-ref",
    "repos/compare-commits",
    "repos/list-commits",
    "repos/merge",
    "repos/get-branch-protection",
  ],
};
export const actions = {
  Issues: [
    ["Edit issue", "issues/update"],
    ["Add comment", "issues/create-comment"],
    ["Manage labels", "issues/set-labels"],
  ],
  "Pull requests": [
    ["Changed files", "pulls/list-files"],
    ["Review", "pulls/create-review"],
    ["Merge", "pulls/merge"],
    ["Edit pull request", "pulls/update"],
  ],
  Releases: [
    ["Upload asset", "repos/upload-release-asset"],
    ["Assets", "repos/list-release-assets"],
    ["Edit release", "repos/update-release"],
    ["Delete release", "repos/delete-release"],
  ],
  Actions: [
    ["Jobs", "actions/list-jobs-for-workflow-run"],
    ["Artifacts", "actions/list-workflow-run-artifacts"],
    ["Rerun", "actions/re-run-workflow"],
    ["Cancel run", "actions/cancel-workflow-run"],
  ],
  Branches: [
    ["Details", "repos/get-branch"],
    ["Protect", "repos/update-branch-protection"],
    ["Rename", "repos/rename-branch"],
    ["Delete branch", "git/delete-ref"],
  ],
  Gists: [
    ["View gist", "gists/get"],
    ["Edit gist", "gists/update"],
    ["Delete gist", "gists/delete"],
  ],
  Organizations: [
    ["Members", "orgs/list-members"],
    ["Teams", "teams/list"],
    ["Repositories", "repos/list-for-org"],
  ],
  Codespaces: [
    ["Start", "codespaces/start-for-authenticated-user"],
    ["Stop", "codespaces/stop-for-authenticated-user"],
    ["Delete", "codespaces/delete-for-authenticated-user"],
  ],
};
export function selection(name, x) {
  switch (name) {
    case "Issues":
      return { issue_number: x.number };
    case "Pull requests":
      return { pull_number: x.number };
    case "Releases":
      return { release_id: x.id };
    case "Actions":
      return { run_id: x.id };
    case "Branches":
      return { branch: x.name, ref: "heads/" + x.name };
    case "Gists":
      return { gist_id: x.id };
    case "Organizations":
      return { org: x.login };
    case "Codespaces":
      return { codespace_name: x.name };
    default:
      return {};
  }
}
