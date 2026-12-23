import { useEffect, useRef, useState } from "react";
import type { UploadTask } from "../hooks/useUploads";
import type { UploadStatus } from "../lib/api";
import { CloseIcon, DocIcon } from "./icons";
import { StatusDot } from "./StatusDot";

const STATUS_LABELS: Record<UploadStatus, string> = {
  pending: "Queued",
  processing: "Processing",
  completed: "Ready",
  failed: "Failed",
};

export function UploadRow({ task, onDismiss }: { task: UploadTask; onDismiss: () => void }) {
  const inProgress = task.status === "pending" || task.status === "processing";
  return (
    <li className="flex items-start gap-2.5 px-2.5 py-2 rounded-lg bg-gray-50 dark:bg-gray-800/60">
      <DocIcon className="size-4 shrink-0 mt-0.5 text-gray-400" />
      <div className="min-w-0 flex-1">
        <p className="text-sm truncate" title={task.fileName}>
          {task.fileName}
        </p>
        <div className="flex items-start gap-1.5 mt-1 text-[11px] text-gray-500 dark:text-gray-400">
          <span className="h-[1lh] flex items-center">
            <StatusDot status={task.status} />
          </span>
          <p className="min-w-0 wrap-anywhere">
            <span>
              {STATUS_LABELS[task.status]}
              {inProgress && "…"}
            </span>
            {task.message && (
              <>
                {" · "}
                <span>{task.message}</span>
              </>
            )}
          </p>
        </div>
        {inProgress && (
          <div className="mt-1.5 h-1 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
            <div className="h-full w-1/3 rounded-full bg-blue-500 animate-[indeterminate_1.2s_ease-in-out_infinite]" />
          </div>
        )}
      </div>
      {task.status === "failed" && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss ${task.fileName}`}
          className="inline-flex size-7 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-md text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
        >
          <CloseIcon className="size-4" />
        </button>
      )}
    </li>
  );
}

/** Tells screen readers how uploads are doing. Belongs outside the drawer, which is silent while closed. */
export function UploadAnnouncer({ uploads }: { uploads: UploadTask[] }) {
  const [announcement, setAnnouncement] = useState({ id: 0, text: "" });
  const previousRef = useRef<UploadTask[]>([]);

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = uploads;
    const changed = uploads
      .filter((task) => previous.find((p) => p.id === task.id)?.status !== task.status)
      .map((task) => `${task.fileName}: ${STATUS_LABELS[task.status]}${task.message ? `. ${task.message}` : ""}`);
    // A processed upload leaves the list, and so does a failed one that was dismissed.
    const finished = previous
      .filter((task) => task.status !== "failed" && !uploads.some((u) => u.id === task.id))
      .map((task) => `${task.fileName}: ${STATUS_LABELS.completed}`);
    const news = [...finished, ...changed];
    if (news.length > 0) setAnnouncement(({ id }) => ({ id: id + 1, text: news.join("\n") }));
  }, [uploads]);

  return (
    <div role="status" className="sr-only">
      {/* A new element, so that the same words are read again. */}
      <span key={announcement.id}>{announcement.text}</span>
    </div>
  );
}
