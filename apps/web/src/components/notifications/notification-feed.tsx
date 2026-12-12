"use client";
import { useState } from "react";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import {
  useNotifications,
  useMarkAsRead,
  useMarkAllAsRead,
  type Notification,
} from "@/lib/api/hooks/use-notifications";
import {
  Bell,
  CheckCircle,
  Info,
  AlertTriangle,
  Users,
  UserPlus,
  Calendar,
  MessageSquare,
  FileText,
  Award,
  Megaphone,
  Clock,
  Check,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { formatDistanceToNow } from "date-fns";
import Link from "next/link";
import { toast } from "sonner";

// Map notification types to icons
const typeIcons: Record<string, React.ComponentType<{ className?: string }>> = {
  team_invitation: UserPlus,
  team_invitation_accepted: CheckCircle,
  team_invitation_declined: AlertTriangle,
  team_member_joined: Users,
  team_member_left: Users,
  mentor_assigned: Users,
  mentor_session_scheduled: Calendar,
  mentor_session_reminder: Clock,
  brief_status_changed: FileText,
  brief_selected: FileText,
  submission_received: FileText,
  submission_deadline: Clock,
  evaluation_complete: Award,
  chat_message: MessageSquare,
  chat_mention: MessageSquare,
  forum_reply: MessageSquare,
  forum_mention: MessageSquare,
  forum_thread_reply: MessageSquare,
  announcement: Megaphone,
  deadline_reminder: Clock,
  system_alert: AlertTriangle,
};

function NotificationItem({ notification, markRead }: { notification: Notification; markRead?: (id: string) => void }) {
  const Icon = typeIcons[notification.type] || Info;
  const onRead = () => { if (!notification.isRead) markRead?.(notification.id); };
  const classes = cn(
    "flex w-full items-start gap-3 px-4 py-4 text-left motion-safe:transition-colors sm:px-5",
    !notification.isRead && "bg-sidebar-accent/35",
    (notification.actionUrl || (!notification.isRead && markRead)) && "hover:bg-muted/45 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
  );
  const content = <>
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground", !notification.isRead && "bg-sidebar-accent text-sidebar-accent-foreground")}>
      <Icon aria-hidden className="size-4" />
    </span>
    <span className="min-w-0 flex-1 space-y-1">
      <span className="flex flex-wrap items-center gap-2 font-semibold [overflow-wrap:anywhere]">
        {notification.title}
        {!notification.isRead && <span className="text-xs text-sidebar-accent-foreground">Unread</span>}
      </span>
      <span className="block text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{notification.body}</span>
      <time dateTime={notification.createdAt} className="block text-xs text-muted-foreground">{formatDistanceToNow(new Date(notification.createdAt), { addSuffix: true })}</time>
    </span>
    {notification.actionUrl && <ChevronRight aria-hidden className="mt-1 size-4 shrink-0 text-muted-foreground" />}
  </>;

  if (notification.actionUrl) return <Link href={notification.actionUrl} className={classes} onClick={onRead}>{content}</Link>;
  if (!notification.isRead && markRead) return <button type="button" className={classes} onClick={onRead}>{content}<span className="sr-only">Mark as read</span></button>;
  return <div className={classes}>{content}</div>;
}

export function NotificationFeed({ description, readOnly = false }: { description: string; readOnly?: boolean }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, refetch } = useNotifications({ limit: 25, page, unreadOnly });
  const markAsRead = useMarkAsRead();
  const markAllAsRead = useMarkAllAsRead();
  const notifications = data?.data ?? [];

  return (
    <div className="space-y-5 pb-6">
      <PortalPageHeader
        title="Notifications"
        description={data?.unreadCount ? `${data.unreadCount} unread` : description}
        action={!readOnly && !!data?.unreadCount && (
          <Button variant="outline" disabled={markAllAsRead.isPending} onClick={() => markAllAsRead.mutate(undefined, {
            onSuccess: () => { setPage(1); toast.success("All notifications marked as read"); },
            onError: () => toast.error("Could not mark notifications as read."),
          })}>
            <Check aria-hidden /> Mark all read
          </Button>
        )}
      />
      <div role="group" aria-label="Notification filter" className="inline-flex gap-1 rounded-xl border bg-muted/45 p-1">
        {[false, true].map(onlyUnread => (
          <Button
            key={String(onlyUnread)}
            size="sm"
            variant={unreadOnly === onlyUnread ? "outline" : "ghost"}
            aria-pressed={unreadOnly === onlyUnread}
            onClick={() => { setUnreadOnly(onlyUnread); setPage(1); }}
          >
            {onlyUnread ? "Unread" : "All notifications"}
          </Button>
        ))}
      </div>
      {isLoading ? <PortalPageState loading title="Loading notifications…" />
        : isError ? <PortalPageState icon={Bell} title="Could not load notifications" retry={() => void refetch()} />
        : notifications.length === 0 ? <PortalPageState icon={Bell} title={unreadOnly && page === 1 ? "No unread notifications" : "No notifications on this page"} />
        : (
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
            {notifications.map(notification => (
              <li key={notification.id}>
                <NotificationItem notification={notification} markRead={readOnly ? undefined : id => markAsRead.mutate(id, {
                  onError: () => toast.error("Could not mark this notification as read."),
                })} />
              </li>
            ))}
          </ul>
        )}
      {((data?.totalPages ?? 0) > 1 || page > 1) && (
        <nav aria-label="Notification pages" className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <p className="px-1 text-sm text-muted-foreground">Page {page}</p>
          <Button variant="outline" disabled={!data || page >= data.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      )}
    </div>
  );
}
