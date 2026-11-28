import { useState } from "react";

import type { MessengerChat } from "./types.js";

const COLORS = ["#3765a2", "#7752a0", "#29716b", "#93516e", "#855c37", "#546a45"];

function avatarColor(id: string): string | undefined {
  let hash = 0;
  for (const character of id) {
    hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  }
  return COLORS[hash % COLORS.length];
}

export function ChatAvatar({ chat, className, showPresence = false }: Readonly<{
  chat: MessengerChat;
  className: string;
  showPresence?: boolean;
}>) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const initials = chat.title.trim().split(/\s+/u).slice(0, 2)
    .map((word) => Array.from(word)[0]?.toLocaleUpperCase("ru-RU")).join("");
  return (
    <span className={className} style={{ backgroundColor: avatarColor(chat.id) }}>
      {chat.avatarUrl && chat.avatarUrl !== failedUrl ? (
        <img src={chat.avatarUrl} alt="" onError={() => { setFailedUrl(chat.avatarUrl); }} />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
      {showPresence && chat.kind === "direct" && chat.presence === "online" && (
        <span className="presence-dot" role="status" aria-label="В сети">
          <span className="sr-only">В сети</span>
        </span>
      )}
    </span>
  );
}
