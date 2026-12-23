// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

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

describe("API proxy", () => {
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
    const logged = vi.spyOn(console, "error");

    const response = await action({ request: askRequest({ signal: controller.signal }) });

    expect(response.status).toBe(499);
    expect(logged).not.toHaveBeenCalled();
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
