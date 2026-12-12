"use client";

import Link from "next/link";
import { Suspense } from "react";
import { LoginLayout } from "@/components/auth/login-layout";
import { MagicLinkForm } from "@/components/auth/magic-link-form";
import { GuestRoute } from "@/components/auth/protected-route";
import { Loader2 } from "lucide-react";

function PartnerLoginContent() {
  return (
    <GuestRoute portal="partner">
      <LoginLayout
        title="Partner Portal"
        subtitle="Sign in to manage briefs and follow your assigned teams."
        portalName="Partner Portal"
        portalType="partner"
      >
        <MagicLinkForm portal="partner" />
        <div className="mt-5 space-y-2 border-t pt-4 text-sm text-muted-foreground">
          <p>New partner? <Link href="/onboard-partner" className="font-semibold text-primary hover:underline">Submit a partner brief</Link></p>
          <p>Need help? <a href="mailto:support@atfchallenge.org" className="font-semibold hover:underline">Contact support</a></p>
        </div>
      </LoginLayout>
    </GuestRoute>
  );
}

export default function PartnerLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh flex items-center justify-center">
          <Loader2 className="h-8 w-8 motion-safe:animate-spin text-primary" />
        </div>
      }
    >
      <PartnerLoginContent />
    </Suspense>
  );
}
