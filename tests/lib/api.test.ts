import { describe, expect, it, vi } from "vitest";
import { ApiError, askQuestion, listDocuments } from "~/lib/api";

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

    await expect(askQuestion("q", "d")).rejects.toMatchObject({ message: "Request failed (422)" });
  });
});
