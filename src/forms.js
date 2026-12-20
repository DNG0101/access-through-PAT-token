export function validate(x, s = {}, name = "body") {
  const fail = (msg) => {
    throw Error(name + " " + msg);
  };
  if (s.enum && !s.enum.includes(x)) fail("must match a listed value");
  for (const a of s.allOf || []) validate(x, a, name);
  const alternatives = s.oneOf || s.anyOf;
  if (
    alternatives &&
    !alternatives.some((a) => {
      try {
        validate(x, a, name);
        return true;
      } catch {
        return false;
      }
    })
  )
    fail("does not match the supported alternatives");
  if (
    s.type &&
    ![s.type]
      .flat()
      .some((t) =>
        t === "integer"
          ? Number.isSafeInteger(x)
          : t === "array"
            ? Array.isArray(x)
            : t === "object"
              ? x !== null && typeof x === "object" && !Array.isArray(x)
              : t === "null"
                ? x === null
                : typeof x === t,
      )
  )
    fail("requires " + s.type);
  if (
    typeof x === "number" &&
    (x < s.minimum || x > s.maximum || !Number.isFinite(x))
  )
    fail("is out of range");
  if (
    typeof x === "string" &&
    (x.length < s.minLength || x.length > s.maxLength)
  )
    fail("has invalid length");
  if (Array.isArray(x))
    x.forEach((v, i) => validate(v, s.items, name + "[" + i + "]"));
  if (x && typeof x === "object") {
    for (let k of s.required || [])
      if (!Object.hasOwn(x, k)) fail("requires " + k);
    for (let [k, v] of Object.entries(x))
      if (Object.hasOwn(s.properties || {}, k))
        validate(v, s.properties[k], name + "." + k);
  }
}
export function segment(value) {
  if (!value || value === "." || value === ".." || /[\\\x00-\x1f]/.test(value))
    throw Error("Invalid path segment");
  return encodeURIComponent(value);
}
export function route(op, form, values) {
  let path = op.path,
    q = new URLSearchParams();
  for (let p of form.params) {
    let v = values[p.name];
    if (v == null || v === "") {
      if (p.required) throw Error("Missing " + p.name);
      continue;
    }
    if (p.in === "path")
      path = path.replace(
        "{" + p.name + "}",
        ["path", "ref"].includes(p.name)
          ? String(v).split("/").map(segment).join("/")
          : segment(String(v)),
      );
    else if (p.in === "query") q.set(p.name, String(v));
    else if (p.required) throw Error("Custom header unavailable");
  }
  if (path.includes("{")) throw Error("Unresolved path");
  return path + (q.size ? "?" + q : "");
}
export function decode(b64) {
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)),
  );
}
export function encode(str) {
  return btoa(
    Array.from(new TextEncoder().encode(str), (b) =>
      String.fromCharCode(b),
    ).join(""),
  );
}
export function typed(target, answer) {
  return !!target && target === answer;
}
