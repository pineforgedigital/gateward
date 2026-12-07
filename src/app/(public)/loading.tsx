export default function PublicLoading() {
  return (
    <div aria-busy="true" aria-label="Loading page">
      <section className="border-b border-border/80 bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="space-y-4 lg:col-span-6">
              <div className="h-4 w-36 animate-pulse rounded-full bg-elevated" />
              <div className="h-10 w-full animate-pulse rounded-xl bg-elevated" />
              <div className="h-10 w-4/5 animate-pulse rounded-xl bg-elevated" />
              <div className="h-5 w-full animate-pulse rounded-lg bg-elevated" />
              <div className="h-5 w-3/4 animate-pulse rounded-lg bg-elevated" />
              <div className="flex gap-3 pt-4">
                <div className="h-11 w-40 animate-pulse rounded-lg bg-elevated" />
                <div className="h-11 w-36 animate-pulse rounded-lg bg-elevated" />
              </div>
            </div>
            <div className="lg:col-span-6">
              <div className="h-72 w-full animate-pulse rounded-2xl border border-border bg-elevated" />
            </div>
          </div>
        </div>
      </section>

      <section className="bg-canvas">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <div className="h-48 animate-pulse rounded-2xl border border-border bg-surface p-6" />
            <div className="h-48 animate-pulse rounded-2xl border border-border bg-surface p-6" />
            <div className="h-48 animate-pulse rounded-2xl border border-border bg-surface p-6" />
          </div>
        </div>
      </section>
    </div>
  );
}
