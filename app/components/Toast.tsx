import type { ReactNode } from "react";

export type ToastType = "error" | "success";
/** The latest message of each type, so that good news never hides an error. */
export type Toasts = Partial<Record<ToastType, { id: number; text: string }>>;

const COLORS: Record<ToastType, string> = {
  error: "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 border-red-200 dark:border-red-800/50",
  success:
    "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300 border-green-200 dark:border-green-800/50",
};

type BannerProps = {
  type: ToastType;
  /** Have screen readers read it at once, and again whenever its text changes. */
  announce?: boolean;
  children: ReactNode;
};

/** A line above the page, and above the drawer too. */
export function Banner({ type, announce, children }: BannerProps) {
  return (
    <div role={announce ? "alert" : undefined} className="relative z-50 bg-white dark:bg-gray-950">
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
