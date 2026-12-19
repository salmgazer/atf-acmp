"use client";

import { useState, type MouseEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  useChannelMembers,
  type ChatChannel,
  type ChannelType,
  type SenderType,
} from "@/lib/api/hooks/use-chat";
import {
  PanelLeft,
  Users,
  UserCircle,
  Megaphone,
  MessageSquare,
  Hash,
  WifiOff,
} from "lucide-react";
import { cn } from "@/lib/utils";

const channelIcons: Record<ChannelType, typeof Hash> = {
  team: Users,
  mentor_team: UserCircle,
  staff: MessageSquare,
  announcement: Megaphone,
  direct: MessageSquare,
};

interface ChannelHeaderProps {
  channel: ChatChannel;
  isConnected: boolean;
  onMenuClick: (event: MouseEvent<HTMLButtonElement>) => void;
  menuClassName?: string;
  readOnly?: boolean;
  actions?: ReactNode;
}

export function ChannelHeader({
  channel,
  isConnected,
  onMenuClick,
  menuClassName = "md:hidden",
  readOnly,
  actions,
}: ChannelHeaderProps) {
  const [showMembers, setShowMembers] = useState(false);
  const { data: members, isLoading, isError, refetch } = useChannelMembers(channel.id);

  const Icon = channelIcons[channel.type] || Hash;

  return (
    <header className="flex min-h-16 shrink-0 items-center gap-1.5 border-b border-border/70 bg-card px-2.5 py-2 sm:gap-3 sm:px-5">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Browse channels"
        className={cn("size-10 shrink-0 rounded-xl", menuClassName)}
        onClick={onMenuClick}
      >
        <PanelLeft aria-hidden className="size-5" />
      </Button>
      <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-sidebar-accent text-sidebar-accent-foreground lg:grid">
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-bold tracking-tight" title={channel.name}>{channel.name}</h2>
        {channel.description && (
          <p className="mt-0.5 hidden truncate text-xs text-muted-foreground sm:block">
            {channel.description}
          </p>
        )}
      </div>
      {!readOnly && (
        <span
          title={isConnected ? "Live updates connected" : "Live updates paused"}
          className="mr-0.5 flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground"
        >
          {isConnected ? (
            <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
          ) : (
            <WifiOff aria-hidden className="size-3.5" />
          )}
          <span className="sr-only md:not-sr-only">{isConnected ? "Live" : "Live updates paused"}</span>
        </span>
      )}
      {actions}
      <Sheet open={showMembers} onOpenChange={setShowMembers}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Channel members" className="size-10 shrink-0 rounded-xl text-muted-foreground">
            <Users aria-hidden className="size-5" />
          </Button>
        </SheetTrigger>
        <SheetContent className="flex w-[min(22rem,90vw)] flex-col motion-reduce:animate-none">
          <SheetHeader className="shrink-0 pr-5 text-left">
            <SheetTitle>Channel members</SheetTitle>
            <SheetDescription>{channel.name}</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
            {members?.map((member) => <MemberItem key={member.id} member={member} />)}
            {isLoading && <p role="status" className="py-3 text-sm text-muted-foreground">Loading members…</p>}
            {isError && !members && (
              <div className="space-y-2 py-3 text-sm">
                <p>Members couldn’t load.</p>
                <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
              </div>
            )}
            {members?.length === 0 && <p className="py-3 text-sm text-muted-foreground">No members found.</p>}
          </div>
        </SheetContent>
      </Sheet>
    </header>
  );
}

interface MemberItemProps {
  member: {
    id: string;
    memberId: string;
    memberType: SenderType;
    memberName: string;
    memberAvatarUrl?: string;
    isAdmin: boolean;
  };
}

function MemberItem({ member }: MemberItemProps) {
  const initials = member.memberName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  const typeBadgeColors: Record<SenderType, string> = {
    participant: "",
    mentor: "bg-blue-500/20 text-blue-700 dark:text-blue-400",
    staff: "bg-purple-500/20 text-purple-700 dark:text-purple-400",
    organization: "bg-orange-500/20 text-orange-700 dark:text-orange-400",
    system: "bg-gray-500/20 text-gray-700 dark:text-gray-400",
  };

  return (
    <div className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted transition-colors">
      <Avatar className="h-9 w-9">
        <AvatarImage src={member.memberAvatarUrl} />
        <AvatarFallback className="text-xs">{initials}</AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm truncate">{member.memberName}</span>
          {member.isAdmin && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
              Admin
            </Badge>
          )}
        </div>
        {member.memberType !== "participant" && (
          <span
            className={cn(
              "text-[10px] font-medium px-1.5 py-0.5 rounded inline-block mt-0.5",
              typeBadgeColors[member.memberType]
            )}
          >
            {member.memberType}
          </span>
        )}
      </div>
    </div>
  );
}
