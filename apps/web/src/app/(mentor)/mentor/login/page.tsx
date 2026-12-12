"use client";

import { Suspense } from "react";
import { LoginLayout } from "@/components/auth/login-layout";
import { MagicLinkForm } from "@/components/auth/magic-link-form";
import { GuestRoute } from "@/components/auth/protected-route";
import { Loader2 } from "lucide-react";

function MentorLoginContent() {
  return (
    <GuestRoute portal="mentor">
      <LoginLayout
        title="Mentor Portal"
        subtitle="Sign in to guide and support your assigned teams"
        portalName="Mentor Portal"
        portalType="mentor"
      >
        <MagicLinkForm portal="mentor" />
        <div className="mt-5 border-t pt-4 text-sm text-muted-foreground">
          <p>Need help signing in? <a className="font-semibold hover:underline" href="mailto:support@atfchallenge.org">Contact support</a></p>
        </div>
      </LoginLayout>
    </GuestRoute>
  );
}

export default function MentorLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh flex items-center justify-center">
          <Loader2 className="h-8 w-8 motion-safe:animate-spin text-primary" />
        </div>
      }
    >
      <MentorLoginContent />
    </Suspense>
  );
}
