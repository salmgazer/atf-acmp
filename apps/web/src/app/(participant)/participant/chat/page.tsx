"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2, Menu, MessageSquare } from "lucide-react";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ChannelHeader } from "@/components/chat/channel-header";
import { ChatEmailPreferences } from "@/components/chat/chat-email-preferences";
import { ChatSidebar } from "@/components/chat/chat-sidebar";
import { MessageInput } from "@/components/chat/message-input";
import { MessageList } from "@/components/chat/message-list";
import { ParticipantLayout } from "@/components/layouts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  useChannel,
  useChatSocket,
  useEditMessage,
  useMyChannels,
  useSendMessage,
  type ChatMessage,
} from "@/lib/api/hooks/use-chat";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useAuthStore } from "@/lib/stores/auth-store";

function ChatContent() {
  const searchParams = useSearchParams();
  const channelParam = searchParams.get("channelId") || searchParams.get("channel");
  const token = useAuthStore((state) => state.token);
  const readOnly = Boolean(useAuthStore((state) => state.user?.impersonation));
  const { data: participant, isLoading: participantLoading, refetch: refetchParticipant } = useCurrentParticipant();
  const { data: channels, isLoading: channelsLoading, isError: channelsError, refetch: refetchChannels } = useMyChannels();

  const [selection, setSelection] = useState<{ id: string; channelParam: string | null }>();
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [typingUsers, setTypingUsers] = useState(
    new Map<string, Array<{ userId: string; userName: string }>>()
  );
  const drafts = useRef(new Map<string, string>());
  const channelMenuButton = useRef<HTMLButtonElement | null>(null);
  const channelDrawer = useRef<HTMLDivElement>(null);

  const availableChannels = channels?.map(({ channel }) => channel) ?? [];
  const manuallySelected = selection?.channelParam === channelParam
    ? availableChannels.find(({ id }) => id === selection.id)
    : undefined;
  const linkedChannel = channelParam
    ? availableChannels.find(({ id, name }) =>
      id === channelParam || name.toLowerCase().replace(/\s+/g, "-") === channelParam.toLowerCase()
    )
    : undefined;
  const selectedChannel = manuallySelected
    ?? linkedChannel
    ?? availableChannels.find(({ type }) => type === "team")
    ?? availableChannels.find(({ type, name }) => type === "announcement" && name.toLowerCase().includes("general"))
    ?? availableChannels.find(({ type }) => type === "announcement")
    ?? availableChannels[0];
  const selectedChannelId = selectedChannel?.id;
  const { data: channelDetails } = useChannel(selectedChannelId ?? "");
  const channel = channelDetails ?? selectedChannel;
  const channelReply = replyTo?.channelId === selectedChannelId ? replyTo : null;
  const channelEdit = editingMessage?.channelId === selectedChannelId ? editingMessage : null;
  const sendMessage = useSendMessage();
  const editMessage = useEditMessage();

  const { isConnected, joinChannel, leaveChannel, sendTyping, sendMessage: sendSocketMessage } = useChatSocket({
    token: token ?? "",
    onTypingStarted: (channelId, userId, userName) => {
      if (userId === participant?.id) return;
      setTypingUsers((previous) => {
        const current = previous.get(channelId) ?? [];
        if (current.some((user) => user.userId === userId)) return previous;
        return new Map(previous).set(channelId, [...current, { userId, userName }]);
      });
    },
    onTypingStopped: (channelId, userId) => {
      setTypingUsers((previous) => {
        const current = previous.get(channelId) ?? [];
        return new Map(previous).set(channelId, current.filter((user) => user.userId !== userId));
      });
    },
  });

  useEffect(() => {
    if (!selectedChannelId || !isConnected) return;
    joinChannel(selectedChannelId);
    return () => { leaveChannel(selectedChannelId); };
  }, [selectedChannelId, isConnected, joinChannel, leaveChannel]);

  const handleTyping = useCallback((isTyping: boolean) => {
    if (selectedChannelId && !readOnly) sendTyping(selectedChannelId, isTyping);
  }, [selectedChannelId, readOnly, sendTyping]);

  const openChannels = (event: MouseEvent<HTMLButtonElement>) => {
    channelMenuButton.current = event.currentTarget;
    setSidebarOpen(true);
  };

  const handleSelectChannel = (channelId: string) => {
    if (channelId !== selectedChannelId) {
      setSelection({ id: channelId, channelParam });
      setReplyTo(null);
      setEditingMessage(null);
    }
    setSidebarOpen(false);
  };

  const handleSendMessage = async (content: string, replyToId?: string) => {
    if (!selectedChannelId || readOnly) return;
    if (channelEdit) {
      await editMessage.mutateAsync({
        channelId: selectedChannelId,
        messageId: channelEdit.id,
        content,
      });
      return;
    }
    try {
      await sendSocketMessage(selectedChannelId, content, replyToId);
    } catch {
      await sendMessage.mutateAsync({
        channelId: selectedChannelId,
        dto: { content, replyToId },
      });
    }
  };

  if (participantLoading || channelsLoading) {
    return (
      <div role="status" className="flex h-full items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2 aria-hidden className="size-5 motion-safe:animate-spin" /> Loading chat…
      </div>
    );
  }

  if (!participant || (channelsError && !channels)) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="font-semibold">Chat couldn’t load</p>
        <Button variant="outline" onClick={() => { void refetchParticipant(); void refetchChannels(); }}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 min-w-0">
      <aside aria-label="Chat channels" className="hidden w-64 shrink-0 lg:block xl:w-[17.5rem]">
        <ChatSidebar selectedChannelId={selectedChannelId} onSelectChannel={handleSelectChannel} />
      </aside>

      <section aria-label="Conversation" className="flex min-w-0 flex-1 flex-col bg-card">
        {selectedChannelId && channel ? (
          <>
            <ChannelHeader
              channel={channel}
              isConnected={isConnected}
              onMenuClick={openChannels}
              menuClassName="lg:hidden"
              readOnly={readOnly}
              actions={!readOnly && <ChatEmailPreferences initiallyOpen={searchParams.get("emailSettings") === "1"} />}
            />
            <MessageList
              key={`messages:${selectedChannelId}`}
              channelId={selectedChannelId}
              currentUserId={participant.id}
              currentUserType="participant"
              onReply={(message) => { setEditingMessage(null); setReplyTo(message); }}
              onEdit={(message) => { setReplyTo(null); setEditingMessage(message); }}
              typingUsers={typingUsers.get(selectedChannelId)}
              pauseReadReceipts={sidebarOpen}
            />
            {readOnly ? (
              <p className="shrink-0 border-t px-4 py-3 text-sm text-muted-foreground">Read-only conversation</p>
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
                replyTo={channelReply}
                editingMessage={channelEdit}
                onSend={handleSendMessage}
                onCancelReply={() => setReplyTo((value) => value === channelReply ? null : value)}
                onCancelEdit={() => setEditingMessage((value) => value === channelEdit ? null : value)}
                onTyping={handleTyping}
              />
            )}
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="rounded-2xl bg-sidebar-accent p-3.5 text-sidebar-accent-foreground">
              <MessageSquare aria-hidden className="size-6" />
            </span>
            <p className="text-lg font-semibold">No channels yet</p>
            <p className="text-sm text-muted-foreground">Your conversations will appear here when you join a channel.</p>
            <Button variant="outline" className="mt-1 lg:hidden" onClick={openChannels}>
              <Menu aria-hidden className="size-4" /> Browse channels
            </Button>
          </div>
        )}
      </section>

      <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent
          ref={channelDrawer}
          side="left"
          className="w-[min(22rem,90vw)] p-0 motion-reduce:animate-none"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            channelDrawer.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            channelMenuButton.current?.focus();
          }}
        >
          <SheetTitle className="sr-only">Chat channels</SheetTitle>
          <SheetDescription className="sr-only">Search or select a conversation.</SheetDescription>
          <ChatSidebar selectedChannelId={selectedChannelId} onSelectChannel={handleSelectChannel} inDrawer />
        </SheetContent>
      </Sheet>
    </div>
  );
}

export default function ParticipantChatPage() {
  return (
    <ProtectedRoute portal="participant">
      <ParticipantLayout noPadding>
        <ChatContent />
      </ParticipantLayout>
    </ProtectedRoute>
  );
}
