"use client";

import { ProtectedRoute } from "@/components/auth/protected-route";
import { MentorLayout } from "@/components/layouts";
import { NotificationFeed } from "@/components/notifications/notification-feed";

export default function MentorNotificationsPage() {
  return (
    <ProtectedRoute portal="mentor"><MentorLayout>
      <NotificationFeed description="Updates about your mentoring sessions and teams." />
    </MentorLayout></ProtectedRoute>
  );
}
