import { serverEnv } from "../lib/env.server";
import { FILE_TOO_LARGE, MAX_FILE_BYTES } from "../lib/uploadLimit";

const API_URL = (serverEnv("API_URL") ?? "http://localhost:8000").replace(/\/+$/, "");
const API_KEY = serverEnv("API_KEY") ?? "";
const TENANT_ID = serverEnv("TENANT_ID") ?? "";

// Everything else (credentials, forwarding and connection headers) stays here.
const FORWARDED_HEADERS = ["accept", "accept-language", "content-type"];

// Node's fetch decompresses the body, and the connection to the API is its own.
const DROPPED_RESPONSE_HEADERS = [
  "content-encoding",
  "content-length",
  "connection",
  "keep-alive",
  "transfer-encoding",
];

// Everything the client in lib/api.ts calls. The API offers more, such as deleting.
const ROUTES = [
  { method: "GET", path: /^\/(documents|sessions)$/ },
  { method: "GET", path: /^\/(sessions|upload\/status)\/[^/]+$/ },
  { method: "POST", path: /^\/(upload|ask\/stream)$/ },
];

const KB = 1024;
const MAX_BODY_BYTES = 64 * KB;
const MAX_UPLOAD_BYTES = MAX_FILE_BYTES + 64 * KB; // the largest file, and the form around it

const reply = (status: number, detail: string, headers?: HeadersInit) =>
  Response.json({ detail }, { status, headers });

const unavailable = () => reply(502, "The document service is unavailable");

/**
 * Whether the API's host (Render) replied in its place because the API sleeps. Such a
 * request never reached the API. The header is undocumented; the challenge is Cloudflare's.
 */
const isAsleep = ({ headers }: Response) =>
  headers.get("x-render-routing")?.startsWith("hibernate") || headers.has("cf-mitigated");

/**
 * Has the browser wake the API, which means telling it where the API is. Any path wakes it, but
 * EasyPrivacy blocks onrender.com/health, and with it Brave and many ad blockers do.
 */
const asleep = () =>
  Response.json(
    { detail: "The server is still waking up. Please try again in a minute.", wake_url: `${API_URL}/` },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );

/** Whether the API reads `path` as it is written: an encoded slash could make another path of it. */
function isUnambiguous(path: string): boolean {
  try {
    return !/[/\\%\p{Cc}]/u.test(path.split("/").map(decodeURIComponent).join(""));
  } catch {
    return false;
  }
}

/** The request's body, or undefined if it is larger than `limit`. Rejects if it cannot be read. */
async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (Number(request.headers.get("content-length")) > limit) return undefined;
  // Chunks are copied and not kept: each is an object, which takes far more memory than a single byte.
  let buffer = new Uint8Array(Math.min(limit, 64 * KB));
  let size = 0;
  // A chunked request declares no length. Its stream is not cancelled when it is too
  // large, which would close the connection before the reply could be sent.
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    const end = size + value.byteLength;
    if (end > limit) return undefined;
    if (end > buffer.length) {
      const larger = new Uint8Array(Math.min(limit, Math.max(end, 2 * buffer.length)));
      larger.set(buffer.subarray(0, size));
      buffer = larger;
    }
    buffer.set(value, size);
    size = end;
  }
  return buffer.subarray(0, size);
}

/** The reply for a browser that has left. Nobody reads it, and nothing failed upstream. */
function browserLeft(): Response {
  return new Response(null, { status: 499 });
}

/**
 * Pass `body` through. Once `signal` is aborted the browser is gone, so the
 * failed read this causes just ends the stream: the dev server would report it
 * as a server error. Any other failure still breaks the stream.
 */
function endQuietlyOnAbort(body: ReadableStream<Uint8Array>, signal: AbortSignal): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        if (!signal.aborted) throw error;
        controller.close();
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

async function forward(request: Request): Promise<Response> {
  // For replies sent before all of the body is read. What is left of it would block the connection.
  const unread: Record<string, string> = request.body ? { Connection: "close" } : {};

  // This proxy attaches a server-side credential, so never act on a request a
  // third-party site initiated (CSRF) even when credentials are not cookies.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response("Forbidden", { status: 403, headers: unread });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const target = `${API_URL}${path}${url.search}`;

  const routes = isUnambiguous(path) ? ROUTES.filter((route) => route.path.test(path)) : [];
  if (routes.length === 0) return reply(404, "Not found", unread);
  if (!routes.some((route) => route.method === request.method)) {
    return reply(405, "Method not allowed", { ...unread, Allow: routes.map((route) => route.method).join(", ") });
  }

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (API_KEY) headers.set("X-API-Key", API_KEY);
  if (TENANT_ID) headers.set("X-Tenant-Id", TENANT_ID);
  // For the API's limits per visitor. The host adds the address it sees at the end;
  // whatever comes before that can be made up by the visitor.
  const visitor = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (visitor) headers.set("X-Visitor-Ip", visitor);

  const isUpload = path === "/upload";
  let body: Uint8Array<ArrayBuffer> | undefined;
  try {
    body = await readBody(request, isUpload ? MAX_UPLOAD_BYTES : MAX_BODY_BYTES);
  } catch {
    return request.signal.aborted ? browserLeft() : reply(400, "The request could not be read", unread);
  }
  if (!body) return reply(413, isUpload ? FILE_TOO_LARGE : "Request too large", unread);

  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "GET" ? undefined : body,
      redirect: "manual",
      // Stop the upstream work (an answer being generated) if the browser leaves.
      signal: request.signal,
    });
    if (isAsleep(response)) {
      await response.body?.cancel();
      return asleep();
    }
    // Following it would send the credentials along, and passing it on would tell where the API is.
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      return unavailable();
    }
    const responseHeaders = new Headers(response.headers);
    for (const name of DROPPED_RESPONSE_HEADERS) responseHeaders.delete(name);
    // The server's compression middleware would hold back small event writes.
    if (responseHeaders.get("content-type")?.startsWith("text/event-stream")) {
      responseHeaders.set("cache-control", "no-cache, no-transform");
    }
    return new Response(response.body && endQuietlyOnAbort(response.body, request.signal), {
      status: response.status,
      headers: responseHeaders,
    });
  } catch {
    if (request.signal.aborted) return browserLeft();
    return unavailable();
  }
}

export function loader({ request }: { request: Request }) {
  return forward(request);
}

export function action({ request }: { request: Request }) {
  return forward(request);
}
