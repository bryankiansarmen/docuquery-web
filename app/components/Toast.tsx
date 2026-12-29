import type { ReactNode } from "react";

export type ToastType = "error" | "success";
/** The latest message of each type, so that good news never hides an error. */
export type Toasts = Partial<Record<ToastType, { id: number; text: string }>>;

const COLORS: Record<ToastType | "info", string> = {
  info: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 border-amber-200 dark:border-amber-800/50",
  error: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 border-red-200 dark:border-red-800/50",
  success:
    "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 border-green-200 dark:border-green-800/50",
};

type BannerProps = {
  type: ToastType | "info";
  /** Have screen readers read it at once, and again whenever its text changes. */
  announce?: boolean;
  children: ReactNode;
};

/** A line across the window. The page decides where it goes. */
export function Banner({ type, announce, children }: BannerProps) {
  return (
    <div role={announce ? "alert" : undefined} className="bg-white dark:bg-gray-950">
      <p className={`px-4 py-2 text-sm border-b wrap-anywhere ${COLORS[type]}`}>{children}</p>
    </div>
  );
}

/** Success is news about an upload, which UploadNews announces. */
export function Toast({ toasts: { error, success } }: { toasts: Toasts }) {
  return (
    <>
      {/* The key makes the same words a new message, which is read again. */}
      {error && (
        <Banner key={`error-${error.id}`} type="error" announce>
          {error.text}
        </Banner>
      )}
      {success && <Banner type="success">{success.text}</Banner>}
    </>
  );
}
