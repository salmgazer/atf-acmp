"use client";

import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantPageState } from "@/components/participants/participant-page";
import { useMyJournals } from "@/lib/api/hooks/use-journals";
import { JournalForm } from "@/components/journals";

function NewJournalContent() {
  const { data, isLoading } = useMyJournals();
  const weekNumber = (data ?? []).reduce((week, entry) => Math.max(week, entry.weekNumber + 1), 1);
  return (
    <ParticipantLayout>
      {isLoading ? <ParticipantPageState loading title="Loading journal entries…" /> : <JournalForm weekNumber={weekNumber} />}
    </ParticipantLayout>
  );
}

export default function NewJournalPage() {
  return (
    <ProtectedRoute portal="participant">
      <NewJournalContent />
    </ProtectedRoute>
  );
}
