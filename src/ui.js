import { redact } from "./client.js";
import { typed } from "./forms.js";
export const $ = (s) => document.querySelector(s),
  work = $("#work"),
  fmt = (x) => JSON.stringify(x, null, 2);
export function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
export function box(...children) {
  const e = el("article");
  e.append(...children);
  return e;
}
export function row(...children) {
  const e = el("div", null, "row");
  e.append(...children);
  return e;
}
export function label(name, input) {
  const l = el("label", name);
  l.append(input);
  return l;
}
export function input(name, value = "", lines = 0) {
  let e = el(lines ? "textarea" : "input");
  e.value = value;
  e.placeholder = name;
  e.setAttribute("aria-label", name);
  e.autocomplete = "off";
  e.spellcheck = false;
  if (lines) e.rows = lines;
  return e;
}
export function select(name, values) {
  const e = el("select");
  e.setAttribute("aria-label", name);
  for (let v of values) e.add(new Option(v, v));
  return e;
}
let timer;
export function notice(message = "", error = false) {
  const n = $("#notice");
  clearTimeout(timer);
  n.hidden = !message;
  n.textContent = redact(message);
  n.className = error ? "error" : "";
  timer = setTimeout(() => (n.hidden = true), error ? 15000 : 3000);
}
$("#notice").onclick = () => notice();
export async function run(fn) {
  try {
    await fn();
  } catch (e) {
    notice(e.message || "Cancelled", true);
  }
}
export function btn(title, fn, cls) {
  let b = el("button", title, cls);
  b.onclick = async () => {
    if (b.disabled) return;
    b.disabled = true;
    try {
      await run(fn);
    } finally {
      b.disabled = false;
    }
  };
  return b;
}
export function link(title, url) {
  let a = el("a", title);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
export function save(name, data) {
  let a = el("a");
  a.download = name;
  a.href = URL.createObjectURL(
    new Blob([data], { type: "application/octet-stream" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function approve(target, preview) {
  const d = $("dialog"),
    field = $("#confirm"),
    apply = $("#apply");
  if (d.open) throw Error("Finish pending review");
  $("#review").textContent = redact(preview);
  $("#confirmLabel").textContent =
    "Type " + target + " to authorize this change";
  field.value = "";
  apply.disabled = true;
  field.oninput = () => (apply.disabled = !typed(target, field.value));
  return new Promise((resolve) => {
    d.returnValue = "";
    d.onclose = () => {
      const yes = d.returnValue === "confirm" && typed(target, field.value);
      field.value = "";
      $("#review").textContent = "";
      field.oninput = d.onclose = null;
      resolve(yes);
    };
    $("#back").onclick = () => d.close();
    apply.onclick = () => d.close("confirm");
    d.showModal();
  });
}
export function display(out, r) {
  const text = redact(
      typeof r.data === "string" ? r.data : (fmt(r.data) ?? ""),
    ),
    pre = el("pre", text || "No response body"),
    find = input("Filter response lines");
  find.oninput = () =>
    (pre.textContent = text
      .split("\n")
      .filter((l) => l.toLowerCase().includes(find.value.toLowerCase()))
      .join("\n"));
  const head = el("details");
  head.append(
    el("summary", "Response headers"),
    el("pre", redact(fmt(r.headers))),
  );
  const tree = (k, v) => {
    if (!v || typeof v !== "object")
      return el("p", k + " · " + redact(String(v)));
    let d = el("details");
    d.append(el("summary", k + " (" + Object.keys(v).length + ")"));
    d.ontoggle = () => {
      if (d.open && d.childElementCount === 1)
        for (let [a, b] of Object.entries(v).slice(0, 200))
          d.append(tree(a, b));
    };
    return d;
  };
  out.replaceChildren(
    row(
      el("b", "HTTP " + r.status + " · " + r.ms + " ms"),
      btn("Copy", () => navigator.clipboard.writeText(text)),
      btn("Download", () => save("response.txt", text)),
    ),
    head,
    find,
    pre,
  );
  try {
    out.append(tree("Explore JSON", JSON.parse(text)));
  } catch {}
}
