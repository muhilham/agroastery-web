/**
 * Server-safe header + skeleton for /roast-age (issue #271).
 *
 * The full tool lives behind <Suspense> because it reads useSearchParams, so
 * everything inside the boundary is client-only after hydration. Rendering the
 * H1 + helper here (outside the boundary) puts real content in the SSR shell:
 * crawlers and the first paint of a bag-QR scan on a weak connection no longer
 * see an empty <main>. Do not import client hooks into this file.
 */
export function RoastAgeHeader() {
  return (
    <header className="mb-8">
      <h1 className="text-2xl tablet:text-3xl font-semibold text-foreground">
        Roast Age
      </h1>
      <p className="mt-2 text-sm text-stone-300">
        Track how long your coffee has been resting since roast day.
      </p>
    </header>
  );
}

export function RoastAgeSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-3">
      <div className="h-[92px] rounded-xl border border-stone-500/30 bg-stone-950/40" />
      <div className="h-[92px] rounded-xl border border-stone-500/30 bg-stone-950/40" />
      <div className="h-[140px] rounded-2xl border border-stone-500/30 bg-stone-950/40" />
    </div>
  );
}
