# GitHub Universal Control Center

A personal browser console for GitHub.com. The client calls GitHub directly. No application server, owner token, telemetry or persistent sign-in is required.

[Pages site](https://dng0101.github.io/access-through-PAT-token/) · [Local build](https://dng0101.github.io/access-through-PAT-token/local.zip) · [Operation report](https://dng0101.github.io/access-through-PAT-token/coverage.json) · [Verification runs](https://github.com/DNG0101/access-through-PAT-token/actions/workflows/verify.yml)

## Start safely

1. Review the source and build provenance first. GitHub [discourages sensitive transactions on Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https). Prefer a reviewed, locally built copy in a clean browser profile. Extract the local ZIP, open a terminal in that directory and run `python -m http.server 8000 --bind 127.0.0.1`. On Windows use `py` if needed. Open <http://127.0.0.1:8000/>. Direct file URLs cannot reliably load modules. GitHub API access still needs internet.
2. Create a [short-lived fine-grained token](https://github.com/settings/personal-access-tokens/new) limited to one disposable repository. Start read-only. Select the correct resource owner. Some organizations require approval or SSO. Classic tokens can be broader. Never paste a token in an issue, URL, workflow, request body or chat.
3. Connect. Check the account and selected repository before any operation. Repository roles describe account access. Token permissions may further restrict it. More repositories load in batches of 100.
4. Use the sidebar for common tasks. Press slash to focus search, enter an operation ID or keyword and press Enter. In REST explorer choose an operation, inspect its documentation, enter fields and preview. Arrays and nested objects accept JSON. A JSON override replaces the body fields. Examples omit credentials. Responses and downloads can contain confidential information.
5. Review the entire request and type the displayed target for changes. A successful dispatch only indicates acceptance. Check Actions for the result. Disconnect before switching accounts. Reload, page exit and 15 minutes of inactivity end the session. Revocation must be done in [GitHub settings](https://github.com/settings/tokens).

| Task | Starting permissions to consider |
| --- | --- |
| Repository discovery | Metadata read and selected repository access |
| File history, editing, backup | Contents read, write only to commit |
| Workflow definitions | Contents and Workflows write for workflow edits |
| Runs and dispatch | Actions read or write |
| Issues and reviews | Issues or Pull requests read or write |
| Pages and builds | Pages read or write, plus dependencies listed for the endpoint |
| Encrypted secret changes | Appropriate Secrets, environment or organization permission |
| Security and administration | Specific alert or administration permission and required role or plan |

Always check the linked endpoint documentation. The permissions index is descriptive. GitHub may accept alternative permission sets or require more than one. No writes are used to discover access.

## Check what your token can access

Choose **Overview → Check my access**. Choose **Account** for seven checks or **Selected repository** for nineteen checks. Check one area or choose **Check reads**. Each check requests a specific resource using GET. The screen displays status only. It never creates, deletes or modifies data as a permission test. Change repository to assess another target. Results stay in the current tab until disconnect, and you can rerun checks after permission changes.

A successful public read does not establish private access. HTTP 404 may mean a missing resource or one hidden from the token. HTTP 403 can indicate policy, SSO, missing permissions or rate limits. GitHub's accepted permission headers describe endpoint requirements. They do not enumerate your token's actual grants. Expand **Permissions and related task** to see the published requirements and open the action form.

Use **Open repository** on Overview to select an exact owner/repository or github.com repository URL, even outside the first page of results. **Repositories** also filters loaded entries and offers personal and organization creation. The selector picks up successful creates and renames returned by GitHub. After a deletion, select the next repository before starting another task.

## Find any task

- Choose **All tasks** after connecting. Search by action, resource, path or permission. Expand a category, choose an operation and complete the form. Use **Add** for repeatable fields. Optional fields are omitted when blank. The JSON override supports explicit nulls and empty strings.
- Open a record in Releases, Actions, Issues, Branches, Pull requests, Organizations, Gists or Codespaces to launch related forms with IDs filled in. For release uploads choose a file and confirm the destination. The request goes to the release path on uploads.github.com only. Browser CORS restrictions can still prevent transfers. Select application/octet-stream for direct binary responses. Redirected downloads remain blocked to protect credentials.
- Choose **GraphQL → Browse GraphQL queries and mutations** to fetch the current GitHub schema. Pick Query or Mutation, choose a field, populate its arguments and choose output fields. Prepare the document, review it and choose Run GraphQL. Nested selections can be edited before execution. The document editor remains available if introspection fails.
- The compatibility filter shows GitHub's published fine-grained listing. Some other operations only work with classic tokens or another identity. The app never attempts a write just to check permissions. Legacy endpoints are marked and may reject requests.

## Working with files and automation

- Open Files & data and select the branch. For folders, include the path when creating a file. Git stores files and their parent trees. Small UTF-8 files support editing, JSON formatting, exact JSON row deduplication, YAML validation, history and restoring an earlier version as a new commit. Binary downloads use the Contents response. Copy and move use the committed version. Multi-file uploads accept text and binary files in a target folder, up to 25 MiB per batch. Create branch uses the selected branch tip. Batch commits use regular 100644 file mode. Avoid symlinks, executable files and large datasets.
- Backups exports selected records and small UTF-8 files to JSON or a ZIP. Extract the JSON, preview the source, select files and verify destination paths before committing. SHA-256 detects accidental changes. It does not authenticate the sender. Existing paths can be replaced. Issues, releases, settings and pull requests are reference records only. Exports are unencrypted. Exclude secrets and confidential data. Repository history persists after a file is deleted.
- In Actions, browse the workflow definition, reload after changing the branch and review inputs before dispatch. Workflow code may consume minutes, read authorized secrets and perform external actions. Builder produces one editable starter page or workflow per installation. Configure Pages separately. Automation supports up to 20 steps on up to 20 repositories. Dry run renders the exact plan. Check completed steps after a failure. Repeating a successful step can create duplicates.
- Secrets retrieves the target public key and uses Libsodium sealed boxes locally. GitHub never returns stored secret plaintext. Organization visibility can grant access to many repositories. The REST explorer expects already encrypted fields where required. Secret gists are link-accessible. Static Pages cannot receive webhooks. Package publishing requires the [appropriate registry client](https://docs.github.com/packages).
- GraphQL accepts documents and a JSON variables object. Inspect partial errors even on HTTP 200. Use a rateLimit field for query cost. Templates include introspection and repository cursor paging. GitHub enforces identity, role and subscription restrictions.

## Safety and recovery

The session stores a token in a private field, serializes requests and uses no-store, omitted cookies, a fixed API origin and a separate GitHub upload origin exclusively for release files and rejected redirects. A bounded ETag cache, recent paths and headers stay in memory. Disconnect aborts pending fetches. A server can still finish an accepted request. The browser cannot guarantee erasure of strings. Malicious extensions, another compromised app on the same origin, a changed deployment or build dependency can expose account data. Review the build locally. Redaction is best effort. Manually inspect exports and never use real secrets in tests. Revoke an exposed token immediately and review the account security log. Report security issues privately to the maintainer without credentials.

| Problem | Recovery |
| --- | --- |
| 401 | Reconnect with a valid token after checking expiration and revocation. |
| 403 or 404 | Check repository selection, permission documentation, approval, SSO, plan and rate-limit reset. Private resources can appear missing. |
| 409 or 422 | Reopen the latest version, compare changes and follow protected branch review requirements. |
| 429 or secondary limit | Stop repeated requests and respect GitHub's retry delay. |
| Timeout, redirect or CORS | Check the actual resource on GitHub before repeating a write. Use GitHub directly for redirects to signed download hosts. |
| Deployment blocked | Check the verify job, Pages source and environment rules. Rerun the workflow after fixing the cause. |

## Development and verification

Use Node 24, npm, zip and a static HTTP server. Direct dependencies are pinned in package.json. Review transitive resolution before using a token.

```sh
npm install --ignore-scripts
npm audit --audit-level=low
npm run check
npm run build
npm test
npx playwright install --with-deps chromium firefox webkit
ENGINES=chromium,firefox,webkit npm run browser
python -m http.server 8000 --bind 127.0.0.1 --directory dist
```

- The strict TypeScript session client is in src/client.ts. Browser UI modules are JavaScript. src/app.js coordinates session and navigation. explorer.js and forms.js build REST and GraphQL requests. tools.js manages files, secrets, templates and snapshots. planner.js and automation.js handle batches and workflow forms. scripts/extras.js bundles YAML, ZIP and encryption locally.
- scripts/build.mjs verifies the Git blob of the [official OpenAPI document](https://github.com/github/rest-api-description) pinned in pin.json. It emits per-category schema files, coverage.json and local.zip. The operation count includes exclusions. A generated form does not verify PAT compatibility or endpoint behavior. permissions.json maps method and path from [GitHub Docs](https://github.com/github/docs/tree/92b5c4d58ad626ce9babb7aef4e37f687f76f1ca/src/github-apps/data) for fpt-2026-03-10. Review that snapshot separately from schema updates. See [fine-grained access documentation](https://docs.github.com/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens).
- In Settings → Pages select GitHub Actions. The verify workflow builds, audits, checks types and syntax, tests the registry, runs mock API browser flows on three engines and deploys passing main builds. The deploy job verifies the title and registry. Review its job summary for the deployed URL. An Actions artifact contains the local ZIP and coverage report.
- The weekly catalog workflow compares operation hashes and prepares a review branch. Repository policy must permit Actions to create pull requests or a maintainer can open the branch manually. Review changes.json, permissions, transport and compatibility before merging. For contributions add regression tests and run the full build. Never use customer repositories for destructive tests.

## Coverage limits

The pinned catalog contains 1,307 operations with 1,288 dynamic forms, including 38 legacy operations which GitHub may retire. 1,093 operations match GitHub's fine-grained listing. These sets overlap. Many resources use generated controls. Some routes require different authentication, special headers, binary transfer or redirects. Complex schemas may require the JSON override. Additional limitations include incomplete response validation, partial permission inference, no SQLite runtime, no complete IDE or project board, limited starter templates and automation recipes, and no full repository disaster recovery. No live PAT mutation suite has been run. Mutation and PAT tests use synthetic fixtures. CI also verifies a real read-only repository metadata request with the workflow identity. A token cannot confer unrestricted network, compute, storage, subscription, device or server access.
