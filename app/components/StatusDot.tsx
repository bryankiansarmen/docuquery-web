import type { UploadStatus } from "../lib/api";

const COLORS: Record<UploadStatus, string> = {
  completed: "bg-green-500",
  pending: "bg-amber-400",
  processing: "bg-blue-500",
  failed: "bg-red-500",
};

export function StatusDot({ status }: { status: UploadStatus }) {
  return (
    <span className={`relative flex size-2 shrink-0 ${status === "processing" ? "animate-pulse" : ""}`}>
      <span className={`inline-flex size-2 rounded-full ${COLORS[status] ?? "bg-gray-400"}`} />
    </span>
  );
}
