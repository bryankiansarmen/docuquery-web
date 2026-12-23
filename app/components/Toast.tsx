export type ToastMessage = { type: "error" | "success"; text: string };

/** The status region stays mounted, since some screen readers miss one that arrives with its text. */
export function Toast({ toast }: { toast: ToastMessage | null }) {
  return (
    <>
      {toast?.type === "error" && (
        <div
          role="alert"
          className="px-4 py-2 text-sm border-b bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 border-red-200 dark:border-red-800/50"
        >
          {toast.text}
        </div>
      )}
      <div role="status">
        {toast?.type === "success" && (
          <div className="px-4 py-2 text-sm border-b bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 border-green-200 dark:border-green-800/50">
            {toast.text}
          </div>
        )}
      </div>
    </>
  );
}
