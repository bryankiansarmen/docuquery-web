// @vitest-environment node
import { once } from "node:events";
import { createServer, type IncomingMessage, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

// The proxy reads these at import time. All three are set so .env is never read.
vi.hoisted(() => {
  process.env.API_URL = "http://api.test";
  process.env.API_KEY = "test-key";
  process.env.TENANT_ID = "test-tenant";
});

import { action, loader } from "~/routes/api.proxy";

function askRequest(init: RequestInit = {}) {
  return new Request("http://web.test/api/ask/stream", { method: "POST", body: "{}", ...init });
}

function stubUpstream(headers: Record<string, string>) {
  const fetchMock = vi.fn().mockImplementation(async () => new Response("data: {}\n\n", { headers }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let upstream: Server | undefined;

/** Send the proxy's requests to a real HTTP server, where undici's own rules apply. */
async function listenUpstream(listener: RequestListener) {
  const server = (upstream = createServer(listener));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const realFetch = fetch;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => realFetch(url.replace("http://api.test", origin), init));
}

async function readBytes(message: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of message) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** A body far over every limit, and how much of it was asked for. */
function hugeBody() {
  let bytes = 0;
  let isCancelled = false;
  const body = new ReadableStream(
    {
      pull(controller) {
        if (bytes >= 40 * 1024 * 1024) return controller.close();
        bytes += 64 * 1024;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
      cancel() {
        isCancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { body, pulled: () => bytes, cancelled: () => isCancelled };
}

describe("API proxy", () => {
  afterEach(() => {
    upstream?.closeAllConnections();
    upstream?.close();
    upstream = undefined;
  });

  it("forwards only the allowed request headers and its own credentials", async () => {
    const fetchMock = stubUpstream({});
    const allowed = { accept: "text/event-stream", "accept-language": "en", "content-type": "application/json" };

    await action({
      request: askRequest({
        headers: {
          ...allowed,
          authorization: "Bearer x",
          cookie: "a=b",
          connection: "keep-alive",
          "content-length": "2",
          expect: "100-continue",
          "transfer-encoding": "chunked",
          "x-api-key": "client",
          "x-tenant-id": "client",
          "x-visitor-ip": "9.9.9.9",
          "x-anything": "x",
        },
      }),
    });

    expect(Object.fromEntries(fetchMock.mock.calls[0][1].headers)).toEqual({
      ...allowed,
      "x-api-key": "test-key",
      "x-tenant-id": "test-tenant",
    });
  });

  it.each([
    ["203.0.113.1", "203.0.113.1"],
    ["9.9.9.9, 203.0.113.1", "203.0.113.1"], // a visitor can add addresses, but only in front
    ["", null],
  ])("tells the API which visitor is asking (%j)", async (forwarded, expected) => {
    const fetchMock = stubUpstream({});

    await action({ request: askRequest({ headers: { "x-forwarded-for": forwarded, "x-visitor-ip": "9.9.9.9" } }) });

    const { headers } = fetchMock.mock.calls[0][1];
    expect(headers.get("x-visitor-ip")).toBe(expected);
    expect(headers.has("x-forwarded-for")).toBe(false);
  });

  it.each<Record<string, string>>([
    { "x-render-routing": "hibernate-rate-limited" },
    { "cf-mitigated": "challenge" },
  ])("tells the browser how to wake an API whose host refuses with %j", async (headers) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Too Many Requests", { status: 429, headers })));

    const response = await loader({ request: new Request("http://web.test/api/documents") });

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      detail: "The server is still waking up. Please try again in a minute.",
      wake_url: "http://api.test/health",
    });
  });

  it("passes on a 429 of the API itself", async () => {
    const refusal = () => Response.json({ detail: "Slow down" }, { status: 429, headers: { "retry-after": "7" } });
    vi.stubGlobal("fetch", vi.fn(async () => refusal()));

    const response = await loader({ request: new Request("http://web.test/api/documents") });

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(await response.json()).toEqual({ detail: "Slow down" });
  });

  it.each<Record<string, string>>([{ "transfer-encoding": "chunked" }, { expect: "100-continue" }])(
    "delivers an upload sent with %j intact",
    async (headers) => {
      let received: { type?: string; body: Buffer } | undefined;
      await listenUpstream(async (req, res) => {
        received = { type: req.headers["content-type"], body: await readBytes(req) };
        res.end("{}");
      });
      const form = new FormData();
      form.append("file", new File([Uint8Array.from({ length: 5000 }, (_, i) => i % 256)], "a.pdf"));
      const encoded = new Request("http://web.test", { method: "POST", body: form });
      const type = encoded.headers.get("content-type")!;
      const body = Buffer.from(await encoded.arrayBuffer());

      const response = await action({ request: askRequest({ body, headers: { ...headers, "content-type": type } }) });

      expect(response.status).toBe(200);
      expect(received?.type).toBe(type);
      expect(received?.body.equals(body)).toBe(true);
    },
  );

  it("does not copy the upstream's hop-by-hop headers", async () => {
    stubUpstream({ connection: "close", "keep-alive": "timeout=5", "transfer-encoding": "chunked", "x-kept": "1" });

    const { headers } = await action({ request: askRequest() });

    expect(Object.keys(Object.fromEntries(headers)).sort()).toEqual(["content-type", "x-kept"]);
  });

  it("ends the stream without an error when the browser leaves, and stops the upstream", async () => {
    let upstreamClosed: Promise<unknown> | undefined;
    await listenUpstream((_, res) => {
      upstreamClosed = once(res, "close");
      res.writeHead(200, { "content-type": "text/event-stream" }).write("data: 1\n\n");
    });
    const controller = new AbortController();
    const response = await action({ request: askRequest({ signal: controller.signal }) });
    const reader = response.body!.getReader();
    await reader.read();

    const next = reader.read();
    controller.abort();

    await expect(next).resolves.toMatchObject({ done: true });
    await upstreamClosed;
  });

  it("breaks the stream when the upstream dies", async () => {
    let die = () => {};
    await listenUpstream((_, res) => {
      die = () => res.destroy();
      res.writeHead(200, { "content-type": "text/event-stream" }).write("data: 1\n\n");
    });
    const response = await action({ request: askRequest() });
    const reader = response.body!.getReader();
    await reader.read();

    die();

    await expect(reader.read()).rejects.toThrow();
  });

  it("prevents compression from buffering event streams", async () => {
    stubUpstream({ "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });

    const response = await action({ request: askRequest() });

    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
  });

  it("leaves the cache-control of other responses alone", async () => {
    stubUpstream({ "content-type": "application/json", "cache-control": "max-age=60" });

    const response = await action({ request: askRequest() });

    expect(response.headers.get("cache-control")).toBe("max-age=60");
  });

  it("passes the request's abort signal upstream", async () => {
    const fetchMock = stubUpstream({ "content-type": "text/event-stream" });
    const controller = new AbortController();

    await action({ request: askRequest({ signal: controller.signal }) });
    const { signal } = fetchMock.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    controller.abort();

    expect(signal.aborted).toBe(true);
  });

  it("does not report the browser leaving as an upstream failure", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => {
        controller.abort();
        throw controller.signal.reason;
      }),
    );

    const response = await action({ request: askRequest({ signal: controller.signal }) });

    expect(response.status).toBe(499);
  });

  it("does not fail when the browser leaves while sending the body", async () => {
    const fetchMock = stubUpstream({});
    const controller = new AbortController();
    const body = new ReadableStream({
      pull(stream) {
        controller.abort();
        stream.error(controller.signal.reason);
      },
    });
    const init = { body, signal: controller.signal, duplex: "half" } as RequestInit;

    const response = await action({ request: askRequest(init) });

    expect(response.status).toBe(499);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a real upstream failure as 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));

    const response = await action({ request: askRequest() });

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ detail: "The document service is unavailable" });
  });

  it("still rejects cross-site requests", async () => {
    const fetchMock = stubUpstream({});

    const response = await action({ request: askRequest({ headers: { "sec-fetch-site": "cross-site" } }) });

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("what it forwards", () => {
    const send = (method: string, path: string, init: RequestInit = {}) => {
      const request = new Request(`http://web.test/api${path}`, { method, ...init });
      return (method === "GET" || method === "HEAD" ? loader : action)({ request });
    };

    it.each([
      ["GET", "/documents"],
      ["GET", "/documents?offset=20"],
      ["GET", "/sessions?document_id=d1"],
      ["GET", "/sessions/3f2b8c1e-0d4a-4c55-9b7e-6a1f0e2d3c4b?document_id=d1"],
      ["GET", "/sessions/my%20chat?document_id=d1"],
      ["GET", "/upload/status/3f2b8c1e-0d4a-4c55-9b7e-6a1f0e2d3c4b"],
      ["POST", "/upload"],
      ["POST", "/ask/stream"],
    ])("forwards %s %s", async (method, path) => {
      const fetchMock = stubUpstream({});

      const response = await send(method, path);

      expect(response.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        `http://api.test${path}`,
        expect.objectContaining({ method }),
      );
    });

    it.each([
      ["DELETE", "/documents"],
      ["HEAD", "/documents"],
      ["POST", "/sessions"],
      ["DELETE", "/sessions/s1"],
      ["PUT", "/upload/status/j1"],
      ["GET", "/upload"],
      ["GET", "/ask/stream"],
    ])("answers %s %s with 405", async (method, path) => {
      const fetchMock = stubUpstream({});

      const response = await send(method, path);

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe(/upload$|ask/.test(path) ? "POST" : "GET");
      await expect(response.json()).resolves.toEqual({ detail: "Method not allowed" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      "",
      "/",
      "/docs",
      "/openapi.json",
      "/ask",
      "/health",
      "/documents/d1",
      "/documents/",
      "//documents",
      "/Documents",
      "/documents%2F",
      "/%64ocuments",
      "/documents/../docs",
      "/documents/%2e%2e/docs",
      "/documents;x",
      "/sessions/",
      "/sessions//s1",
      "/sessions/s1/",
      "/sessions/s1/more",
      "/sessions/..",
      "/sessions/%2e%2e",
      "/sessions/..%2Fdocuments",
      "/sessions/..%2fdocuments",
      "/sessions/..%5Cdocuments",
      "/sessions/..\\documents\\d1",
      "/sessions/%252e%252e%252Fdocuments",
      "/sessions/a%00",
      "/sessions/%",
      "/upload/status",
      "/upload/status/",
      "/upload/status/j1%2F..",
      "/upload/",
    ])("does not forward /api%s", async (path) => {
      const fetchMock = stubUpstream({});

      for (const method of ["GET", "POST"]) {
        const response = await send(method, path);

        expect(response.status).toBe(404);
        await expect(response.json()).resolves.toEqual({ detail: "Not found" });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ["PUT", "/upload", 405, {}],
      ["POST", "/anything", 404, {}],
      ["POST", "/upload", 403, { "sec-fetch-site": "cross-site" }],
    ])("refuses %s %s with %i without reading its body", async (method, path, status, headers) => {
      const { body, pulled } = hugeBody();

      const response = await send(method, path, { body, headers, duplex: "half" } as RequestInit);

      expect(response.status).toBe(status);
      expect(response.headers.get("connection")).toBe("close"); // or what was not read would block it
      expect(pulled()).toBe(0);
    });

    it.each([301, 302, 303, 307, 308])("neither follows nor passes on a %i", async (status) => {
      const seen: string[] = [];
      await listenUpstream((req, res) => {
        seen.push(req.url!);
        res.writeHead(status, { location: "/elsewhere" }).end("moved");
      });

      const response = await send("GET", "/documents");

      expect(response.status).toBe(502);
      expect(response.headers.has("location")).toBe(false);
      await expect(response.json()).resolves.toEqual({ detail: "The document service is unavailable" });
      expect(seen).toEqual(["/documents"]);
    });
  });

  describe("body size", () => {
    const KB = 1024;
    const UPLOAD_LIMIT = 4 * KB * KB + 64 * KB;
    const TOO_LARGE_FILE = { detail: "File too large. Maximum size is 4 MB" };
    const TOO_LARGE = { detail: "Request too large" };

    const post = (path: string, body: BodyInit, headers: HeadersInit = {}) =>
      action({
        request: new Request(`http://web.test/api${path}`, { method: "POST", body, headers, duplex: "half" } as RequestInit),
      });

    /** `size` bytes in pieces, as a chunked request brings them. */
    function chunked(size: number) {
      let left = size;
      return new ReadableStream({
        pull(controller) {
          if (left === 0) return controller.close();
          const length = Math.min(left, 64 * KB);
          left -= length;
          controller.enqueue(new Uint8Array(length));
        },
      });
    }

    it.each([
      ["/upload", UPLOAD_LIMIT, TOO_LARGE_FILE],
      ["/ask/stream", 64 * KB, TOO_LARGE],
    ])("refuses a declared length over the limit of %s before reading", async (path, limit, detail) => {
      const fetchMock = stubUpstream({});
      const { body, pulled } = hugeBody();

      const response = await post(path, body, { "content-length": String(limit + 1) });

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toEqual(detail);
      expect(pulled()).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ["/upload", UPLOAD_LIMIT, TOO_LARGE_FILE],
      ["/ask/stream", 64 * KB, TOO_LARGE],
    ])("stops reading an undeclared body at the limit of %s", async (path, limit, detail) => {
      const fetchMock = stubUpstream({});
      const { body, pulled, cancelled } = hugeBody();

      const response = await post(path, body);

      expect(response.status).toBe(413);
      await expect(response.json()).resolves.toEqual(detail);
      expect(pulled()).toBeLessThanOrEqual(limit + 2 * 64 * KB);
      // Cancelling would close the connection before the reply is sent.
      expect(cancelled()).toBe(false);
      expect(response.headers.get("connection")).toBe("close");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ["/upload", UPLOAD_LIMIT],
      ["/ask/stream", 64 * KB],
    ])("forwards a body of exactly the limit of %s", async (path, limit) => {
      const fetchMock = stubUpstream({});

      expect((await post(path, chunked(limit))).status).toBe(200);
      expect((await post(path, chunked(limit), { "content-length": String(limit) })).status).toBe(200);
      expect(fetchMock.mock.calls.map(([, init]) => init.body.byteLength)).toEqual([limit, limit]);

      expect((await post(path, chunked(limit + 1))).status).toBe(413);
    });

    it("copies the bytes of tiny chunks and keeps none of the chunks", async () => {
      const fetchMock = stubUpstream({});
      const COUNT = 200_000;
      const chunk = new Uint8Array(1);
      let sent = 0;
      const body = new ReadableStream(
        {
          pull(controller) {
            if (sent === COUNT) return controller.close();
            // The same object every time: a reader that kept the chunks would find them all alike.
            chunk[0] = sent++ % 251;
            controller.enqueue(chunk);
          },
        },
        { highWaterMark: 0 },
      );

      expect((await post("/upload", body)).status).toBe(200);

      const forwarded = Buffer.from(fetchMock.mock.calls[0][1].body);
      expect(forwarded.equals(Buffer.from(Array.from({ length: COUNT }, (_, i) => i % 251)))).toBe(true);
    });

    it("answers 400 when the body cannot be read although the browser is still there", async () => {
      const fetchMock = stubUpstream({});
      const body = new ReadableStream({ pull: (controller) => controller.error(new Error("malformed")) });

      const response = await post("/upload", body);

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ detail: "The request could not be read" });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
