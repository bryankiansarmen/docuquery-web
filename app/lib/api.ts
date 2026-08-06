import { getApiConfig } from "./config";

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
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type AskResponse = {
  answer: string;
  session_id?: string;
  source_file?: string;
  cache_type?: string;
};

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function apiFetch(path: string, options: RequestInit = {}): Promise<unknown> {
  const config = getApiConfig();
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (config.apiKey) headers.set("X-API-Key", config.apiKey);
  if (config.tenantId) headers.set("X-Tenant-Id", config.tenantId);

  const res = await fetch(`${config.baseUrl.replace(/\/$/, "")}${path}`, { ...options, headers });

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON response
  }

  if (!res.ok) {
    const detail =
      (body && typeof body === "object" && "detail" in body && (body as { detail?: unknown }).detail) ||
      res.statusText;
    throw new ApiError(typeof detail === "string" ? detail : `Request failed (${res.status})`, res.status);
  }
  return body;
}

export async function listDocuments(): Promise<DocumentMeta[]> {
  const data = (await apiFetch("/documents")) as { documents?: DocumentMeta[] };
  return data.documents ?? [];
}

export async function uploadDocument(file: File): Promise<{ job_id: string; status: UploadStatus; message?: string }> {
  const form = new FormData();
  form.append("file", file);
  return (await apiFetch("/upload", { method: "POST", body: form })) as {
    job_id: string;
    status: UploadStatus;
    message?: string;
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

export async function askQuestion(
  message: string,
  documentId: string,
  sessionId?: string,
): Promise<AskResponse> {
  return (await apiFetch("/ask", {
    method: "POST",
    body: JSON.stringify({ message, document_id: documentId, session_id: sessionId || undefined }),
  })) as AskResponse;
}
