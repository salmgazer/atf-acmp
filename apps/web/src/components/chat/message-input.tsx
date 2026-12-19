"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Loader2, Pencil, Reply, Send, Smile, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type ChatMessage } from "@/lib/api/hooks/use-chat";

const EMOJI_LIST = [
  "😀", "😂", "🥹", "😊", "🤔", "😅", "🙌", "👏",
  "👍", "👎", "❤️", "🔥", "🎉", "✅", "❌", "⭐",
  "💡", "📝", "🚀", "💪", "🤝", "👀", "🙏", "💯",
];

interface MessageInputProps {
  channelId: string;
  channelName?: string;
  initialDraft?: string;
  onDraftChange?: (value: string) => void;
  replyTo?: ChatMessage | null;
  editingMessage?: ChatMessage | null;
  onSend: (content: string, replyToId?: string) => Promise<void>;
  onCancelReply?: () => void;
  onCancelEdit?: () => void;
  onTyping?: (isTyping: boolean) => void;
  disabled?: boolean;
}

export function MessageInput({
  channelId,
  channelName,
  initialDraft = "",
  onDraftChange,
  replyTo,
  editingMessage,
  onSend,
  onCancelReply,
  onCancelEdit,
  onTyping,
  disabled,
}: MessageInputProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [edit, setEdit] = useState<{ message: ChatMessage; value: string } | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingCallback = useRef(onTyping);

  useEffect(() => { typingCallback.current = onTyping; }, [onTyping]);

  const content = editingMessage
    ? (edit?.message === editingMessage ? edit.value : editingMessage.content)
    : draft;

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (input) {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    }
  }, [content]);

  useEffect(() => {
    if (replyTo || editingMessage) inputRef.current?.focus();
  }, [replyTo, editingMessage]);

  useEffect(() => {
    return () => {
      if (typingTimeout.current) {
        clearTimeout(typingTimeout.current);
        typingTimeout.current = null;
        typingCallback.current?.(false);
      }
    };
  }, [channelId]);

  const changeContent = (value: string) => {
    if (editingMessage) {
      setEdit({ message: editingMessage, value });
    } else {
      setDraft(value);
      onDraftChange?.(value);
    }
    setError("");
    if (typingTimeout.current) clearTimeout(typingTimeout.current);
    else onTyping?.(true);
    typingTimeout.current = setTimeout(() => {
      typingTimeout.current = null;
      typingCallback.current?.(false);
    }, 2000);
  };

  const cancel = () => {
    if (editingMessage) {
      setEdit(null);
      onCancelEdit?.();
    } else if (replyTo) {
      onCancelReply?.();
    }
    setError("");
  };

  const send = async () => {
    const trimmed = content.trim();
    if (!trimmed || disabled || isSending) return;
    if (typingTimeout.current) {
      clearTimeout(typingTimeout.current);
      typingTimeout.current = null;
      onTyping?.(false);
    }
    setIsSending(true);
    setError("");
    try {
      await onSend(trimmed, replyTo?.id);
      if (!editingMessage) {
        setDraft("");
        onDraftChange?.("");
      }
      cancel();
    } catch {
      setError(editingMessage ? "Changes couldn’t be saved. Try again." : "Message couldn’t be sent. Try again.");
    } finally {
      setIsSending(false);
    }
  };

  const insertEmoji = (emoji: string) => {
    const input = inputRef.current;
    if (!input) return;
    const start = input.selectionStart;
    changeContent(content.slice(0, start) + emoji + content.slice(input.selectionEnd));
    setShowEmojiPicker(false);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  return (
    <form
      aria-label="Message composer"
      className="shrink-0 border-t border-border/70 bg-card px-3 py-2.5 sm:px-5 sm:py-3"
      onSubmit={(event) => { event.preventDefault(); void send(); }}
    >
      <div className="mx-auto max-w-4xl">
        {(editingMessage || replyTo) && (
          <div className="mb-2 flex items-center gap-2 rounded-xl bg-sidebar-accent px-3 py-1.5 text-sm">
            {editingMessage ? <Pencil aria-hidden className="size-4 shrink-0" /> : <Reply aria-hidden className="size-4 shrink-0" />}
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{editingMessage ? "Editing message" : `Replying to ${replyTo?.senderName}`}</p>
              {replyTo && <p className="truncate text-xs text-muted-foreground">{replyTo.content}</p>}
            </div>
            <Button type="button" variant="ghost" size="icon" aria-label={editingMessage ? "Cancel editing" : "Cancel reply"} className="size-9 shrink-0" onClick={cancel} disabled={isSending}>
              <X aria-hidden className="size-4" />
            </Button>
          </div>
        )}
        {error && <p role="alert" className="mb-2 text-sm font-medium text-destructive">{error}</p>}
        <div className="flex items-end gap-1.5 rounded-2xl border border-border bg-background p-1.5 focus-within:border-primary/45 motion-safe:transition-colors sm:gap-2">
          <Popover open={showEmojiPicker} onOpenChange={setShowEmojiPicker}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Add emoji" className="size-10 shrink-0 rounded-xl text-muted-foreground" disabled={disabled || isSending}>
                <Smile aria-hidden className="size-5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-2" align="start" side="top">
              <div className="grid grid-cols-6 gap-1">
                {EMOJI_LIST.map((emoji) => (
                  <button key={emoji} type="button" className="size-9 rounded-lg text-lg hover:bg-muted focus-visible:outline-2" onClick={() => insertEmoji(emoji)}>
                    {emoji}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <textarea
            ref={inputRef}
            aria-label="Message"
            rows={1}
            value={content}
            disabled={disabled}
            readOnly={isSending}
            onChange={(event) => changeContent(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && !isSending) cancel();
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={channelName ? `Message ${channelName}` : "Write a message"}
            className="max-h-32 min-h-10 min-w-0 flex-1 resize-none bg-transparent py-2 text-base leading-6 outline-none placeholder:text-muted-foreground sm:text-sm"
          />
          <Button type="submit" size="icon" aria-label={editingMessage ? "Save message" : "Send message"} className="size-10 shrink-0 rounded-xl" disabled={!content.trim() || disabled || isSending}>
            {isSending ? <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> : editingMessage ? <Pencil aria-hidden className="size-4" /> : <Send aria-hidden className="size-4" />}
          </Button>
        </div>
      </div>
    </form>
  );
}
