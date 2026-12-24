import { describe, expect, it, vi } from "vitest";
import { ApiError, listDocuments, listSessions } from "~/lib/api";

function stubFetch(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

describe("API client errors", () => {
  it("throws ApiError with the server's detail", async () => {
    stubFetch(404, { detail: "Document not found" });

    const request = listDocuments();

    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ status: 404, message: "Document not found" });
  });

  it("falls back to a status message when detail is not text", async () => {
    stubFetch(422, { detail: [{ msg: "x" }] });

    await expect(listSessions("d")).rejects.toMatchObject({ message: "Request failed (422)" });
  });
});

describe("ApiError.retryAfter", () => {
  it.each([
    [{ "Retry-After": "3600" }, 3600],
    [{ "Retry-After": "Wed, 21 Oct 2026 07:28:00 GMT" }, undefined],
    [{}, undefined],
  ])("reads the seconds to wait from %j", async (headers, expected) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 429, headers })));

    const error = await listDocuments().catch((e) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.retryAfter).toBe(expected);
  });
});

describe("listDocuments", () => {
  it.each([
    [0, "/api/documents"],
    [100, "/api/documents?offset=100"],
  ])("pages from offset %i and returns the total", async (offset, url) => {
    stubFetch(200, { documents: [], total: 120 });

    await expect(listDocuments(offset)).resolves.toEqual({ documents: [], total: 120 });

    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(url);
  });
});
