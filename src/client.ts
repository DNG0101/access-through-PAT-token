const origin = "https://api.github.com";
export function safePath(path: string) {
  if (
    !/^\/(?!\/)/.test(path) ||
    /[\\#\s\x00-\x1f]/.test(path) ||
    new URL(path, origin).origin !== origin ||
    path
      .split("?")[0]
      .split("/")
      .some((x) => /^\.{1,2}$/.test(decodeURIComponent(x)))
  )
    throw Error("Invalid GitHub API path");
  return origin + path;
}
export function redact(s: string) {
  return s
    .replace(
      /(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]+|Bearer\s+[^\s"]+|-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi,
      "[redacted]",
    )
    .replace(
      /("(?:token|password|secret|access_token|authorization|client_secret|private_key)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
      '$1"[redacted]"',
    );
}
const advice: Record<number, string> = {
  401: "Token expired, revoked or invalid. Reconnect.",
  403: "Check rate limits, repository permissions, SSO, organization approval and plan.",
  404: "Verify target and token access. Private resources may be hidden.",
  409: "Conflict. Reload and compare before saving.",
  422: "Check fields, branch protection and current SHA.",
  429: "Rate limited. Wait for reset.",
};
type Result = {
  status: number;
  data: unknown;
  headers: Record<string, string>;
  ms: number;
};
export class Session {
  #token: string;
  #controller = new AbortController();
  #queue: Promise<unknown> = Promise.resolve();
  #active = new Map<string, Promise<Result>>();
  #cache = new Map<string, Result>();
  #nextWrite = 0;
  #pause = 0;
  history: string[] = [];
  ok = 0;
  failed = 0;
  expired: () => void;
  notify: (result: Result) => void;
  constructor(
    token: string,
    expired: () => void,
    notify: (result: Result) => void,
  ) {
    this.expired = expired;
    this.notify = notify;
    if (!token || /\s/.test(token)) throw Error("Enter a valid token");
    this.#token = token;
  }
  get signal() {
    return this.#controller.signal;
  }
  cancel() {
    this.#controller.abort();
    this.#controller = new AbortController();
    this.#active.clear();
  }
  close() {
    this.cancel();
    this.#token = "";
    this.#cache.clear();
    this.history = [];
  }
  request(
    path: string,
    method = "GET",
    body?: unknown,
    accept = "application/vnd.github+json",
  ) {
    const asset = body instanceof Blob;
    const markdown = path === "/markdown/raw" && method === "POST";
    if (
      asset &&
      (method !== "POST" ||
        !/^\/repos\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/releases\/\d+\/assets\?/.test(
          path,
        ) ||
        !new URLSearchParams(path.split("?")[1]).get("name"))
    )
      throw Error("Expected a GitHub release asset destination");
    if (markdown && typeof body !== "string")
      throw Error("Expected Markdown text");
    const url = asset
        ? safePath(path).replace(origin, "https://uploads.github.com")
        : safePath(path),
      token = this.#token;
    if (
      !token ||
      !["GET", "PUT", "PATCH", "POST", "DELETE", "HEAD"].includes(method)
    )
      throw Error("Disconnected or unsupported method");
    const payload = asset
      ? body
      : markdown
        ? String(body)
        : body === undefined
          ? undefined
          : JSON.stringify(body);
    const binary = accept === "application/octet-stream";
    if (
      [
        url,
        decodeURIComponent(url),
        typeof payload === "string" ? payload : "",
        accept,
      ].some((x) => x.includes(token))
    )
      throw Error("Credentials cannot be used as request data");
    const signal = this.#controller.signal,
      read = method === "GET",
      key = method + url + accept;
    if (read && this.#active.has(key)) return this.#active.get(key)!;
    const perform = async (): Promise<Result> => {
      signal.throwIfAborted();
      const cached = read ? this.#cache.get(key) : undefined;
      const headers: Record<string, string> = {
        Authorization: "Bearer " + this.#token,
        Accept: accept,
        "X-GitHub-Api-Version": "2026-03-10",
      };
      if (payload !== undefined)
        headers["Content-Type"] = asset
          ? "application/octet-stream"
          : markdown
            ? "text/plain; charset=utf-8"
            : "application/json";
      if (asset) {
        const decoder = new TextDecoder();
        let tail = "";
        for (let offset = 0; offset < body.size; offset += 1048576) {
          signal.throwIfAborted();
          const block =
            tail +
            decoder.decode(
              await body.slice(offset, offset + 1048576).arrayBuffer(),
              { stream: true },
            );
          if (block.includes(token))
            throw Error("Active credential detected in file");
          tail = block.slice(-token.length);
        }
      }
      if (cached?.headers.etag) headers["If-None-Match"] = cached.headers.etag;
      const start = performance.now();
      for (let attempt = 0; ; attempt++) {
        const wait =
          Math.max(this.#pause, read ? 0 : this.#nextWrite) - Date.now();
        if (wait > 60000)
          throw Error(
            "Rate limited until " + new Date(this.#pause).toLocaleTimeString(),
          );
        if (wait > 0)
          await new Promise<void>((resolve) => setTimeout(resolve, wait));
        signal.throwIfAborted();
        if (!read) {
          this.#cache.clear();
          this.#nextWrite = Date.now() + 1050;
        }
        const response = await fetch(url, {
          method,
          headers,
          body: payload,
          redirect: "error",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(asset || binary ? 300000 : 30000),
          ]),
        }).catch(() => {
          throw Error(
            signal.aborted
              ? "Cancelled. Verify pending writes."
              : "Network, timeout, CORS or blocked redirect. Check GitHub before repeating a write.",
          );
        });
        const h = Object.fromEntries(response.headers.entries());
        if (h["retry-after"])
          this.#pause = Date.now() + Number(h["retry-after"]) * 1000;
        if (h["x-ratelimit-remaining"] === "0")
          this.#pause = Number(h["x-ratelimit-reset"]) * 1000;
        if (read && response.status >= 500 && attempt < 2) {
          await new Promise((r) =>
            setTimeout(r, 350 * 2 ** attempt + Math.random() * 200),
          );
          continue;
        }
        const bytes = binary && response.ok ? await response.blob() : undefined;
        const raw = bytes ? "" : await response.text();
        signal.throwIfAborted();
        let data: unknown = bytes ?? raw;
        try {
          data = JSON.parse(raw);
        } catch {}
        const result = {
          status: response.status,
          data: response.status === 304 && cached ? cached.data : data,
          headers: h,
          ms: Math.round(performance.now() - start),
        };
        this.history.unshift(
          method +
            " " +
            redact(path.split("?")[0]) +
            " · " +
            response.status +
            " · " +
            result.ms +
            " ms",
        );
        this.history.length = Math.min(30, this.history.length);
        if (!response.ok && response.status !== 304) {
          if (response.status === 429 || /secondary rate limit/i.test(raw))
            this.#pause = Math.max(this.#pause, Date.now() + 60000);
          if (response.status === 401) this.expired();
          const error = Error(
            method +
              " " +
              redact(path.split("?")[0]) +
              " · " +
              response.status +
              " " +
              (advice[response.status] || "Check GitHub documentation.") +
              " " +
              redact(raw.split(token).join("[redacted]")).slice(0, 800),
          );
          const hints: Record<string, string> = {};
          for (const k of [
            "x-accepted-github-permissions",
            "x-accepted-oauth-scopes",
            "retry-after",
            "x-ratelimit-remaining",
          ])
            if (h[k]) hints[k] = redact(h[k]);
          if (h["x-github-sso"]) hints["x-github-sso"] = "required";
          throw Object.assign(error, {
            status: response.status,
            headers: hints,
            limited: this.#pause > Date.now() || response.status === 429,
          });
        }
        if (!binary && read && h.etag && raw.length < 1500000 && response.ok) {
          if (this.#cache.size >= 12)
            this.#cache.delete(this.#cache.keys().next().value!);
          this.#cache.set(key, result);
        }
        this.ok++;
        this.notify(result);
        return result;
      }
    };
    const job: Promise<Result> = this.#queue
      .then(perform)
      .catch((e) => {
        this.failed++;
        throw e;
      })
      .finally(() => {
        if (this.#active.get(key) === job) this.#active.delete(key);
      });
    this.#queue = job.catch(() => {});
    if (read) this.#active.set(key, job);
    return job;
  }
}
