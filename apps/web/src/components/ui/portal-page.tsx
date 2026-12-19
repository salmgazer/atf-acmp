import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PortalPageHeader({ title, description, action }: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-bold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{title}</h1>
        {description && <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {action}
    </header>
  );
}

export function PortalPageState({ icon: Icon, title, description, retry, action, loading }: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  retry?: () => void;
  action?: ReactNode;
  loading?: boolean;
}) {
  if (loading) {
    return (
      <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" /> {title}
      </p>
    );
  }

  return (
    <div role={retry ? "alert" : undefined} className="space-y-2.5 rounded-2xl border bg-card p-5 text-sm shadow-sm sm:p-7">
      {Icon && <span className="mb-3 grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground"><Icon aria-hidden className="size-5" /></span>}
      <h2 className="text-lg font-bold tracking-tight">{title}</h2>
      {description && <p className="max-w-xl leading-relaxed text-muted-foreground">{description}</p>}
      {retry && <Button variant="outline" onClick={retry}>Try again</Button>}
      {action}
    </div>
  );
}

export function PortalBackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-9 items-center gap-2 rounded-md text-sm font-semibold text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
      <ArrowLeft aria-hidden className="size-4" /> {children}
    </Link>
  );
}

export function PortalRecordState({ record, loading, error, retry }: {
  record: string;
  loading: boolean;
  error?: Error | null;
  retry: () => void;
}) {
  if (loading) return <PortalPageState title={`Loading ${record}…`} loading />;

  const unavailable = !error || ("statusCode" in error && error.statusCode === 404);
  return unavailable
    ? <PortalPageState title={`Could not find this ${record}`} />
    : <PortalPageState title={`Could not load this ${record}`} retry={retry} />;
}
