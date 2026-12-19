"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, FileIcon, Loader2, MessageSquare, MoreHorizontal, Pencil, Reply, Smile, Trash2 } from "lucide-react";
import { format, isToday, isYesterday, parseISO } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  useAddReaction,
  useChannelMessages,
  useDeleteMessage,
  type ChatMessage,
  type SenderType,
} from "@/lib/api/hooks/use-chat";
import { useChatReadReceipt } from "@/lib/hooks/use-chat-read-receipt";
import { useAuthStore } from "@/lib/stores/auth-store";
import { cn } from "@/lib/utils";

const QUICK_REACTIONS = [
  ["👍", "Thumbs up"], ["❤️", "Heart"], ["😂", "Laugh"], ["🎉", "Celebrate"], ["🤔", "Thinking"], ["👀", "Eyes"],
] as const;

const senderColors: Record<SenderType, string> = {
  participant: "bg-sidebar-accent text-sidebar-accent-foreground",
  mentor: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  staff: "bg-purple-500/15 text-purple-700 dark:text-purple-300",
  organization: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  system: "bg-muted text-muted-foreground",
};

interface MessageListProps {
  channelId: string;
  currentUserId: string;
  currentUserType: SenderType;
  onReply?: (message: ChatMessage) => void;
  onEdit?: (message: ChatMessage) => void;
  typingUsers?: Array<{ userId: string; userName: string }>;
  pauseReadReceipts?: boolean;
}

export function MessageList({
  channelId,
  currentUserId,
  currentUserType,
  onReply,
  onEdit,
  typingUsers = [],
  pauseReadReceipts,
}: MessageListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const followingLatest = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const readOnly = Boolean(useAuthStore((state) => state.user?.impersonation));
  const { data, isLoading, isError, refetch } = useChannelMessages(channelId, { limit: 50 });
  const addReaction = useAddReaction();
  const deleteMessage = useDeleteMessage();

  const messages = data?.messages ?? [];
  const latestMessageId = messages.at(-1)?.id;
  useChatReadReceipt(channelId, latestMessageId, !!data && !pauseReadReceipts, messagesEndRef);

  useLayoutEffect(() => {
    const scrollArea = scrollRef.current;
    const content = contentRef.current;
    if (!scrollArea || !content) return;

    const follow = () => {
      if (followingLatest.current) scrollArea.scrollTop = scrollArea.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(scrollArea);
    observer.observe(content);
    return () => observer.disconnect();
  }, [latestMessageId, messages.length]);

  const groupedMessages = messages.reduce<Record<string, ChatMessage[]>>((groups, message) => {
    const date = format(new Date(message.createdAt), "yyyy-MM-dd");
    (groups[date] ??= []).push(message);
    return groups;
  }, {});

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        aria-label="Messages"
        role="region"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onScroll={({ currentTarget }) => {
          const nearLatest = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 72;
          followingLatest.current = nearLatest;
          setShowLatest(!nearLatest);
        }}
      >
        <div ref={contentRef} className="mx-auto flex min-h-full max-w-4xl flex-col px-3 py-4 sm:px-5 sm:py-6">
          {isLoading && (
            <div role="status" className="m-auto flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 aria-hidden className="size-5 motion-safe:animate-spin" /> Loading messages…
            </div>
          )}
          {isError && !data && (
            <div className="m-auto space-y-3 text-center">
              <p className="text-sm font-semibold">Messages couldn’t load</p>
              <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button>
            </div>
          )}
          {data && !messages.length && (
            <div className="m-auto grid justify-items-center gap-2 text-center">
              <span className="rounded-2xl bg-sidebar-accent p-3 text-sidebar-accent-foreground"><MessageSquare aria-hidden className="size-6" /></span>
              <p className="font-semibold">No messages yet</p>
              {!readOnly && <p className="text-sm text-muted-foreground">Send the first message to start the conversation.</p>}
            </div>
          )}

          {Object.entries(groupedMessages).map(([day, items]) => {
            const date = parseISO(day);
            const label = isToday(date) ? "Today" : isYesterday(date) ? "Yesterday" : format(date, "MMMM d, yyyy");
            return (
              <div key={day}>
                <div className="mb-3 flex items-center gap-3 pt-2 sm:mb-4">
                  <span className="h-px flex-1 bg-border/70" />
                  <time dateTime={day} className="rounded-full border border-border/70 bg-background px-3 py-1 text-xs font-semibold text-muted-foreground">{label}</time>
                  <span className="h-px flex-1 bg-border/70" />
                </div>
                <div className="mb-3 space-y-0.5">
                  {items.map((message, index) => {
                    const previous = items[index - 1];
                    const consecutive = !!previous && previous.senderId === message.senderId
                      && previous.senderType === message.senderType
                      && !previous.isDeleted
                      && Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 300_000;
                    return (
                      <MessageItem
                        key={message.id}
                        message={message}
                        consecutive={consecutive}
                        own={message.senderId === currentUserId && message.senderType === currentUserType}
                        readOnly={readOnly}
                        onReply={onReply && (() => onReply(message))}
                        onEdit={onEdit && (() => onEdit(message))}
                        onDelete={() => {
                          if (confirm("Are you sure you want to delete this message?")) {
                            deleteMessage.mutate({ channelId, messageId: message.id });
                          }
                        }}
                        onReaction={(emoji) => addReaction.mutate({ channelId, messageId: message.id, emoji })}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
          {typingUsers.length > 0 && (
            <p className="flex items-center gap-2 px-2 pt-2 text-xs text-muted-foreground">
              <span aria-hidden className="size-1.5 rounded-full bg-primary/70 motion-safe:animate-pulse" />
              {typingUsers.length === 1
                ? `${typingUsers[0].userName} is typing…`
                : typingUsers.length === 2
                  ? `${typingUsers[0].userName} and ${typingUsers[1].userName} are typing…`
                  : `${typingUsers.length} people are typing…`}
            </p>
          )}
          <div ref={messagesEndRef} className="h-px shrink-0" />
        </div>
      </div>

      {showLatest && (
        <Button
          variant="outline"
          size="sm"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-card shadow-sm"
          onClick={() => {
            followingLatest.current = true;
            const scrollArea = scrollRef.current;
            if (scrollArea) scrollArea.scrollTop = scrollArea.scrollHeight;
            setShowLatest(false);
          }}
        >
          <ArrowDown aria-hidden className="size-4" /> Jump to latest
        </Button>
      )}
    </div>
  );
}

interface MessageItemProps {
  message: ChatMessage;
  consecutive: boolean;
  own: boolean;
  readOnly: boolean;
  onReply?: () => void;
  onEdit?: () => void;
  onDelete: () => void;
  onReaction: (emoji: string) => void;
}

function MessageItem({ message, consecutive, own, readOnly, onReply, onEdit, onDelete, onReaction }: MessageItemProps) {
  if (message.isDeleted) {
    return <p className="py-2 pl-12 text-sm italic text-muted-foreground">This message was deleted</p>;
  }

  const initials = message.senderName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

  return (
    <div className={cn("group flex items-start gap-2 rounded-xl px-1.5 py-1.5 hover:bg-muted/35 sm:gap-3 sm:px-2", !consecutive && "mt-2")}>
      {consecutive ? <span className="w-8 shrink-0 sm:w-9" /> : (
        <Avatar className="size-8 shrink-0 sm:size-9">
          <AvatarImage src={message.senderAvatarUrl} />
          <AvatarFallback className={cn("text-xs font-bold", senderColors[message.senderType])}>{initials}</AvatarFallback>
        </Avatar>
      )}
      <div className="min-w-0 flex-1">
        {!consecutive && (
          <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-sm font-bold [overflow-wrap:anywhere]">{message.senderName}</span>
            {message.senderType !== "participant" && (
              <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize", senderColors[message.senderType])}>
                {message.senderType}
              </span>
            )}
            <time className="text-xs text-muted-foreground" dateTime={message.createdAt}>{format(new Date(message.createdAt), "p")}</time>
          </div>
        )}
        {message.replyTo && (
          <div className="mb-1.5 max-w-full border-l-2 border-primary/25 pl-2.5 text-xs text-muted-foreground">
            <p className="truncate font-semibold">{message.replyTo.senderName}</p>
            <p className="truncate">{message.replyTo.content}</p>
          </div>
        )}
        <div className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
          {message.content}
          {message.isEdited && <span className="ml-1.5 text-[11px] text-muted-foreground">(edited)</span>}
        </div>
        {message.attachmentUrl && (
          <a
            href={message.attachmentUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn("mt-2 max-w-full rounded-xl border border-border/80", message.messageType === "image"
              ? "block w-fit overflow-hidden" : "inline-flex items-center gap-2 bg-background px-3 py-2 text-sm hover:bg-muted")}
          >
            {message.messageType === "image" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={message.attachmentUrl} alt={message.attachmentName || "Image"} className="max-h-64 max-w-full object-contain" />
            ) : (
              <>
                <FileIcon aria-hidden className="size-4 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{message.attachmentName || "Attachment"}</span>
                {!!message.attachmentSize && <span className="shrink-0 text-xs text-muted-foreground">({formatFileSize(message.attachmentSize)})</span>}
              </>
            )}
          </a>
        )}
        {!!message.reactions?.length && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {message.reactions.map(({ emoji, count }) => {
              const label = `${emoji} ${count}`;
              const classes = "inline-flex min-h-7 items-center rounded-full border border-border/80 bg-background px-2 text-xs font-semibold";
              return readOnly
                ? <span key={emoji} className={classes}>{label}</span>
                : <button key={emoji} type="button" className={cn(classes, "hover:border-primary/30 hover:bg-sidebar-accent")} onClick={() => onReaction(emoji)}>{label}</button>;
            })}
          </div>
        )}
      </div>

      {!readOnly && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Message actions for ${message.senderName}`}
              className="size-9 shrink-0 rounded-lg text-muted-foreground data-[state=open]:bg-muted md:[@media(hover:hover)]:opacity-0 md:[@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            >
              <MoreHorizontal aria-hidden className="size-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            {onReply && <DropdownMenuItem onSelect={onReply}><Reply aria-hidden /> Reply</DropdownMenuItem>}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger><Smile aria-hidden className="mr-2 size-4" /> Add reaction</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {QUICK_REACTIONS.map(([emoji, label]) => (
                  <DropdownMenuItem key={emoji} onSelect={() => onReaction(emoji)}>{emoji} {label}</DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {own && onEdit && <DropdownMenuItem onSelect={onEdit}><Pencil aria-hidden /> Edit message</DropdownMenuItem>}
            {own && <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}><Trash2 aria-hidden /> Delete message</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}
