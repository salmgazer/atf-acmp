"use client";

import { use, useState } from "react";
import { Loader2, Video } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { PartnerLayout } from "@/components/layouts";
import { Button } from "@/components/ui/button";
import { PortalBackLink, PortalPageHeader } from "@/components/ui/portal-page";
import { hostBriefEvent } from "@/lib/api/hooks/use-brief-events";

export default function PartnerEventHostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [starting, setStarting] = useState(false);

  return (
    <ProtectedRoute portal="partner">
      <PartnerLayout>
        <section className="mx-auto max-w-xl space-y-5 rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
          <PortalBackLink href="/partners/briefs">Back to your briefs</PortalBackLink>
          <span className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary"><Video aria-hidden className="size-5" /></span>
          <PortalPageHeader title="Host your brief event" description="Start the meeting in Zoom with host controls." />
          <p className="text-sm leading-relaxed text-muted-foreground">Use the account of the brief’s current designated host to open this invitation.</p>
          <Button disabled={starting} onClick={async () => {
            setStarting(true);
            try { await hostBriefEvent(id); } finally { setStarting(false); }
          }}>
            {starting ? <Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" /> : <Video className="mr-2 h-4 w-4" />}
            {starting ? "Opening Zoom…" : "Start as host"}
          </Button>
        </section>
      </PartnerLayout>
    </ProtectedRoute>
  );
}
