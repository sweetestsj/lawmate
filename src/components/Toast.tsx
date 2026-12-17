interface ToastProps {
  message: string | null;
}

export function Toast({ message }: ToastProps) {
  if (!message) {
    return null;
  }

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4"
      aria-live="polite"
      aria-atomic="true"
    >
      <div
        role="status"
        className="max-w-md rounded-full border px-4 py-2.5 text-center text-sm font-medium shadow-lg"
        style={{
          backgroundColor: 'var(--lawmate-ink)',
          color: 'var(--lawmate-bg)',
          borderColor: 'var(--lawmate-border)',
        }}
      >
        {message}
      </div>
    </div>
  );
}
