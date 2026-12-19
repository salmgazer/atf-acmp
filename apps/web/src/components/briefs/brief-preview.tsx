"use client";

import { useRef } from "react";
import Link from "next/link";
import { ArrowRight, Building2, ExternalLink, FileText, Play, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { SafeHtml } from "@/components/ui/safe-html";
import type { Brief } from "@/lib/api/hooks/use-briefs";

export function BriefPreview({ brief, country }: { brief: Brief; country: string | undefined }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const images = brief.imageUrls ?? [];
  const poster = brief.videoThumbnailUrl || images[0];
  const spotsLeft = brief.maxTeams - brief.teamsCount;

  return (
    <DialogContent
      className="max-h-[calc(100dvh-1.5rem)] max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-2xl p-0 motion-reduce:animate-none [&>button:last-child]:top-2 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-10 [&>button:last-child]:place-items-center"
      onOpenAutoFocus={event => { event.preventDefault(); titleRef.current?.focus(); }}
    >
      <DialogHeader className="border-b px-4 py-4 pr-12 text-left sm:px-6 sm:pr-12">
        <DialogTitle ref={titleRef} tabIndex={-1} className="text-xl leading-snug [overflow-wrap:anywhere] focus:outline-none">{brief.title}</DialogTitle>
        <DialogDescription className="sr-only">Preview the brief and its supporting material.</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          {country && <Badge variant="outline">{country}</Badge>}
          {brief.vertical && <Badge variant="secondary" className="max-w-full whitespace-normal">{brief.vertical.name}</Badge>}
          {brief.tags?.map(tag => <Badge key={tag} variant="outline" className="max-w-full whitespace-normal">{tag}</Badge>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 p-3 text-sm">
          {brief.organization?.name && (
            <span className="inline-flex items-start gap-2 font-semibold [overflow-wrap:anywhere]">
              <Building2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              {brief.organization.name}
            </span>
          )}
          <span className="inline-flex flex-wrap items-center gap-2 text-sidebar-foreground">
            <Users aria-hidden="true" className="size-4" />
            <span className="tabular-nums">{brief.teamsCount}/{brief.maxTeams} teams</span>
            <Badge variant="outline">{spotsLeft > 0 ? `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left` : "Full"}</Badge>
          </span>
        </div>

        {brief.videoUrl ? (
          <video src={brief.videoUrl} controls playsInline preload="none" poster={poster} className="aspect-video w-full rounded-xl bg-black object-contain" />
        ) : images[0] || poster ? (
          <div className="relative overflow-hidden rounded-xl bg-muted">
            {/* Images use the URL supplied with the brief. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={images[0] || poster} alt="" className="max-h-64 w-full object-contain" />
            {brief.videoThumbnailUrl && !images[0] && <Play aria-hidden="true" className="absolute inset-0 m-auto size-7 text-white drop-shadow" />}
          </div>
        ) : null}

        {images.length > 1 && (
          <section>
            <h3 className="mb-2 font-semibold">Gallery</h3>
            <div className="grid grid-cols-3 gap-2">
              {images.map((url, index) => (
                <Dialog key={`${index}-${url}`}>
                  <DialogTrigger asChild>
                    <button type="button" aria-label={`Enlarge image ${index + 1}`} className="aspect-square overflow-hidden rounded-lg border bg-muted motion-safe:transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </button>
                  </DialogTrigger>
                  <DialogContent className="max-h-[calc(100dvh-1.5rem)] max-w-3xl overflow-y-auto motion-reduce:animate-none">
                    <DialogTitle>Image {index + 1}</DialogTitle>
                    <DialogDescription className="sr-only">Gallery image from {brief.title}.</DialogDescription>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={`Gallery image ${index + 1} for ${brief.title}`} className="max-h-[65dvh] w-full rounded-lg object-contain" />
                    <Button asChild variant="outline" className="justify-self-start">
                      <a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" /> Open image in new tab</a>
                    </Button>
                  </DialogContent>
                </Dialog>
              ))}
            </div>
          </section>
        )}

        {[
          ["Description", brief.description],
          ["Problem statement", brief.problemStatement],
          ["Expected outcomes", brief.expectedOutcomes],
        ].map(([label, content]) => content?.trim() && (
          <section key={label}>
            <h3 className="mb-1.5 font-semibold">{label}</h3>
            <SafeHtml className="text-sm leading-relaxed text-sidebar-foreground [overflow-wrap:anywhere] [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-3 [&_ul]:list-disc [&_ul]:pl-5" html={content} />
          </section>
        ))}
        {!!brief.resources?.length && (
          <section>
            <h3 className="mb-2 font-semibold">Resources</h3>
            <ul className="space-y-2">
              {brief.resources.map((resource, index) => (
                <li key={`${index}-${resource.url}`}>
                  <a href={resource.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg border p-3 text-sm font-medium motion-safe:transition-colors hover:bg-muted">
                    <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1 [overflow-wrap:anywhere]">{resource.name}</span>
                    <ExternalLink aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <div className="flex justify-end border-t bg-card px-4 py-3 sm:px-6">
        <Button asChild variant="outline">
          <Link href={`/participant/briefs/${brief.id}`}>View full brief <ArrowRight aria-hidden="true" /></Link>
        </Button>
      </div>
    </DialogContent>
  );
}
