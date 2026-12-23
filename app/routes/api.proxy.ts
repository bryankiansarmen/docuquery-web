import { serverEnv } from "../lib/env.server";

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
  // This proxy attaches a server-side credential, so never act on a request a
  // third-party site initiated (CSRF) even when credentials are not cookies.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response("Forbidden", { status: 403 });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const target = `${API_URL}${path}${url.search}`;

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (API_KEY) headers.set("X-API-Key", API_KEY);
  if (TENANT_ID) headers.set("X-Tenant-Id", TENANT_ID);

  let body: ArrayBuffer | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    try {
      body = await request.arrayBuffer();
    } catch {
      return browserLeft();
    }
  }

  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      // Stop the upstream work (an answer being generated) if the browser leaves.
      signal: request.signal,
    });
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
    return Response.json(
      { detail: "The document service is unavailable" },
      { status: 502 },
    );
  }
}

export function loader({ request }: { request: Request }) {
  return forward(request);
}

export function action({ request }: { request: Request }) {
  return forward(request);
}
