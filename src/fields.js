import { el, btn, input, label, select, row } from "./ui.js";
import { validate } from "./forms.js";
export function fieldsFor(
  container,
  name,
  s = {},
  required = false,
  value = "",
  desc = "",
  depth = 0,
) {
  const title = name + (required ? " *" : "");
  const type = [s.type].flat().find((t) => t !== "null");
  const options = s.enum || (type === "boolean" ? [true, false] : null);
  const alternatives = s.oneOf || s.anyOf;
  const useNested =
    depth < 5 &&
    !options &&
    (type === "array" ||
      Object.keys(s.properties || {}).length ||
      alternatives?.length);
  function checked(v) {
    if (v !== undefined) validate(v, s, name);
    return v;
  }
  if (useNested) {
    const group = el("details", null, "nested"),
      content = el("div", null, "list");
    group.append(
      el("summary", title + (type === "array" ? " · list" : "")),
      content,
    );
    if (desc) group.title = desc;
    container.append(group);
    if (required) group.open = true;
    if (alternatives?.length) {
      const pick = select(
        "Format for " + name,
        alternatives.map(
          (a, i) =>
            i +
            1 +
            " · " +
            (a.type || Object.keys(a.properties || {}).join(", ") || "JSON"),
        ),
      );
      const holder = el("div", null, "list");
      content.append(pick, holder);
      let get;
      pick.onchange = () => {
        holder.replaceChildren();
        get = fieldsFor(
          holder,
          name,
          alternatives[pick.selectedIndex],
          required,
          value,
          desc,
          depth + 1,
        );
      };
      pick.onchange();
      return () => checked(get());
    }
    if (type === "array") {
      const items = new Map(),
        add = btn("Add " + name, () => {
          const item = el("div", null, "list");
          const get = fieldsFor(
            item,
            name + " item",
            s.items || {},
            true,
            "",
            "",
            depth + 1,
          );
          item.append(
            btn("Remove item", () => {
              item.remove();
              items.delete(item);
            }),
          );
          items.set(item, get);
          content.insertBefore(item, add);
        });
      const empty = input("Send empty " + name);
      empty.type = "checkbox";
      content.append(add, label("Send an empty list", empty));
      return () => {
        const list = [...items.values()].map((get) => get());
        if (list.includes(undefined))
          throw Error("Complete or remove blank " + name + " items");
        return checked(list.length || empty.checked ? list : undefined);
      };
    }
    const object = Object.entries(s.properties).map(([key, v]) => [
      key,
      fieldsFor(
        content,
        key,
        v,
        s.required?.includes(key),
        "",
        v.description,
        depth + 1,
      ),
    ]);
    return () => {
      const data = Object.fromEntries(
        object.map(([k, f]) => [k, f()]).filter(([, v]) => v !== undefined),
      );
      return checked(Object.keys(data).length ? data : undefined);
    };
  }
  const complex =
    ["array", "object"].includes(type) ||
    (!type && !options && (s.oneOf || s.anyOf));
  const node = options
    ? select(name, ["", ...options.map((v) => String(v))])
    : input(
        name,
        value ?? "",
        complex || /^(body|message|description|content|text|key)$/.test(name)
          ? 4
          : 0,
      );
  if (
    ["password", "client_secret", "access_token", "secret", "token"].includes(
      name,
    ) &&
    node.tagName === "INPUT"
  )
    node.type = "password";
  if (options && value !== "") node.value = String(value);
  if (!options && s.default !== undefined)
    node.placeholder = "Default · " + String(s.default);
  const l = label(title + (complex ? " (JSON)" : ""), node);
  l.title = desc || s.description || "";
  container.append(l);
  if (l.title && depth === 0 && l.title.length < 160)
    l.append(el("small", l.title));
  return () => {
    if (node.value === "") return undefined;
    if (options) return checked(options[node.selectedIndex - 1]);
    let v = node.value;
    if (complex || ["integer", "number"].includes(type)) {
      try {
        v = JSON.parse(v);
      } catch {
        throw Error("Invalid " + name + ". Expected " + (type || "JSON"));
      }
    }
    return checked(v);
  };
}
