"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Film, FolderOpen, LayoutTemplate, Link as LinkIcon, Search } from "lucide-react";
import { ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResources, useResourceTags, useTrackDownload, type Resource, type ResourceType } from "@/lib/api/hooks/use-resources";
import { useAuthStore } from "@/lib/stores/auth-store";
import { useDebounce } from "@/lib/hooks/use-debounce";
import { cn } from "@/lib/utils";

const types = {
  document: { icon: FileText, label: "Document", filter: "Documents", action: "Download" },
  video: { icon: Film, label: "Video", filter: "Videos", action: "Watch" },
  link: { icon: LinkIcon, label: "Link", filter: "Links", action: "Open link" },
  template: { icon: LayoutTemplate, label: "Template", filter: "Templates", action: "Download" },
} as const;

export function ResourceList() {
  const [search, setSearch] = useState("");
  const [type, setType] = useState<ResourceType | "all">("all");
  const [tag, setTag] = useState("all");
  const [page, setPage] = useState(1);
  const query = useDebounce(search.trim(), 250);
  const searching = query !== search.trim();
  const { data, isLoading, isError, refetch } = useResources({
    search: query || undefined,
    type: type === "all" ? undefined : type,
    tag: tag === "all" ? undefined : tag,
    page,
  });
  const { data: tags } = useResourceTags();
  const { mutate: trackDownload } = useTrackDownload();
  const readOnly = !!useAuthStore(state => state.user?.impersonation);
  const isFiltered = !!search || type !== "all" || tag !== "all";
  const resources = data?.resources ?? [];
  const featured = resources.filter(resource => resource.isFeatured);
  const remaining = resources.filter(resource => !resource.isFeatured);

  return (
    <div className="space-y-5 pb-6 sm:space-y-6">
      <ParticipantPageHeader title="Resource Library" description="Find guides, templates, and learning materials for your team." />
      <div className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
        <div className="grid grid-cols-2 items-start gap-2 sm:flex sm:flex-wrap">
          <div className="relative col-span-2 min-w-0 flex-1 sm:min-w-48">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label="Search resources" placeholder="Search resources" className="pl-9" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
          </div>
          <Select value={type} onValueChange={value => { setType(value as ResourceType | "all"); setPage(1); }}>
            <SelectTrigger aria-label="Resource type" className="w-full sm:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {Object.entries(types).map(([value, config]) => <SelectItem key={value} value={value}>{config.filter}</SelectItem>)}
            </SelectContent>
          </Select>
          {!!tags?.length && (
            <Select value={tag} onValueChange={value => { setTag(value); setPage(1); }}>
              <SelectTrigger aria-label="Resource topic" className="w-full sm:w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All topics</SelectItem>
                {tags.filter(Boolean).map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          {isFiltered && <Button variant="ghost" className="justify-self-start" onClick={() => { setSearch(""); setType("all"); setTag("all"); setPage(1); }}>Clear filters</Button>}
        </div>
        {data && !searching && !isError && <p role="status" className="text-sm text-muted-foreground">{data.total} {data.total === 1 ? "resource" : "resources"}</p>}
      </div>

      {searching || isLoading ? <ParticipantPageState loading title="Loading resources…" />
        : isError ? <ParticipantPageState icon={FolderOpen} title="Could not load resources" retry={() => void refetch()} />
        : resources.length === 0 ? <ParticipantPageState icon={FolderOpen} title={isFiltered ? "No resources match your filters" : "No resources yet"} description={isFiltered ? "Try a different search or clear the filters." : "Resources from ATF will appear here."} />
        : (
          <>
            {([{ label: "Featured resources", items: featured }, { label: featured.length ? "More resources" : "Resources", items: remaining }]).map(({ label, items }) => items.length > 0 && (
              <section key={label} aria-label={label} className="space-y-3">
                <h2 className="text-lg font-bold tracking-tight">{label}</h2>
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {items.map(resource => (
                    <li key={resource.id} className="min-w-0">
                      <ResourceCard resource={resource} track={!readOnly ? () => trackDownload(resource.id) : undefined} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}

      {data && data.total > data.limit && (
        <nav aria-label="Resource pages" className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Previous resource page" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft aria-hidden /></Button>
          <p className="px-1 text-sm text-muted-foreground">Page {page} of {Math.ceil(data.total / data.limit)}</p>
          <Button variant="outline" size="icon" aria-label="Next resource page" disabled={page * data.limit >= data.total} onClick={() => setPage(page + 1)}><ChevronRight aria-hidden /></Button>
        </nav>
      )}
    </div>
  );
}

function ResourceCard({ resource, track }: { resource: Resource; track?: () => void }) {
  const config = types[resource.type];
  const Icon = config.icon;
  const ActionIcon = config.action === "Download" ? Download : ExternalLink;
  const url = /^(?:https?:\/\/|\/(?![\/\\]))/i.test(resource.accessUrl ?? "") ? resource.accessUrl : null;
  const size = resource.fileSize;
  const sizeText = size ? size >= 1048576 ? `${(size / 1048576).toFixed(1)} MB` : `${Math.ceil(size / 1024)} KB` : null;

  return (
    <article className={cn("flex h-full flex-col gap-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5", resource.isFeatured && "border-primary/20")}>
      <div className="flex items-center gap-2.5">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground", resource.isFeatured && "bg-sidebar-accent text-sidebar-accent-foreground")}><Icon aria-hidden className="size-4" /></span>
        <p className="text-xs font-semibold text-muted-foreground">{[config.label, sizeText, resource.vertical?.name].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="flex-1 space-y-1.5">
        <h3 className="font-bold tracking-tight [overflow-wrap:anywhere]">{resource.title}</h3>
        {resource.description && <p className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{resource.description}</p>}
      </div>
      {!!resource.tags?.length && (
        <ul aria-label="Topics" className="flex flex-wrap gap-1.5">
          {resource.tags.map(tag => <li key={tag} className="max-w-full rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{tag}</li>)}
        </ul>
      )}
      {url ? (
        <Button asChild variant="outline" size="sm" className="w-fit">
          <a href={url} target="_blank" rel="noopener noreferrer" onClick={track} onAuxClick={event => { if (event.button === 1) track?.(); }}>
            <ActionIcon aria-hidden /> {config.action}
          </a>
        </Button>
      ) : <p className="text-sm text-muted-foreground">Resource link unavailable</p>}
    </article>
  );
}
