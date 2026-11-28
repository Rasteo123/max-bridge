import { createRoot } from "react-dom/client";

import { MessengerShell } from "../../src/features/messenger/MessengerShell.js";
import type { MessengerChat, MessengerMessage } from "../../src/features/messenger/types.js";
import "../../src/styles/tokens.css";
import "../../src/styles/global.css";

const chat: MessengerChat = {
  id: "media", title: "Вложения", preview: "", timestamp: "2026-11-28T10:00:00Z",
  unreadCount: 0, muted: false, kind: "group"
};
const photos: MessengerMessage[] = Array.from({ length: 12 }, (_, index) => ({
  id: String(index), chatId: chat.id, kind: "image", text: "", direction: "incoming",
  sentAt: chat.timestamp,
  media: {
    handle: `photo-${String(index)}`, mimeType: "image/png", size: 0,
    ...(index % 3 === 0 ? {} : { width: index % 2 === 0 ? 300 : 600, height: 400 })
  }
}));
const voice: MessengerMessage = {
  id: "voice", chatId: chat.id, kind: "voice", text: "", direction: "incoming",
  sentAt: chat.timestamp, media: { handle: "voice-sample", mimeType: "audio/wav", size: 0, durationMs: 4000 }
};

const root = document.getElementById("root");
if (root === null) throw new Error("Missing test fixture root");
createRoot(root).render(
  <MessengerShell chats={[chat]} messages={[...photos, voice]} initialChatId={chat.id}
    initialPane="conversation" onSelectChat={() => {}} onSend={() => {}} />
);
