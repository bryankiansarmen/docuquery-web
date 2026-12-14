import { serverEnv } from "../lib/env.server";

const API_URL = (serverEnv("API_URL") ?? "http://localhost:8000").replace(/\/+$/, "");
const API_KEY = serverEnv("API_KEY") ?? "";
const TENANT_ID = serverEnv("TENANT_ID") ?? "";

async function forward(request: Request): Promise<Response> {
  // This proxy attaches a server-side credential, so never act on a request a
  // third-party site initiated (CSRF) even when credentials are not cookies.
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response("Forbidden", { status: 403 });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const target = `${API_URL}${path}${url.search}`;

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("cookie");
  headers.delete("origin");
  headers.delete("referer");
  headers.delete("x-api-key");
  headers.delete("x-tenant-id");
  if (API_KEY) headers.set("X-API-Key", API_KEY);
  if (TENANT_ID) headers.set("X-Tenant-Id", TENANT_ID);

  const body =
    request.method === "GET" || request.method === "HEAD"
      ? undefined
      : await request.arrayBuffer();

  try {
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
    });
    const responseHeaders = new Headers(response.headers);
    // Node's fetch decompresses the body; forwarding these would corrupt it.
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    responseHeaders.delete("transfer-encoding");
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  } catch {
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
