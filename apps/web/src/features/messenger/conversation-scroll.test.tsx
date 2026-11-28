// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../test-setup.js";
import { Conversation } from "./Conversation.js";
import type { MessengerChat, MessengerMessage } from "./types.js";

const SCROLL_HEIGHT = 2_000;
const CLIENT_HEIGHT = 500;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  // jsdom performs no layout, so the scroll geometry is supplied here.
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => SCROLL_HEIGHT
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => CLIENT_HEIGHT
  });
});

function chat(id: string): MessengerChat {
  return {
    id,
    title: "Собеседник",
    preview: "",
    timestamp: "2026-08-07T09:00:00.000Z",
    unreadCount: 0,
    muted: false,
    kind: "direct"
  };
}

function message(id: string, sentAt: string): MessengerMessage {
  return {
    id,
    text: `Сообщение ${id}`,
    direction: "incoming",
    sentAt
  };
}

function messageList(): HTMLElement {
  return screen.getByTestId("conversation")
    .querySelector(".conversation__messages") as HTMLElement;
}

describe("Conversation scrolling", () => {
  it("opens on the newest messages rather than the top of the history", () => {
    render(
      <Conversation
        chat={chat("chat-1")}
        messages={[
          message("1", "2026-08-05T09:00:00.000Z"),
          message("2", "2026-08-07T09:00:00.000Z")
        ]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );

    expect(messageList().scrollTop).toBe(SCROLL_HEIGHT);
  });

  it("only acknowledges the newest visible message and retries after a network failure", async () => {
    // The one unread message is at the end of this simulated viewport.
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(SCROLL_HEIGHT - CLIENT_HEIGHT);
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const latest = message("2", "2026-08-07T09:00:00.000Z");
    const props = { chat: { ...chat("chat-1"), unreadCount: 1 }, messages: [latest],
      onViewed: read, wide: false, onOpenChats: vi.fn(), onSend: vi.fn() };
    const { rerender } = render(<Conversation {...props} active={false} />);
    expect(read).not.toHaveBeenCalled();
    rerender(<Conversation {...props} active />);
    await waitFor(() => { expect(read).toHaveBeenCalledTimes(2); }, { timeout: 2500 });
    expect(read).toHaveBeenLastCalledWith("chat-1", { id: latest.id, sentAt: latest.sentAt });
    const list = messageList();
    list.scrollTop = 0;
    fireEvent.scroll(list);
    rerender(<Conversation {...props} active messages={[latest, message("3", "2026-08-07T10:00:00.000Z")]} />);
    expect(read).toHaveBeenCalledTimes(2);
    list.scrollTop = SCROLL_HEIGHT - CLIENT_HEIGHT;
    fireEvent.scroll(list);
    expect(read).toHaveBeenLastCalledWith("chat-1", { id: "3", sentAt: "2026-08-07T10:00:00.000Z" });
  });

  it("shows where the available unread history starts when the backlog exceeds the window", () => {
    const page = vi.fn<() => Promise<boolean>>();
    render(<Conversation chat={{ ...chat("chat-1"), unreadCount: 2_000 }}
      messages={[message("one", "2026-08-07T09:00:00.000Z")]} wide={false}
      onOpenChats={vi.fn()} onSend={vi.fn()} onLoadOlder={page} />);
    expect(screen.getByRole("separator", { name: "Непрочитанные в загруженной истории" }))
      .toBeVisible();
    expect(page).not.toHaveBeenCalled();
  });

  it("follows new messages while the reader sits at the bottom", () => {
    const { rerender } = render(
      <Conversation
        chat={chat("chat-1")}
        messages={[message("1", "2026-08-07T09:00:00.000Z")]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );
    const list = messageList();
    list.scrollTop = 0;

    rerender(
      <Conversation
        chat={chat("chat-1")}
        messages={[
          message("1", "2026-08-07T09:00:00.000Z"),
          message("2", "2026-08-07T09:05:00.000Z")
        ]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );

    expect(list.scrollTop).toBe(SCROLL_HEIGHT);
  });

  it("leaves a reader who scrolled up where they are", () => {
    const { rerender } = render(
      <Conversation
        chat={chat("chat-1")}
        messages={[message("1", "2026-08-07T09:00:00.000Z")]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );
    const list = messageList();
    list.scrollTop = 200;
    fireEvent.scroll(list);

    rerender(
      <Conversation
        chat={chat("chat-1")}
        messages={[
          message("1", "2026-08-07T09:00:00.000Z"),
          message("2", "2026-08-07T09:05:00.000Z")
        ]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );

    expect(list.scrollTop).toBe(200);
  });

  it("returns to the bottom when another chat is opened", () => {
    const { rerender } = render(
      <Conversation
        chat={chat("chat-1")}
        messages={[message("1", "2026-08-07T09:00:00.000Z")]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );
    const list = messageList();
    list.scrollTop = 200;
    fireEvent.scroll(list);

    rerender(
      <Conversation
        chat={chat("chat-2")}
        messages={[message("9", "2026-08-07T10:00:00.000Z")]}
        wide={false}
        onOpenChats={vi.fn()}
        onSend={vi.fn()}
      />
    );

    expect(messageList().scrollTop).toBe(SCROLL_HEIGHT);
  });
});
