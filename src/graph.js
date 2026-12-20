import { el, box, row, btn, select, input, label, fmt, notice } from "./ui.js";
import { fieldsFor } from "./fields.js";
const ref = Array.from({ length: 8 }).reduce(
  (t) => "kind name ofType { " + t + " }",
  "kind name",
);
const typeQuery =
  "query ControlType($name:String!){__type(name:$name){kind name description enumValues{name} inputFields{name description defaultValue type{" +
  ref +
  "}} fields(includeDeprecated:true){name description isDeprecated deprecationReason args{name description defaultValue type{" +
  ref +
  "}} type{" +
  ref +
  "}}}}";
function base(type) {
  while (type.ofType) type = type.ofType;
  return type;
}
function typeText(t) {
  if (t.kind === "NON_NULL") return typeText(t.ofType) + "!";
  if (t.kind === "LIST") return "[" + typeText(t.ofType) + "]";
  if (!t.name)
    throw Error("Type is too deeply nested. Use the document editor.");
  return t.name;
}
function required(arg) {
  return arg.type.kind === "NON_NULL" && arg.defaultValue == null;
}
export async function build(ctx, root, query, vars) {
  const kind = select("GraphQL operation", ["Query", "Mutation"]),
    search = input("Find GraphQL field"),
    ops = select("Field", []),
    editor = el("div", null, "list"),
    cache = new Map();
  const panel = box(
    row(
      kind,
      search,
      btn("Close builder", () => panel.remove()),
    ),
    ops,
    editor,
  );
  root.querySelector("article.graph-builder")?.remove();
  panel.classList.add("graph-builder");
  root.firstChild.after(panel);
  async function type(name) {
    if (!cache.has(name)) {
      const r = await ctx.api.request("/graphql", "POST", {
        query: typeQuery,
        variables: { name },
      });
      if (!r.data.data?.__type)
        throw Error(
          r.data.errors?.[0]?.message ||
            "Schema unavailable. Use the document editor.",
        );
      cache.set(name, r.data.data.__type);
    }
    return cache.get(name);
  }
  async function schema(t, level = 0) {
    if (t.kind === "NON_NULL") return schema(t.ofType, level);
    if (t.kind === "LIST")
      return { type: "array", items: await schema(t.ofType, level) };
    if (t.kind === "ENUM")
      return {
        type: "string",
        enum: (await type(t.name)).enumValues.map((x) => x.name),
      };
    if (t.kind === "INPUT_OBJECT") {
      if (level >= 1) return { type: "object" };
      const props = {},
        requiredFields = [];
      for (const f of (await type(t.name)).inputFields) {
        props[f.name] = {
          ...(await schema(f.type, level + 1)),
          description: f.description,
        };
        if (required(f)) requiredFields.push(f.name);
      }
      return { type: "object", properties: props, required: requiredFields };
    }
    return {
      type:
        { Int: "integer", Float: "number", Boolean: "boolean" }[t.name] ||
        "string",
    };
  }
  let version = 0;
  async function list() {
    const v = ++version;
    editor.replaceChildren(el("p", "Loading schema…"));
    const fields = (await type(kind.value)).fields;
    if (v !== version) return;
    function filter() {
      ops.replaceChildren();
      for (const f of fields.filter((f) =>
        (f.name + " " + f.description)
          .toLowerCase()
          .includes(search.value.toLowerCase()),
      ))
        ops.add(
          new Option(f.name + (f.isDeprecated ? " · legacy" : ""), f.name),
        );
      editor.replaceChildren(el("small", ops.length + " matching fields"));
    }
    filter();
    search.oninput = filter;
  }
  async function choose() {
    const v = ++version,
      operation = kind.value,
      name = ops.value;
    const field = (await type(operation)).fields.find((x) => x.name === name);
    if (!field) throw Error("Select a field");
    const form = box(
        el("b", name + " · " + typeText(field.type)),
        el("p", field.description || ""),
      ),
      fields = [];
    if (field.isDeprecated)
      form.append(el("p", field.deprecationReason || "Deprecated"));
    for (const a of field.args) {
      const value =
        {
          owner: ctx.repo.split("/")[0],
          name: name === "repository" ? ctx.repo.split("/")[1] : "",
          login: ctx.user,
          first: 10,
        }[a.name] ?? "";
      fields.push([
        a,
        fieldsFor(
          form,
          a.name,
          await schema(a.type),
          required(a),
          value,
          a.description,
        ),
      ]);
    }
    const output = base(field.type),
      complex = ["OBJECT", "INTERFACE", "UNION"].includes(output.kind);
    const selected = [];
    if (complex) {
      const result = await type(output.name);
      form.append(el("b", "Return fields"));
      const checks = el("div", null, "grid");
      for (const f of result.fields || []) {
        if (f.args.some(required) || f.isDeprecated) continue;
        const b = base(f.type),
          isScalar = ["SCALAR", "ENUM"].includes(b.kind);
        const check = input("Return " + f.name);
        check.type = "checkbox";
        check.checked = [
          "id",
          "name",
          "login",
          "url",
          "title",
          "totalCount",
          "clientMutationId",
          "number",
          "state",
        ].includes(f.name);
        const l = label(f.name, check);
        l.title = f.description || "";
        checks.append(l);
        selected.push([check, f.name + (isScalar ? "" : " { __typename }")]);
      }
      form.append(
        checks,
        el(
          "small",
          "Nested objects start with their type name. You can add more fields in the document editor.",
        ),
      );
    }
    form.append(
      btn(
        "Prepare " + operation.toLowerCase(),
        () => {
          const data = {},
            defs = [],
            args = [];
          for (const [a, get] of fields) {
            const value = get();
            if (value === undefined) {
              if (required(a)) throw Error("Missing " + a.name);
              continue;
            }
            data[a.name] = value;
            defs.push("$" + a.name + ": " + typeText(a.type));
            args.push(a.name + ": $" + a.name);
          }
          const params = (list) =>
            list.length ? "(" + list.join(", ") + ")" : "";
          const results = selected.filter(([c]) => c.checked).map(([, f]) => f);
          query.value =
            operation.toLowerCase() +
            " ControlRequest" +
            params(defs) +
            " {\n  " +
            name +
            params(args) +
            (complex
              ? " { " + (results.join(" ") || "__typename") + " }"
              : "") +
            "\n}";
          vars.value = fmt(data);
          query.scrollIntoView({ block: "center" });
          notice("Prepared for review. Use Run GraphQL to submit.");
        },
        "primary",
      ),
    );
    if (v === version) editor.replaceChildren(form);
  }
  const run = (fn) => fn().catch((e) => notice(e.message, true));
  kind.onchange = () => {
    search.value = "";
    run(list);
  };
  ops.onchange = () => run(choose);
  ops.after(btn("Configure field", choose));
  await list();
}
