"use client";

import { use, useState } from "react";
import Link from "next/link";
import { Loader2, Video } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { PartnerLayout } from "@/components/layouts";
import { Button } from "@/components/ui/button";
import { hostBriefEvent } from "@/lib/api/hooks/use-brief-events";

export default function PartnerEventHostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [starting, setStarting] = useState(false);

  return (
    <ProtectedRoute portal="partner">
      <PartnerLayout>
        <section className="mx-auto max-w-xl space-y-5 rounded-lg border bg-card p-6">
          <h1 className="text-2xl font-semibold">Host your brief event</h1>
          <p className="text-muted-foreground">Sign in with the email address that received the host invitation. Start as host opens Zoom with host controls so you can run the meeting without ATF staff attending.</p>
          <p className="text-sm text-muted-foreground">Only the brief’s current designated host can use this invitation. If the host contact has changed, use the new contact’s account.</p>
          <Button disabled={starting} onClick={async () => {
            setStarting(true);
            try { await hostBriefEvent(id); } finally { setStarting(false); }
          }}>
            {starting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Video className="mr-2 h-4 w-4" />}
            Start as host
          </Button>
          <p><Link href="/partners/briefs" className="text-sm text-primary underline">Back to your briefs</Link></p>
        </section>
      </PartnerLayout>
    </ProtectedRoute>
  );
}
