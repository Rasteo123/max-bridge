import { useState } from "react";
import { createRoot } from "react-dom/client";

import { MessengerShell } from "../../src/features/messenger/MessengerShell.js";
import type { MessengerChat, MessengerMessage } from "../../src/features/messenger/types.js";
import "../../src/styles/tokens.css";
import "../../src/styles/global.css";

const lines = [
  ["Анна", "Возьму с собой термос."],
  ["Я", "Отлично, тогда чай за тобой."],
  ["Марк", "Встречаемся у входа в парк?"],
  ["Анна", "Да, у главных ворот, рядом с кофейней."],
  ["Анна", "Записала, как туда дойти."],
  ["Анна", ""],
  ["Я", "Спасибо, теперь точно найду!"],
  ["Марк", "Если что, я приду чуть раньше."],
  ["Марк", "Буду в синей куртке."],
  ["Анна", "Захватить ещё стаканчики?"],
  ["Я", "Да, было бы здорово."],
  ["Марк", "Я принесу печенье."],
  ["Анна", "Тогда до субботы!"]
] as const;
const messages: MessengerMessage[] = lines.map(([sender, text], index) => ({
  id: String(index), chatId: "walk", text, direction: sender === "Я" ? "outgoing" : "incoming",
  sentAt: new Date(Date.UTC(2026, 10, 28, 10, index)).toISOString(),
  formattedTime: "15:" + String(index).padStart(2, "0"), senderId: sender, senderName: sender,
  ...(sender === "Я" ? { status: "read" as const } : {}),
  ...(index === 5 ? { kind: "voice" as const,
    media: { handle: "voice-walk", durationMs: 24000, size: 0, mimeType: "audio/wav" } } : {})
}));
const chat: MessengerChat = {
  id: "walk", title: "Субботняя прогулка", kind: "group", preview: "Анна: Тогда до субботы!",
  timestamp: "2026-11-28T10:12:00.000Z", formattedTime: "15:12", muted: false,
  lastReadAt: Date.parse("2026-11-28T10:01:00.000Z"), unreadCount: 9
};
const otherChats: MessengerChat[] = [
  { ...chat, id: "olga", title: "Ольга", kind: "direct", preview: "У меня есть ещё одна идея",
    formattedTime: "14:36", unreadCount: 2, presence: "online" },
  { ...chat, id: "book-club", title: "Книжный клуб", preview: "Выбрали книгу на декабрь",
    formattedTime: "12:08", unreadCount: 0 },
  { ...chat, id: "maxim", title: "Максим Орлов", kind: "direct", preview: "Договорились!",
    formattedTime: "вчера", unreadCount: 0 }
];

function Fixture() {
  const [read, setRead] = useState(false);
  return <MessengerShell chats={[read ? { ...chat, unreadCount: 0 } : chat, ...otherChats]}
    messages={messages} initialChatId={chat.id} initialPane="list" onSelectChat={() => {}}
    onViewed={() => { setRead(true); return Promise.resolve(); }} onSend={() => {}} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing fixture root");
createRoot(root).render(<Fixture />);
