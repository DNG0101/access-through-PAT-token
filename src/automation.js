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
  run,
} from "./ui.js";
import { segment } from "./forms.js";
import { redact } from "./client.js";
import { planFor } from "./planner.js";
export function automation(ctx, root) {
  const repos = input("One accessible owner/repository per line", ctx.repo, 3),
    recipe = [],
    steps = el("div", null, "list"),
    preview = el("pre"),
    results = el("div", null, "list");
  const action = select("Operation", [
      "Repository details",
      "Open issues",
      "Latest run",
      "Pages status",
      "Create issue",
      "Update description",
      "Request Pages build",
    ]),
    arg = input("Issue title or description · {repo} inserts full name"),
    condition = select("Condition", [
      "Always",
      "Previous response has records",
      "Latest run succeeded",
    ]);
  let active = false,
    stop = false;
  function render() {
    steps.replaceChildren();
    recipe.forEach((s, i) =>
      steps.append(
        row(
          el(
            "p",
            i + 1 + " · " + s.action + " · " + s.argument + " · " + s.condition,
          ),
          btn("Remove step " + (i + 1), () => {
            recipe.splice(i, 1);
            render();
          }),
        ),
      ),
    );
    preview.textContent = "";
  }
  function dry() {
    const plan = planFor(
      [
        ...new Set(
          repos.value
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
        ),
      ],
      recipe,
    );
    preview.textContent = fmt(plan);
    return plan;
  }
  async function execute() {
    if (active) return;
    const plan = dry();
    if (
      plan.some((x) => x.method !== "GET") &&
      !(await approve("RUN " + plan.length, fmt(plan)))
    )
      return;
    active = true;
    stop = false;
    results.replaceChildren();
    let previous, current;
    try {
      for (const [i, item] of plan.entries()) {
        if (stop || !root.isConnected) {
          notice("Stopped before step " + (i + 1));
          return;
        }
        if (current !== item.name) {
          current = item.name;
          previous = null;
        }
        const status = el("details"),
          title = el(
            "summary",
            i + 1 + " · " + item.name + " · " + item.action,
          );
        status.append(title);
        results.append(status);
        if (
          (item.condition === "Previous response has records" &&
            !previous?.length) ||
          (item.condition === "Latest run succeeded" &&
            previous?.workflow_runs?.[0]?.conclusion !== "success")
        ) {
          title.textContent += " · skipped";
          continue;
        }
        try {
          const r = await ctx.api.request(item.path, item.method, item.body);
          previous = r.data;
          title.textContent += " · HTTP " + r.status;
          status.append(el("pre", redact(fmt(previous))));
        } catch (e) {
          title.textContent += " · stopped";
          status.append(el("p", e.message));
          throw Error(
            "Check step " +
              (i + 1) +
              " on GitHub. Remove completed steps before retrying.",
          );
        }
      }
    } finally {
      active = false;
    }
  }
  root.append(
    box(
      el(
        "p",
        "Runs sequentially in this tab. Leaving this screen stops subsequent steps. Check completed changes before retrying.",
      ),
      label("Repositories", repos),
      row(action, condition),
      arg,
      btn("Add step", () => {
        recipe.push({
          action: action.value,
          argument: arg.value,
          condition: condition.value,
        });
        render();
      }),
      steps,
      row(
        btn("Dry run", dry),
        btn("Review and run", execute, "primary"),
        btn("Stop after current step", () => {
          stop = true;
        }),
      ),
      results,
      preview,
    ),
  );
}
export async function workflows(ctx, root) {
  const base = "/repos/" + ctx.repo + "/actions/workflows",
    list = el("div", null, "list");
  root.append(
    btn("Browse workflow files", async () => {
      const response = await ctx.api.request(base + "?per_page=100");
      list.replaceChildren(
        el("small", response.data.total_count + " workflows · first 100"),
      );
      for (const w of response.data.workflows) {
        const panel = el("div", null, "list");
        list.append(
          btn(w.name + " · " + w.state, async () => {
            const branch = input("Branch or tag", ctx.info.default_branch);
            async function load() {
              const ref = branch.value,
                path = w.path.split("/").map(segment).join("/"),
                r = await ctx.api.request(
                  "/repos/" +
                    ctx.repo +
                    "/contents/" +
                    path +
                    "?ref=" +
                    encodeURIComponent(ref),
                );
              const { decode } = await import("./forms.js"),
                source = decode(r.data.content);
              const { parse } = await import("./extras.js"),
                doc = parse(source),
                on = doc.on;
              const view = box(el("pre", redact(source)));
              panel.replaceChildren(
                row(branch, btn("Reload definition", load)),
                view,
              );
              if (!(
                on === "workflow_dispatch" ||
                (Array.isArray(on) && on.includes("workflow_dispatch")) ||
                (on && Object.hasOwn(on, "workflow_dispatch"))
              ))
                return view.append(
                  el("p", "No manual trigger in this definition."),
                );
              const fields = [];
              for (let [key, d] of Object.entries(
                on.workflow_dispatch?.inputs || {},
              )) {
                const node =
                  d.type === "boolean"
                    ? select(key, ["true", "false"])
                    : d.options
                      ? select(key, d.options)
                      : input(key);
                if (d.default != null) node.value = d.default;
                view.append(
                  label(
                    (d.description || key) + (d.required ? " *" : ""),
                    node,
                  ),
                );
                fields.push({ key, node, d });
              }
              view.append(
                btn(
                  "Review dispatch",
                  async () => {
                    if (branch.value !== ref)
                      throw Error("Reload the selected definition first");
                    const inputs = {};
                    for (const { key, node, d } of fields) {
                      if (!node.value && d.required)
                        throw Error("Supply " + key);
                      if (node.value) inputs[key] = node.value;
                    }
                    const body = { ref, inputs };
                    if (
                      !(await approve(
                        ctx.repo,
                        "Run " +
                          w.path +
                          " on " +
                          ctx.repo +
                          " · may consume billable minutes and access workflow secrets.\n" +
                          fmt(body) +
                          "\n" +
                          source,
                      ))
                    )
                      return;
                    const latest = await ctx.api.request(
                      "/repos/" +
                        ctx.repo +
                        "/contents/" +
                        path +
                        "?ref=" +
                        encodeURIComponent(ref),
                    );
                    if (latest.data.sha !== r.data.sha)
                      throw Error("Definition changed. Reload.");
                    await ctx.api.request(
                      base + "/" + w.id + "/dispatches",
                      "POST",
                      body,
                    );
                    notice("Dispatch accepted. Check Actions for the result.");
                  },
                  "primary",
                ),
              );
            }
            await load();
          }),
          panel,
        );
      }
    }),
    list,
  );
}
