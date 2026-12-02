export default function Loading() {
  return (
    <main aria-busy="true" aria-label="Loading page" className="mx-auto grid min-h-[60vh] w-full max-w-7xl items-center gap-8 px-4 py-10 md:grid-cols-2">
      <span className="sr-only" role="status">Loading page</span>
      <section className="animate-pulse space-y-5" aria-hidden="true">
        <div className="h-4 w-28 rounded bg-muted" />
        <div className="h-12 w-4/5 rounded bg-muted" />
        <div className="h-4 w-full rounded bg-muted" />
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="mt-8 h-11 w-36 rounded bg-muted" />
      </section>
      <div className="hidden h-80 animate-pulse rounded-2xl bg-muted md:block" aria-hidden="true" />
    </main>
  )
}
