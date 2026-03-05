import { getEnv } from "../config.ts";
import { logger } from "../logger.ts";
import { WQ_BASE_URL } from "./constants.ts";

type RequestResult<T> = {
  status: number;
  headers: Headers;
  data: T;
};

export class BrainClient {
  private cookies: Map<string, string> = new Map();
  private authenticated = false;

  private buildCookieHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  private parseCookies(headers: Headers): void {
    // getSetCookie() returns all Set-Cookie headers as an array (standard Fetch API)
    const fn = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const cookies: string[] = fn ? fn.call(headers) : [];
    for (const cookieStr of cookies) {
      const semi = cookieStr.indexOf(";");
      const pair = semi === -1 ? cookieStr : cookieStr.slice(0, semi);
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  async authenticate(): Promise<void> {
    const { WQ_USERNAME, WQ_PASSWORD } = getEnv();
    const credentials = btoa(`${WQ_USERNAME}:${WQ_PASSWORD}`);

    logger.info("Authenticating with WQ BRAIN...");
    const res = await fetch(`${WQ_BASE_URL}/authentication`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Authentication failed: ${res.status} ${res.statusText}${text ? ` — ${text}` : ""}`);
    }

    this.parseCookies(res.headers);
    this.authenticated = true;
    logger.success("Authenticated with WQ BRAIN");
  }

  /** Generic request wrapper. Auto-authenticates, handles 429 and 401. */
  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<RequestResult<T>> {
    if (!this.authenticated) {
      await this.authenticate();
    }
    return this._doRequest<T>(method, path, body, /* retryOnAuth */ true);
  }

  private async _doRequest<T>(
    method: string,
    path: string,
    body: unknown,
    retryOnAuth: boolean,
  ): Promise<RequestResult<T>> {
    const url = `${WQ_BASE_URL}${path}`;
    const reqHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const cookieStr = this.buildCookieHeader();
    if (cookieStr) reqHeaders["Cookie"] = cookieStr;

    const init: RequestInit = { method, headers: reqHeaders };
    if (body !== undefined) init.body = JSON.stringify(body);

    logger.debug(`→ ${method} ${path}`);
    const res = await fetch(url, init);
    this.parseCookies(res.headers);

    // Respect rate limit
    if (res.status === 429) {
      const retryAfter = res.headers.get("Retry-After");
      const waitMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : 5_000;
      logger.warn(`Rate limited — waiting ${waitMs}ms`);
      await sleep(waitMs);
      return this._doRequest<T>(method, path, body, retryOnAuth);
    }

    // Re-auth once on session expiry
    if (res.status === 401 && retryOnAuth) {
      logger.warn("Session expired, re-authenticating...");
      this.authenticated = false;
      await this.authenticate();
      return this._doRequest<T>(method, path, body, /* retryOnAuth */ false);
    }

    let data: T;
    const ct = res.headers.get("Content-Type") ?? "";
    if (res.status !== 204 && ct.includes("application/json")) {
      data = (await res.json()) as T;
    } else {
      // e.g. 202 Accepted with no body
      data = {} as T;
    }

    logger.debug(`← ${res.status} ${path}`);
    return { status: res.status, headers: res.headers, data };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

let _client: BrainClient | null = null;

export function getBrainClient(): BrainClient {
  if (!_client) _client = new BrainClient();
  return _client;
}
