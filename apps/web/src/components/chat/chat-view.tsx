"use client";
import { useAuthStore } from "@/lib/stores/auth-store";

import { useState, useEffect, useCallback, useRef, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { ChatSidebar } from "./chat-sidebar";
import { MessageList } from "./message-list";
import { MessageInput } from "./message-input";
import { ChannelHeader } from "./channel-header";
import {
  useChannel,
  useMyChannels,
  useChatSocket,
  useSendMessage,
  useEditMessage,
  type ChatMessage,
  type SenderType,
} from "@/lib/api/hooks/use-chat";
import { Menu, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";

interface ChatViewProps {
  token: string;
  currentUserId: string;
  currentUserType: SenderType;
  requestedChannelId?: string | null;
  requestedTeamId?: string | null;
  className?: string;
}

export function ChatView({
  token,
  currentUserId,
  currentUserType,
  requestedChannelId,
  requestedTeamId,
  className,
}: ChatViewProps) {
  const view = useAuthStore(state => state.user?.impersonation);
  const [selectedId, setSelectedId] = useState<string>();
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [typingUsers, setTypingUsers] = useState<
    Map<string, Array<{ userId: string; userName: string }>>
  >(new Map());
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const drafts = useRef(new Map<string, string>());
  const channelMenuButton = useRef<HTMLButtonElement | null>(null);

  function openChannels(event: MouseEvent<HTMLButtonElement>) {
    channelMenuButton.current = event.currentTarget;
    setSidebarOpen(true);
  }

  const channels = useMyChannels();
  const available = channels.data?.map(({ channel }) => channel) ?? [];
  const linkedChannel = requestedChannelId
    ? available.find(({ id }) => id === requestedChannelId)
    : requestedTeamId ? available.find(({ teamId, type }) => teamId === requestedTeamId && type === "mentor_team")
      ?? available.find(({ teamId }) => teamId === requestedTeamId) : undefined;
  const selected = available.find(({ id }) => id === selectedId) ?? linkedChannel;
  const selectedChannelId = selected?.id;
  const { data: channelDetails } = useChannel(selectedChannelId ?? "");
  const channel = channelDetails ?? selected;
  const sendMessage = useSendMessage();
  const editMessage = useEditMessage();

  // WebSocket connection
  const socket = useChatSocket({
    token,
    onTypingStarted: (channelId, oderId, userName) => {
      if (oderId === currentUserId) return;
      setTypingUsers((prev) => {
        const newMap = new Map(prev);
        const current = newMap.get(channelId) || [];
        if (!current.find((u) => u.userId === oderId)) {
          newMap.set(channelId, [...current, { userId: oderId, userName }]);
        }
        return newMap;
      });
    },
    onTypingStopped: (channelId, userId) => {
      setTypingUsers((prev) => {
        const newMap = new Map(prev);
        const current = newMap.get(channelId) || [];
        newMap.set(
          channelId,
          current.filter((u) => u.userId !== userId)
        );
        return newMap;
      });
    },
  });

  const { isConnected, joinChannel, leaveChannel, sendTyping } = socket;
  useEffect(() => {
    if (!selectedChannelId || !isConnected) return;
    joinChannel(selectedChannelId);
    return () => { leaveChannel(selectedChannelId); };
  }, [selectedChannelId, isConnected, joinChannel, leaveChannel]);

  const handleSelectChannel = (channelId: string) => {
    setSelectedId(channelId);
    setReplyTo(null);
    setEditingMessage(null);
    setSidebarOpen(false);
  };

  const handleSendMessage = useCallback(
    async (content: string, replyToId?: string) => {
      if (!selectedChannelId) return;

      if (editingMessage) {
        await editMessage.mutateAsync({
          channelId: selectedChannelId,
          messageId: editingMessage.id,
          content,
        });
      } else {
        // Try WebSocket first, fall back to REST
        try {
          await socket.sendMessage(selectedChannelId, content, replyToId);
        } catch {
          await sendMessage.mutateAsync({
            channelId: selectedChannelId,
            dto: { content, replyToId },
          });
        }
      }
    },
    [selectedChannelId, editingMessage, socket, editMessage, sendMessage]
  );

  const handleTyping = useCallback(
    (isTyping: boolean) => {
      if (selectedChannelId) {
        sendTyping(selectedChannelId, isTyping);
      }
    },
    [selectedChannelId, sendTyping]
  );

  const currentTypingUsers = selectedChannelId
    ? typingUsers.get(selectedChannelId) || []
    : [];

  return (
    <div className={cn("flex h-full min-h-0 min-w-0", className)}>
      {/* Desktop Sidebar */}
      <aside aria-label="Chat channels" className="hidden w-64 shrink-0 lg:block xl:w-[17.5rem]">
        <ChatSidebar
          selectedChannelId={selectedChannelId}
          onSelectChannel={handleSelectChannel}
        />
      </aside>

      <section aria-label="Conversation" className="flex min-h-0 min-w-0 flex-1 flex-col bg-card">
        {selectedChannelId && channel ? (
          <>
            <ChannelHeader
              channel={channel}
              isConnected={isConnected}
              onMenuClick={openChannels}
              menuClassName="lg:hidden"
              readOnly={!!view}
            />
            <MessageList
              key={`messages:${selectedChannelId}`}
              channelId={selectedChannelId}
              currentUserId={currentUserId}
              currentUserType={currentUserType}
              onReply={(message) => { setEditingMessage(null); setReplyTo(message); }}
              onEdit={(message) => { setReplyTo(null); setEditingMessage(message); }}
              typingUsers={currentTypingUsers}
              pauseReadReceipts={sidebarOpen}
            />
            {view ? (
              <p className="shrink-0 border-t p-4 text-sm text-muted-foreground">Read-only conversation</p>
            ) : (
              <MessageInput
                key={`composer:${selectedChannelId}`}
                channelId={selectedChannelId}
                channelName={channel.name}
                initialDraft={drafts.current.get(selectedChannelId)}
                onDraftChange={(draft) => {
                  if (draft) drafts.current.set(selectedChannelId, draft);
                  else drafts.current.delete(selectedChannelId);
                }}
                replyTo={replyTo}
                editingMessage={editingMessage}
                onSend={handleSendMessage}
                onCancelReply={() => setReplyTo((value) => value === replyTo ? null : value)}
                onCancelEdit={() => setEditingMessage((value) => value === editingMessage ? null : value)}
                onTyping={handleTyping}
              />
            )}
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-5 text-center text-muted-foreground">
            <span className="grid size-12 place-items-center rounded-xl bg-muted"><MessageSquare aria-hidden className="size-5" /></span>
            {channels.isPending ? <p role="status" className="text-sm">Loading conversations…</p> :
              channels.isError ? <>
                <p role="alert" className="font-semibold">Couldn’t load conversations</p>
                <Button variant="outline" size="sm" onClick={() => void channels.refetch()}>Try again</Button>
              </> : <>
                <h2 className="font-bold text-foreground">{requestedChannelId || requestedTeamId ? "This conversation isn’t available" : available.length ? "Choose a conversation" : "No conversations yet"}</h2>
                {available.length > 0 && <Button variant="outline" className="mt-2 lg:hidden" onClick={openChannels}><Menu aria-hidden className="size-4" /> View Channels</Button>}
              </>}
          </div>
        )}
      </section>

      {/* Mobile Sidebar Sheet */}
      <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent
          side="left"
          className="w-[min(22rem,90vw)] p-0 motion-reduce:animate-none"
          onCloseAutoFocus={(event) => {
            if (!channelMenuButton.current?.isConnected) return;
            event.preventDefault();
            channelMenuButton.current.focus();
          }}
        >
          <SheetTitle className="sr-only">Chat channels</SheetTitle>
          <SheetDescription className="sr-only">Search or select a conversation.</SheetDescription>
          <ChatSidebar inDrawer
            selectedChannelId={selectedChannelId}
            onSelectChannel={handleSelectChannel}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
