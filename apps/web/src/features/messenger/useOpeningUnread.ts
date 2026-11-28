import { useLayoutEffect, useState } from "react";

import { MAX_CURRENT_MESSAGES } from "./messenger-store.js";
import type { LoadOlder, MessengerChat, MessengerMessage } from "./types.js";

type Boundary = Readonly<{ id: string | undefined; earlier: boolean }>;
type Visit = Readonly<{ chat: MessengerChat | undefined; boundary?: Boundary }>;

// A receipt or a live update can change the count while the reader is still
// here. Use the chat summary from this visit, including its newest timestamp.
function unreadBoundary(chat: MessengerChat, messages: readonly MessengerMessage[]): Boundary {
  if (!chat.unreadCount) return { id: undefined, earlier: false };
  const newest = Date.parse(chat.timestamp);
  const incoming = messages.filter((message) =>
    message.direction === "incoming" && !(Date.parse(message.sentAt) > newest)
  );
  const mark = chat.lastReadAt;
  if (mark !== undefined && mark >= newest) {
    // A chat can be manually marked unread after its newest message was read.
    const last = messages.findLast((message) => Date.parse(message.sentAt) <= newest);
    return { id: last?.id, earlier: false };
  }
  if (mark !== undefined && messages[0]) {
    const first = incoming.find((message) => Date.parse(message.sentAt) > mark);
    if (first) {
      const earlier = Date.parse(messages[0].sentAt) > mark && incoming.length < chat.unreadCount;
      return { id: first.id, earlier };
    }
  }
  const first = incoming.at(-chat.unreadCount);
  return { id: first?.id ?? incoming[0]?.id, earlier: first === undefined };
}

export function useOpeningUnread(
  chat: MessengerChat | undefined,
  messages: readonly MessengerMessage[],
  historyLoading: boolean,
  loadOlder?: LoadOlder
): Boundary | undefined {
  const [visit, setVisit] = useState<Visit>({ chat });
  if (visit.chat?.id !== chat?.id) setVisit({ chat });

  useLayoutEffect(() => {
    const first = messages[0];
    if (!visit.chat || visit.boundary || historyLoading || !first ||
      (first.chatId !== undefined && first.chatId !== visit.chat.id)) return;
    const boundary = unreadBoundary(visit.chat, messages);
    const settle = () => {
      setVisit((current) => current === visit ? { ...visit, boundary } : current);
    };
    const canReachStart = visit.chat.unreadCount <= MAX_CURRENT_MESSAGES && messages.length < MAX_CURRENT_MESSAGES;
    if (!boundary.earlier || !loadOlder || !canReachStart) {
      settle();
      return;
    }
    let cancelled = false;
    // A successful prepend renders again with a new oldest message. An empty
    // page, network error, or the history window limit leaves a usable anchor.
    void Promise.resolve(loadOlder()).then((moved) => {
      if (!cancelled && !moved) settle();
    }, () => { if (!cancelled) settle(); });
    return () => { cancelled = true; };
  }, [visit, messages, historyLoading, loadOlder]);
  return visit.boundary;
}
