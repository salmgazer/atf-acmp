"use client";

import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantLayout } from "@/components/layouts";
import { NotificationFeed } from "@/components/notifications/notification-feed";
import { useAuthStore } from "@/lib/stores/auth-store";

export default function NotificationsPage() {
  const readOnly = Boolean(useAuthStore((state) => state.user?.impersonation));
  return (
    <ProtectedRoute portal="participant"><ParticipantLayout>
      <NotificationFeed readOnly={readOnly} description="Updates about your team and the programme." />
    </ParticipantLayout></ProtectedRoute>
  );
}
