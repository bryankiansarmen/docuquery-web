import { readSse } from "./sse";
import { wakeApi } from "./wake";

/** How long to keep trying. The host can refuse the proxy for a minute after the API itself is up. */
const WAKE_MS = 300_000;

export type DocumentMeta = {
  document_id: string;
  file_name: string;
  uploaded_at: string;
  chunk_count?: number;
  page_count?: number;
};

export type SessionSummary = {
  session_id: string;
  title: string;
  message_count: number;
  updated_at?: string | null;
};

export type UploadStatus = "pending" | "processing" | "completed" | "failed";

export type UploadJob = {
  job_id: string;
  status: UploadStatus;
  message?: string;
  document_id?: string;
};

export type Source = {
  page: number | null;
  excerpt: string;
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
  sources?: Source[];
};

export type AskResponse = {
  answer: string;
  session_id?: string;
  source_file?: string;
  cache_type?: string;
  sources?: Source[];
};

export class ApiError extends Error {
  status: number;
  /** Seconds the server asked to wait before trying again. */
  retryAfter?: number;

  constructor(message: string, status: number, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/** Wait for `promise`, or reject as soon as `signal` is aborted. */
async function unlessAborted(promise: Promise<unknown>, signal?: AbortSignal | null): Promise<void> {
  signal?.throwIfAborted();
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal?.reason);
  });
  signal?.addEventListener("abort", onAbort);
  try {
    await Promise.race([promise, aborted]);
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Send a request through the proxy, throwing ApiError on a non-2xx reply. If the
 * API sleeps, wake it and send the request again: it never got there.
 */
async function apiRequest(path: string, options: RequestInit): Promise<Response> {
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const giveUpAt = Date.now() + WAKE_MS;

  // The server-side proxy adds X-API-Key/X-Tenant-Id, so the browser never
  // receives a credential it could leak in the bundle.
  for (;;) {
    const res = await fetch(`/api${path}`, { ...options, headers });
    if (res.ok) return res;

    const body: unknown = await res.json().catch(() => null); // may not be JSON
    const wakeUrl = body && typeof body === "object" && "wake_url" in body && body.wake_url;
    if (typeof wakeUrl === "string" && Date.now() < giveUpAt) {
      await unlessAborted(wakeApi(wakeUrl), options.signal);
      continue;
    }
    const detail =
      (body && typeof body === "object" && "detail" in body && (body as { detail?: unknown }).detail) ||
      res.statusText;
    const retryAfter = Number(res.headers.get("Retry-After")) || undefined; // may be a date
    throw new ApiError(typeof detail === "string" ? detail : `Request failed (${res.status})`, res.status, retryAfter);
  }
}

async function apiFetch(path: string, options: RequestInit = {}): Promise<unknown> {
  const res = await apiRequest(path, options);
  return res.json().catch(() => null); // non-JSON response
}

export async function listDocuments(offset = 0): Promise<{ documents: DocumentMeta[]; total: number }> {
  const data = (await apiFetch(offset > 0 ? `/documents?offset=${offset}` : "/documents")) as {
    documents?: DocumentMeta[];
    total?: number;
  };
  const documents = data.documents ?? [];
  return { documents, total: data.total ?? documents.length };
}

export async function uploadDocument(
  file: File,
): Promise<{ job_id: string; status: UploadStatus; message?: string; document_id: string }> {
  const form = new FormData();
  form.append("file", file);
  return (await apiFetch("/upload", { method: "POST", body: form })) as {
    job_id: string;
    status: UploadStatus;
    message?: string;
    document_id: string;
  };
}

export async function getUploadStatus(jobId: string): Promise<UploadJob> {
  return (await apiFetch(`/upload/status/${jobId}`)) as UploadJob;
}

export async function listSessions(documentId: string): Promise<SessionSummary[]> {
  const data = (await apiFetch(`/sessions?document_id=${encodeURIComponent(documentId)}`)) as {
    sessions?: SessionSummary[];
  };
  return data.sessions ?? [];
}

export async function getSessionMessages(documentId: string, sessionId: string): Promise<ChatTurn[]> {
  const data = (await apiFetch(
    `/sessions/${encodeURIComponent(sessionId)}?document_id=${encodeURIComponent(documentId)}`,
  )) as { messages?: ChatTurn[] };
  return data.messages ?? [];
}

// An error inside a stream arrives after HTTP 200, so report it as a bad gateway.
const STREAM_ERROR_STATUS = 502;

function interrupted(): ApiError {
  return new ApiError("The answer was interrupted.", STREAM_ERROR_STATUS);
}

/** The parts of an answer stream. Every failure is an ApiError. */
async function* readAnswer(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ text: string } | { result: AskResponse }> {
  try {
    for await (const { event, data } of readSse(body)) {
      if (event === "delta") {
        const { text } = JSON.parse(data);
        if (typeof text !== "string") throw interrupted();
        yield { text };
      } else if (event === "done") {
        const result: AskResponse = JSON.parse(data);
        if (typeof result?.answer !== "string") throw interrupted();
        yield { result };
      } else if (event === "error") {
        const { detail } = JSON.parse(data);
        if (typeof detail !== "string") throw interrupted();
        throw new ApiError(detail, STREAM_ERROR_STATUS);
      }
    }
  } catch (error) {
    throw error instanceof ApiError ? error : interrupted();
  }
  throw interrupted();
}

/**
 * Ask a question, passing the answer to `onDelta` as it is written. Aborting
 * `signal` rejects with AbortError. A request that never got an answer rejects
 * with fetch's own TypeError, a refused one and every failure of the stream
 * with an ApiError, and an error thrown by `onDelta` with that error.
 */
export async function streamAnswer({
  message,
  documentId,
  sessionId,
  signal,
  onDelta,
}: {
  message: string;
  documentId: string;
  sessionId?: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<AskResponse> {
  try {
    const res = await apiRequest("/ask/stream", {
      method: "POST",
      body: JSON.stringify({ message, document_id: documentId, session_id: sessionId || undefined }),
      signal,
    });
    if (!res.body) throw interrupted();

    for await (const part of readAnswer(res.body)) {
      // Events already received must not be delivered after a stop.
      signal.throwIfAborted();
      if ("result" in part) return part.result;
      onDelta(part.text);
    }
    throw interrupted();
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}
