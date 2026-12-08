import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Compass, Home, Mail } from "lucide-react";

export default function NotFound() {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-background px-5 py-10 text-foreground sm:px-8">
      <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-96 w-96 rounded-full bg-primary/5 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -right-24 h-96 w-96 rounded-full bg-primary/5 blur-3xl" />

      <Link href="/" aria-label="ATF AI Challenge home" className="relative mb-8 inline-flex items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4">
        <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={36} height={44} className="h-11 w-auto" priority />
        <span className="text-xl font-semibold tracking-tight">AI Challenge</span>
      </Link>

      <section aria-labelledby="not-found-title" className="relative w-full max-w-2xl rounded-3xl border border-border bg-card p-7 text-center shadow-sm sm:p-12">
        <div aria-hidden="true" className="relative mx-auto mb-5 flex h-36 max-w-sm items-center justify-center sm:h-44">
          <span className="select-none text-[120px] font-bold leading-none tracking-tight text-primary/10 sm:text-[160px]">404</span>
          <div className="absolute flex h-20 w-20 items-center justify-center rounded-full border-4 border-card bg-primary text-primary-foreground shadow-lg shadow-primary/15 sm:h-24 sm:w-24">
            <Compass className="h-10 w-10 sm:h-12 sm:w-12" strokeWidth={1.5} />
          </div>
        </div>

        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-primary">Error 404</p>
        <h1 id="not-found-title" className="text-3xl font-bold tracking-tight sm:text-4xl">Page not found</h1>
        <p className="mx-auto mt-4 max-w-md text-sm leading-7 text-muted-foreground sm:text-base">
          This page may have moved, or the link may be incorrect. Let&apos;s get you back on track.
        </p>

        <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
          <Link href="/" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
            <Home aria-hidden="true" className="h-4 w-4" />
            Back to home
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <a href="mailto:support@atfchallenge.org" className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-input px-6 text-sm font-semibold transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
            <Mail aria-hidden="true" className="h-4 w-4" />
            Contact support
          </a>
        </div>
      </section>

      <p className="relative mt-8 text-center text-xs text-muted-foreground">African Technology Forum · ATF AI Challenge</p>
    </main>
  );
}
