"use client";

import { Suspense } from "react";
import { useRouter } from "next/navigation";
import { LoginLayout } from "@/components/auth/login-layout";
import { EmailPasswordForm } from "@/components/auth/email-password-form";
import { GuestRoute } from "@/components/auth/protected-route";
import { Loader2 } from "lucide-react";

function ParticipantLoginContent() {
  const router = useRouter();

  return (
    <GuestRoute portal="participant">
      <LoginLayout
        title="Welcome back"
        subtitle="Sign in to continue your AI challenge journey"
        portalName="Participant Portal"
        portalType="participant"
        imageSide="left"
      >
        <EmailPasswordForm
          portal="participant"
          onForgotPassword={() => {
            router.push("/participant/forgot-password");
          }}
        />
        <div className="mt-5 rounded-xl border bg-muted/35 p-3.5 text-sm">
          <p className="font-semibold">Signing in for the first time?</p>
          <p className="mt-1 leading-relaxed text-muted-foreground">
            Use your invitation email and Participant ID. Your learning platform password is separate. You’ll choose a new password after signing in.
          </p>
        </div>
      </LoginLayout>
    </GuestRoute>
  );
}

export default function ParticipantLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      }
    >
      <ParticipantLoginContent />
    </Suspense>
  );
}
