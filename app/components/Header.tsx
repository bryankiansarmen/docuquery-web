import type { LibraryStatus } from "../hooks/useDocuments";
import { plural } from "../lib/plural";
import { DocIcon, MenuIcon, PlusIcon } from "./icons";
import { SIDEBAR_ID } from "./Sidebar";
import { StatusDot } from "./StatusDot";

type HeaderProps = {
  libraryStatus: LibraryStatus;
  /** The server cannot be reached or is failing. */
  offline: boolean;
  /** The server is starting, which takes a while. */
  waking: boolean;
  drawerOpen: boolean;
  /** How many failed uploads wait in the drawer. */
  failedUploads: number;
  /** The open drawer covers the page, so nothing here can be used. */
  inert: boolean;
  onOpenDrawer: () => void;
  onNewChat: () => void;
};

export function Header({
  libraryStatus,
  offline,
  waking,
  drawerOpen,
  failedUploads,
  inert,
  onOpenDrawer,
  onNewChat,
}: HeaderProps) {
  const mark = failedUploads > 0 ? `, ${plural(failedUploads, "failed upload")}` : "";
  return (
    <header
      inert={inert}
      className="flex items-center gap-3 px-4 h-14 shrink-0 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900"
    >
      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label={`Toggle documents and conversations${mark}`}
        aria-expanded={drawerOpen}
        aria-controls={SIDEBAR_ID}
        className="md:hidden relative inline-flex size-10 -ml-1.5 items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
      >
        <MenuIcon className="size-5" />
        {failedUploads > 0 && (
          <span className="absolute top-0 right-0 min-w-4 h-4 px-1 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-[10px] font-semibold">
            {failedUploads}
          </span>
        )}
      </button>
      <div className="flex items-center gap-2.5">
        <div className="size-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white shadow-sm">
          <DocIcon className="size-4.5" />
        </div>
        <div className="leading-tight">
          <div className="font-semibold">DocuQuery</div>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">Chat with your documents</div>
        </div>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {(waking || libraryStatus !== "loading") && (
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full ${
              waking
                ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                : offline
                  ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400"
                  : "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-400"
            }`}
          >
            <StatusDot status={waking ? "pending" : offline ? "failed" : "completed"} />
            {waking ? "Waking up" : offline ? "Offline" : "Connected"}
          </span>
        )}
        <button
          type="button"
          onClick={onNewChat}
          className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 max-md:min-h-10 rounded-lg border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
        >
          <PlusIcon className="size-3.5" />
          New chat
        </button>
      </div>
    </header>
  );
}
