import type { SessionSummary } from "../lib/api";
import { formatDate } from "../lib/formatDate";
import { plural } from "../lib/plural";
import { ChatIcon } from "./icons";

type SessionListProps = {
  sessions: SessionSummary[];
  activeId: string;
  hasDocument: boolean;
  onOpen: (id: string) => void;
};

/** The conversations of the open document. Without one there is nothing to show. */
export function SessionList({ sessions, activeId, hasDocument, onOpen }: SessionListProps) {
  if (!hasDocument) return null;
  return (
    <section className="flex flex-col min-h-0 border-t border-gray-200 dark:border-gray-800">
      <h2 className="px-4 pt-4 pb-2 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        Conversations
      </h2>
      <div className="px-2 pt-1 pb-4 overflow-y-auto overscroll-contain min-h-0">
        {sessions.length === 0 ? (
          <p className="px-2.5 py-2 text-xs text-gray-500 dark:text-gray-400">
            No conversations yet. Ask a question to start one.
          </p>
        ) : (
          <ul aria-label="Conversations" className="space-y-1">
            {sessions.map((session) => {
              const active = session.session_id === activeId;
              return (
                <li key={session.session_id}>
                  <button
                    type="button"
                    onClick={() => onOpen(session.session_id)}
                    aria-current={active ? "true" : undefined}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 max-md:min-h-10 rounded-lg text-left transition-colors ${
                      active
                        ? "bg-blue-50 dark:bg-blue-950/50 ring-1 ring-inset ring-blue-200 dark:ring-blue-900"
                        : "hover:bg-gray-100 dark:hover:bg-gray-800/60"
                    }`}
                  >
                    <ChatIcon
                      className={`size-4 shrink-0 ${active ? "text-blue-600 dark:text-blue-400" : "text-gray-400"}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm truncate ${active ? "text-blue-900 dark:text-blue-200" : ""}`}>
                        {session.title || "Untitled conversation"}
                      </span>
                      <span className="block text-[11px] text-gray-600 dark:text-gray-400 mt-0.5">
                        {plural(session.message_count, "message")}
                        {session.updated_at ? ` · ${formatDate(session.updated_at)}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
