"use client";

import { useState } from "react";
import { Hash, Loader2, Megaphone, MessageSquare, Search, UserCircle, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMyChannels, type ChannelType } from "@/lib/api/hooks/use-chat";
import { cn } from "@/lib/utils";

const channelGroups = [
  { type: "team", label: "Team", icon: Users },
  { type: "mentor_team", label: "Mentors", icon: UserCircle },
  { type: "announcement", label: "Forum", icon: Megaphone },
  { type: "staff", label: "Staff", icon: MessageSquare },
  { type: "direct", label: "Direct messages", icon: Hash },
] satisfies Array<{ type: ChannelType; label: string; icon: typeof Hash }>;

interface ChatSidebarProps {
  selectedChannelId?: string;
  onSelectChannel: (channelId: string) => void;
  inDrawer?: boolean;
}

export function ChatSidebar({ selectedChannelId, onSelectChannel, inDrawer }: ChatSidebarProps) {
  const [search, setSearch] = useState("");
  const { data: channels, isLoading, isError, refetch } = useMyChannels();
  const query = search.trim().toLowerCase();
  const filteredChannels = channels?.filter(({ channel }) =>
    channel.name.toLowerCase().includes(query)
  ) ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col border-r bg-background">
      <div className={cn("shrink-0 border-b border-border/70 px-4 pb-4 pt-5", inDrawer && "pt-6")}>
        <p className={cn("mb-3 text-lg font-bold tracking-tight", inDrawer && "pr-9")}>Channels</p>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search channels"
            placeholder="Search channels"
            className="h-10 rounded-xl bg-card pl-9 text-base md:text-sm"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-3 py-4">
        {isLoading && (
          <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> Loading channels…
          </div>
        )}
        {isError && !channels && (
          <div className="px-2 py-4 text-sm text-muted-foreground">
            <p>Channels couldn’t load.</p>
            <Button className="mt-2" variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
          </div>
        )}
        {channels && filteredChannels.length === 0 && (
          <p className="px-2 py-4 text-sm text-muted-foreground">
            {query ? "No channels match your search." : "No channels yet."}
          </p>
        )}
        {channelGroups.map(({ type, label, icon: Icon }) => {
          const items = filteredChannels.filter(({ channel }) => channel.type === type);
          if (!items.length) return null;
          return (
            <div key={type} role="group" aria-label={label}>
              <p className="mb-1 px-2 text-xs font-bold text-muted-foreground">{label}</p>
              <div className="space-y-1">
                {items.map(({ channel, unreadCount, latestMessage }) => {
                  const selected = selectedChannelId === channel.id;
                  return (
                    <button
                      key={channel.id}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      onClick={() => onSelectChannel(channel.id)}
                      className={cn(
                        "flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-transparent px-2 py-2 text-left motion-safe:transition-colors",
                        "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sidebar-accent-foreground",
                        selected ? "border-primary/15 bg-sidebar-accent text-sidebar-accent-foreground" : "hover:bg-muted"
                      )}
                    >
                      <span className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-lg",
                        selected ? "bg-primary/10" : "bg-muted text-muted-foreground"
                      )}>
                        <Icon aria-hidden className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{channel.name}</span>
                        {latestMessage && (
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {latestMessage.senderName}: {latestMessage.content}
                          </span>
                        )}
                      </span>
                      {unreadCount > 0 && !selected && (
                        <span aria-label={`${unreadCount} unread messages`} className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold leading-4 text-primary-foreground">
                          {unreadCount > 99 ? "99+" : unreadCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
