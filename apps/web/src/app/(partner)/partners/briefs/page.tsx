"use client";

import { useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, FileText, MoreHorizontal, Pencil, Plus, Search, Trash2, Video } from "lucide-react";
import { format } from "date-fns";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { PartnerLayout } from "@/components/layouts";
import { PartnerBriefStatus, partnerBriefStatuses } from "@/components/partners/brief-status";
import { PartnerPagination } from "@/components/partners/pagination";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBriefs, useDeleteBrief, type Brief, type BriefStatus } from "@/lib/api/hooks/use-briefs";
import { useCurrentPartner } from "@/lib/api/hooks/use-organizations";
import { useDebounce } from "@/lib/hooks/use-debounce";

const sortOptions = {
  recent: { label: "Recently updated", sortBy: "updatedAt", sortOrder: "desc" },
  oldest: { label: "Least recently updated", sortBy: "updatedAt", sortOrder: "asc" },
  highPriority: { label: "Highest priority", sortBy: "priority", sortOrder: "desc" },
  lowPriority: { label: "Lowest priority", sortBy: "priority", sortOrder: "asc" },
} as const;

function BriefRow({ brief, canManage, onDelete }: { brief: Brief; canManage: boolean; onDelete: () => void }) {
  const isEditable = brief.status === "draft" || brief.status === "revision_requested";
  const href = `/partners/briefs/${brief.id}`;
  return (
    <li className="grid min-w-0 items-start gap-x-4 gap-y-3 px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto] sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground sm:grid"><FileText aria-hidden className="size-5" /></span>
        <div className="min-w-0">
          <Link href={href} className="break-words font-bold tracking-tight hover:text-primary hover:underline">{brief.title}</Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-relaxed text-muted-foreground">
            {brief.vertical && <span>{brief.vertical.name}</span>}
            <span>{brief.teamsCount}/{brief.maxTeams} teams</span>
            {brief.fitScore != null && <span>Fit {brief.fitScore}/100</span>}
            {brief.videoUrl && <span className="inline-flex items-center gap-1"><Video aria-hidden className="size-3.5" /> Video pitch</span>}
            <span>Updated {format(new Date(brief.updatedAt), "MMM d, yyyy")}</span>
          </div>
          {brief.description && <p className="mt-2 line-clamp-2 break-words text-sm text-muted-foreground">{brief.description.replace(/<[^>]*>/g, "")}</p>}
          {brief.status === "revision_requested" && brief.reviewFeedback && (
            <p className="mt-2 line-clamp-2 break-words text-sm text-amber-800 dark:text-amber-300">{brief.reviewFeedback}</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 md:justify-end">
        <PartnerBriefStatus status={brief.status} />
        {canManage && isEditable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button aria-label={`Actions for ${brief.title}`} variant="ghost" size="icon"><MoreHorizontal aria-hidden className="size-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild><Link href={`${href}/edit`}><Pencil aria-hidden className="size-4" /> Edit</Link></DropdownMenuItem>
              {brief.status === "draft" && <DropdownMenuItem className="text-destructive" onSelect={onDelete}><Trash2 aria-hidden className="size-4" /> Delete</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </li>
  );
}

function BriefsContent({ requestedStatus }: { requestedStatus: string }) {
  const organization = useCurrentPartner();
  const partner = organization.data;
  const [status, setStatus] = useState<BriefStatus | "all" | "pending">(() =>
    requestedStatus === "pending" ? "pending" : requestedStatus && Object.hasOwn(partnerBriefStatuses, requestedStatus) ? requestedStatus as BriefStatus : "all"
  );
  const [search, setSearch] = useState("");
  const searchQuery = useDebounce(search.trim(), 250);
  const [sort, setSort] = useState<keyof typeof sortOptions>("recent");
  const [page, setPage] = useState(1);
  const [briefToDelete, setBriefToDelete] = useState<Brief | null>(null);
  const deletion = useDeleteBrief();
  const result = useBriefs({
    organizationId: partner?.id ?? "",
    status: status === "all" || status === "pending" ? undefined : status,
    pendingReview: status === "pending" || undefined,
    search: searchQuery || undefined,
    page,
    limit: 20,
    sortBy: sortOptions[sort].sortBy,
    sortOrder: sortOptions[sort].sortOrder,
  });
  const canManage = Boolean(partner?.canManage && partner.cohort);
  const filtersActive = status !== "all" || search.trim() !== "";

  async function deleteBrief() {
    if (!briefToDelete) return;
    try {
      await deletion.mutateAsync(briefToDelete.id);
      if (result.data?.data.length === 1 && page > 1) setPage(page - 1);
      setBriefToDelete(null);
    } catch {
      // The mutation reports the error. Keep the dialog open for a retry.
    }
  }

  return (
    <div className="space-y-5">
      <PortalPageHeader title="Briefs" description={partner?.cohort ? `Manage your briefs for ${partner.cohort.name}.` : "Manage your innovation challenge briefs."} action={canManage && (
        <Button asChild><Link href="/partners/briefs/new"><Plus aria-hidden className="size-4" /> New Brief</Link></Button>
      )} />

      {organization.isPending ? <PortalPageState loading title="Loading your partner account…" /> :
        organization.isError || !partner ? <PortalPageState title="Couldn’t load your partner account" retry={() => void organization.refetch()} /> :
        !partner.cohort ? <PortalPageState icon={Building2} title="No cohort assigned" description="Contact the programme team to get your organization linked to a challenge cohort." /> : (
          <section aria-label="Partner briefs" className="min-w-0 rounded-2xl border bg-card shadow-sm">
            <div className="flex flex-wrap items-center gap-2.5 border-b p-3 sm:p-4">
              <div className="relative min-w-0 basis-full sm:max-w-sm sm:flex-1 sm:basis-56">
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input aria-label="Search briefs" placeholder="Search briefs…" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} className="h-10 pl-9" />
              </div>
              <Select value={status} onValueChange={(value: BriefStatus | "all" | "pending") => { setStatus(value); setPage(1); }}>
                <SelectTrigger aria-label="Brief status" className="h-10 w-full min-w-0 sm:w-auto"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="pending">Pending review</SelectItem>
                  {Object.entries(partnerBriefStatuses).map(([value, item]) => <SelectItem key={value} value={value}>{item.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={sort} onValueChange={(value: keyof typeof sortOptions) => { setSort(value); setPage(1); }}>
                <SelectTrigger aria-label="Sort briefs" className="h-10 w-full min-w-0 sm:w-auto"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(sortOptions).map(([value, item]) => <SelectItem key={value} value={value}>{item.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {result.isPending ? <p role="status" className="p-5 text-sm text-muted-foreground">Loading briefs…</p> :
              result.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-5 text-sm">Couldn’t load briefs. <Button size="sm" variant="outline" onClick={() => void result.refetch()}>Try again</Button></div> :
              <>
                {result.data.data.length > 0 ? (
                  <>
                    <p className="border-b px-4 py-2.5 text-xs font-semibold text-muted-foreground sm:px-5">{result.data.total} {result.data.total === 1 ? "brief" : "briefs"}</p>
                    <ul className="divide-y">{result.data.data.map((brief) => <BriefRow key={brief.id} brief={brief} canManage={canManage} onDelete={() => setBriefToDelete(brief)} />)}</ul>
                  </>
                ) : (
                  <div className="space-y-2 p-5 sm:p-7">
                    <h2 className="font-bold">No briefs found</h2>
                    <p className="text-sm text-muted-foreground">{filtersActive ? "Try a different search or status." : "Your organization’s briefs will appear here."}</p>
                    {filtersActive && <Button size="sm" variant="outline" onClick={() => { setStatus("all"); setSearch(""); setPage(1); }}>Clear filters</Button>}
                  </div>
                )}
                <PartnerPagination page={page} totalPages={result.data.totalPages} onChange={setPage} />
              </>}
          </section>
        )}

      <Dialog open={Boolean(briefToDelete)} onOpenChange={(open) => { if (!open && !deletion.isPending) setBriefToDelete(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Brief</DialogTitle>
            <DialogDescription className="break-words">Delete “{briefToDelete?.title}”? This action cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deletion.isPending} onClick={() => setBriefToDelete(null)}>Cancel</Button>
            <Button variant="destructive" disabled={deletion.isPending} onClick={() => void deleteBrief()}>{deletion.isPending ? "Deleting…" : "Delete"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BriefsWithFilters() {
  const status = useSearchParams().get("status") || "all";
  return <BriefsContent key={status} requestedStatus={status} />;
}

export default function PartnerBriefsPage() {
  return (
    <ProtectedRoute portal="partner"><PartnerLayout>
      <Suspense fallback={<PortalPageState loading title="Loading briefs…" />}><BriefsWithFilters /></Suspense>
    </PartnerLayout></ProtectedRoute>
  );
}
