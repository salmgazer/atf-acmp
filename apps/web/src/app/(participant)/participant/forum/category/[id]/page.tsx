"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ThreadList, NewThreadDialog } from "@/components/forum";
import { ParticipantPageState } from "@/components/participants/participant-page";

function CategoryContent() {
  const params = useParams();
  const categoryId = params.id as string;
  const [showNewThread, setShowNewThread] = useState(false);

  if (!categoryId) {
    return <ParticipantPageState title="Loading forum category…" loading />;
  }

  return (
    <div className="pb-6">
      <ThreadList
        categoryId={categoryId}
        basePath="/participant/forum"
        onNewThread={() => setShowNewThread(true)}
      />

      <NewThreadDialog
        open={showNewThread}
        onOpenChange={setShowNewThread}
        categoryId={categoryId}
        basePath="/participant/forum"
      />
    </div>
  );
}

export default function ParticipantForumCategoryPage() {
  return (
    <ProtectedRoute portal="participant">
      <ParticipantLayout>
        <CategoryContent />
      </ParticipantLayout>
    </ProtectedRoute>
  );
}
