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

import { action } from "~/routes/api.proxy";

function askRequest(init: RequestInit = {}) {
  return new Request("http://web.test/api/ask/stream", { method: "POST", body: "{}", ...init });
}

function stubUpstream(headers: Record<string, string>) {
  const fetchMock = vi.fn().mockResolvedValue(new Response("data: {}\n\n", { headers }));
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
          "x-forwarded-for": "1.2.3.4",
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
});
