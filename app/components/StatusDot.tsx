import type { UploadState } from "../hooks/useUploads";

const COLORS: Record<UploadState, string> = {
  waiting: "bg-gray-400",
  uploading: "bg-blue-500",
  completed: "bg-green-500",
  pending: "bg-amber-400",
  processing: "bg-blue-500",
  failed: "bg-red-500",
};

export function StatusDot({ status }: { status: UploadState }) {
  const isBusy = status === "uploading" || status === "processing";
  return (
    <span className={`relative flex size-2 shrink-0 ${isBusy ? "animate-pulse" : ""}`}>
      <span className={`inline-flex size-2 rounded-full ${COLORS[status] ?? "bg-gray-400"}`} />
    </span>
  );
}
