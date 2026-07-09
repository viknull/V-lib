"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" data-theme="sepia">
      <body className="min-h-screen bg-base-200 text-base-content">
        <main className="flex min-h-screen items-center justify-center p-6">
          <section className="w-full max-w-lg rounded-3xl border border-base-300 bg-base-100 p-8 shadow-xl">
            <p className="mb-2 text-sm font-semibold uppercase tracking-[0.3em] text-error">
              Ошибка приложения
            </p>
            <h1 className="mb-3 text-3xl font-bold">Что-то пошло не так</h1>
            <p className="mb-6 text-base-content/70">
              Попробуйте обновить страницу. Если ошибка повторится, перезапустите сервер приложения.
            </p>
            {error.digest ? (
              <p className="mb-6 rounded-2xl bg-base-200 px-4 py-3 font-mono text-xs text-base-content/60">
                digest: {error.digest}
              </p>
            ) : null}
            <button className="btn btn-primary" onClick={reset}>
              Повторить
            </button>
          </section>
        </main>
      </body>
    </html>
  );
}
