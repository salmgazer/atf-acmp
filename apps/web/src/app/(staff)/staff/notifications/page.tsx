"use client";

import { ProtectedRoute } from "@/components/auth/protected-route";
import { StaffLayout } from "@/components/layouts";
import { NotificationFeed } from "@/components/notifications/notification-feed";

export default function StaffNotificationsPage() {
  return (
    <ProtectedRoute portal="staff">
      <StaffLayout><NotificationFeed description="Updates about your work on the platform." /></StaffLayout>
    </ProtectedRoute>
  );
}
