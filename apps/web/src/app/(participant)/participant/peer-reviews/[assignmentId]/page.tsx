"use client";

import { use } from "react";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { PeerReviewForm } from "@/components/peer-reviews";

interface PageProps {
  params: Promise<{ assignmentId: string }>;
}

export default function PeerReviewPage({ params }: PageProps) {
  const { assignmentId } = use(params);

  return (
    <ProtectedRoute portal="participant">
      <ParticipantLayout>
        <div className="mx-auto max-w-4xl pb-6"><PeerReviewForm assignmentId={assignmentId} /></div>
      </ParticipantLayout>
    </ProtectedRoute>
  );
}
