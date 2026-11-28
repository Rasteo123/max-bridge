import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";

import type { ApiClient } from "../../api/client.js";
import { currentTelegramWebApp } from "../auth/telegram.js";
import { CommentsPane } from "./CommentsPane.js";
import { ContactProfile } from "./ContactProfile.js";
import {
  DEFAULT_NOTIFICATIONS,
  SettingsPane,
  type BotNotificationPreferences,
  type MessengerAccountSettings,
  type NotificationPreferences
} from "./SettingsPane.js";
import { MessengerShell } from "./MessengerShell.js";
import {
  MessengerStore
} from "./messenger-store.js";
import type {
  AttachmentSendState,
  MessengerChat,
  MessengerChatAction,
  MessengerForwardedSource,
  MessengerMedia,
  MessengerMessage,
  MessengerReaction,
  MessengerTheme,
  ReactionEmoji
} from "./types.js";
import { useLiveEvents } from "./useLiveEvents.js";

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

type CommentThread = Readonly<{
  post: MessengerMessage;
  comments: readonly MessengerMessage[];
  loading: boolean;
  failed?: boolean;
}>;

type ConnectedMessengerProps = Readonly<{
  client: ApiClient;
  theme: MessengerTheme;
  onThemeChange(theme: MessengerTheme): void;
  onLoggedOut(): void;
}>;

export function ConnectedMessenger({
  client,
  theme,
  onThemeChange,
  onLoggedOut
}: ConnectedMessengerProps) {
  const store = useMemo(() => new MessengerStore(), []);
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot
  );
  const telegram = useMemo(() => currentTelegramWebApp(), []);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [readOnOpen, setReadOnOpen] = useState<string>();
  const [historyLoading, setHistoryLoading] = useState(false);
  const loadingOlder = useRef<{
    generation: number;
    oldestId: string;
    promise: Promise<boolean>;
  } | undefined>(undefined);
  const exhausted = useRef(new Map<string, string>());
  const [actionError, setActionError] = useState<string>();
  const [attachmentState, setAttachmentState] =
    useState<AttachmentSendState>({ state: "idle" });
  const historyCache = useRef(new Map<string, readonly MessengerMessage[]>());
  const historyRequest = useRef(0);
  const attachmentRequest = useRef(0);
  const attachmentSending = useRef(false);
  const [thread, setThread] = useState<CommentThread>();
  const [profile, setProfile] = useState<MessengerChat>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<MessengerAccountSettings>();
  const [settingsState, setSettingsState] =
    useState<"idle" | "loading" | "failed">("idle");
  const [notifications, setNotifications] = useState<NotificationPreferences>(
    () => readNotificationPreferences()
  );
  const [botNotifications, setBotNotifications] =
    useState<BotNotificationPreferences>();
  const botMutedChatIds = useMemo(
    () => new Set(botNotifications?.mutedChatIds ?? []),
    [botNotifications]
  );
  const chatTitles = useMemo(
    () => new Map(snapshot.chats.map((chat) => [chat.id, chat.title])),
    [snapshot.chats]
  );
  const threadRequest = useRef(0);
  const searchChats = useCallback(
    async (query: string, signal: AbortSignal) => {
      const { chats } = await client.searchChats(query, signal);
      return chats;
    },
    [client]
  );
  const refreshCurrentData = useCallback(async () => {
    const { chats } = await client.listChats();
    store.replaceChats(chats);
    const selectedChatId = store.getSnapshot().selectedChatId;
    if (selectedChatId === undefined) {
      return;
    }
    const requestId = ++historyRequest.current;
    try {
      const history = await client.getHistory(selectedChatId);
      if (requestId !== historyRequest.current || store.getSnapshot().selectedChatId !== selectedChatId) return;
      const messages = toMessengerMessages(history.messages);
      historyCache.current.set(selectedChatId, messages);
      // Only the latest page was refreshed. Keep older pages the reader is using.
      const start = Math.min(...messages.map((entry) => Date.parse(entry.sentAt)));
      const older = messages.length ? store.getSnapshot().messages.filter(
        (entry) => Date.parse(entry.sentAt) < start
      ) : [];
      store.replaceCurrentMessages([...older, ...messages]);
    } finally {
      if (requestId === historyRequest.current) setHistoryLoading(false);
    }
  }, [client, store]);
  useLiveEvents({
    store,
    client,
    telegram,
    onActivatedRefresh: refreshCurrentData
  });

  useEffect(() => {
    const controller = new AbortController();
    void client.listChats()
      .then(({ chats }) => {
        if (isAborted(controller.signal)) {
          return;
        }
        store.replaceChats(chats);
        const first = chats[0];
        if (first === undefined) {
          setLoaded(true);
          return;
        }

        const requestId = ++historyRequest.current;
        store.selectChat(first.id);
        setHistoryLoading(true);
        setLoaded(true);
        return client.getHistory(first.id)
          .then((history) => {
            const messages = toMessengerMessages(history.messages);
            historyCache.current.set(first.id, messages);
            if (
              !isAborted(controller.signal)
              && requestId === historyRequest.current
              && store.getSnapshot().selectedChatId === first.id
            ) {
              store.mergeHistory(messages);
            }
          })
          .catch(() => {
            // A single history timeout must not hide the available chat list.
          })
          .finally(() => {
            if (
              !isAborted(controller.signal)
              && requestId === historyRequest.current
            ) {
              setHistoryLoading(false);
            }
          });
      })
      .catch(() => {
        if (!isAborted(controller.signal)) {
          setFailed(true);
          setLoaded(true);
        }
      });
    return () => {
      controller.abort();
    };
  }, [client, store]);

  useEffect(() => {
    const controller = new AbortController();
    void client.getNotificationPreferences()
      .then((preferences) => {
        if (!isAborted(controller.signal)) {
          setBotNotifications(preferences);
        }
      })
      .catch(() => {
        // The bot may be disabled entirely; the rest of the app still works.
      });
    return () => {
      controller.abort();
    };
  }, [client]);

  useEffect(() => {
    attachmentRequest.current += 1;
    attachmentSending.current = false;
    setAttachmentState({ state: "idle" });
  }, [snapshot.selectedChatId]);

  const markViewed = useCallback((
    chatId: string, message: Pick<MessengerMessage, "id" | "sentAt">
  ) => store.markViewed(chatId, message, (id, last) => client.markChatRead(id, last)).then(() => {
    setReadOnOpen((current) => current === chatId ? undefined : current);
  }), [store, client]);

  async function selectChat(chatId: string): Promise<boolean> {
    const requestId = ++historyRequest.current;
    store.selectChat(chatId);
    setReadOnOpen(chatId);
    const cached = historyCache.current.get(chatId);
    if (cached !== undefined) {
      store.mergeHistory(cached);
    }
    setHistoryLoading(true);
    try {
      const history = await client.getHistory(chatId);
      const messages = toMessengerMessages(history.messages);
      historyCache.current.set(chatId, messages);
      if (
        requestId === historyRequest.current &&
        store.getSnapshot().selectedChatId === chatId
      ) {
        store.mergeHistory(messages);
      }
      return true;
    } catch {
      // The live connection can still recover the selected conversation.
      return false;
    } finally {
      if (requestId === historyRequest.current) {
        setHistoryLoading(false);
      }
    }
  }

  async function openComments(post: MessengerMessage) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    const requestId = ++threadRequest.current;
    setThread({ post, comments: [], loading: true });
    try {
      const { messages } = await client.getComments(chatId, post.id);
      if (requestId === threadRequest.current) {
        setThread({
          post,
          comments: toMessengerMessages(messages),
          loading: false
        });
      }
    } catch {
      if (requestId === threadRequest.current) {
        setThread({ post, comments: [], loading: false, failed: true });
      }
    }
  }

  /**
   * Joining a channel found in search: MAX joins by public address, and the
   * newly joined channel is opened straight away, as it is in MAX itself.
   */
  async function subscribe(chat: MessengerChat) {
    const link = chat.link;
    if (link === undefined) {
      setActionError("У этого канала нет публичной ссылки.");
      return;
    }
    const joined = await client.subscribeToChat(link);
    const { chats } = await client.listChats();
    store.replaceChats(chats);
    await selectChat(joined.chat.id);
  }

  async function unsubscribe(chat: MessengerChat) {
    await client.unsubscribeFromChat(chat.id);
    const { chats } = await client.listChats();
    store.replaceChats(chats);
    historyCache.current.delete(chat.id);
    const next = chats[0];
    if (next !== undefined) {
      await selectChat(next.id);
    }
  }

  /**
   * A comment's author is usually a stranger with no chat of their own, so the
   * profile behind the name has to be asked for by id.
   */
  async function openSenderProfile(message: MessengerMessage) {
    const senderId = message.senderId;
    if (senderId === undefined) {
      return;
    }
    const known = store.getSnapshot().chats.find(
      (chat) => chat.id === senderId
    );
    if (known !== undefined) {
      setProfile(known);
      return;
    }
    const { contact } = await client.getContact(senderId);
    setProfile(contact);
  }

  /** Reacting inside the thread must not disturb the channel behind it. */
  async function reactToComment(
    messageId: string,
    reaction: ReactionEmoji | null
  ) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    await client.setReaction(chatId, messageId, reaction);
    const current = threadRequest.current;
    const post = thread?.post;
    if (post === undefined) {
      return;
    }
    const { messages } = await client.getComments(chatId, post.id);
    if (current === threadRequest.current) {
      setThread({
        post,
        comments: toMessengerMessages(messages),
        loading: false
      });
    }
  }

  async function openForwardedSource(source: MessengerForwardedSource) {
    setActionError(undefined);
    const originalChatId = store.getSnapshot().selectedChatId;
    const sourceExists = store.getSnapshot().chats.some(
      (chat) => chat.id === source.chatId
    );
    if (!sourceExists) {
      store.addTransientChat(source);
      // The forward carries only a name; MAX knows the avatar, the public
      // address and how many follow it, and the address is what makes the
      // "Подписаться" button work once the channel is open.
      void client.resolveChat(source.chatId)
        .then(({ chat }) => {
          store.describeTransientChat(chat);
        })
        .catch(() => {
          // The placeholder still opens the conversation.
        });
    }
    const opened = await selectChat(source.chatId);
    if (opened) {
      return;
    }
    if (store.getSnapshot().selectedChatId !== source.chatId) {
      return;
    }
    if (!sourceExists) {
      store.removeTransientChat(source.chatId);
    }
    if (originalChatId !== undefined) {
      store.selectChat(originalChatId);
      const cached = historyCache.current.get(originalChatId);
      if (cached !== undefined) {
        store.replaceCurrentMessages(cached);
      }
    }
    setHistoryLoading(false);
    setActionError(
      "Не удалось открыть источник пересланного сообщения."
    );
  }

  async function send(text: string, replyToId?: string) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    await client.sendText(chatId, text, replyToId);
    await refreshHistory(chatId);
  }

  async function sendAttachment(file: File, kind: "media" | "file") {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined || attachmentSending.current) {
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachmentState({
        state: "failed",
        fileName: file.name,
        file,
        kind,
        ambiguous: false
      });
      return;
    }

    const requestId = ++attachmentRequest.current;
    attachmentSending.current = true;
    setAttachmentState({ state: "sending", fileName: file.name });
    try {
      const result = await client.sendAttachment(chatId, file, kind);
      if (
        requestId !== attachmentRequest.current ||
        store.getSnapshot().selectedChatId !== chatId
      ) {
        return;
      }
      if (result.state === "ambiguous") {
        setAttachmentState({
          state: "failed",
          fileName: file.name,
          file,
          kind,
          ambiguous: true
        });
        return;
      }
      setAttachmentState({ state: "idle" });
      try {
        await refreshHistory(chatId);
      } catch {
        // The confirmed upload must not be retried just because refresh failed.
      }
    } catch {
      if (
        requestId === attachmentRequest.current &&
        store.getSnapshot().selectedChatId === chatId
      ) {
        setAttachmentState({
          state: "failed",
          fileName: file.name,
          file,
          kind,
          ambiguous: false
        });
      }
    } finally {
      if (requestId === attachmentRequest.current) {
        attachmentSending.current = false;
      }
    }
  }

  async function editMessage(messageId: string, text: string) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    await client.editMessage(chatId, messageId, text);
    await refreshHistory(chatId);
  }

  async function deleteMessage(messageId: string, forEveryone: boolean) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    await client.deleteMessage(chatId, messageId, forEveryone);
    store.applyEvent({
      type: "message.deleted",
      sequence: 0,
      occurredAt: new Date().toISOString(),
      chatId,
      messageId
    });
    await refreshHistory(chatId, true);
  }

  async function forwardMessage(
    messageId: string,
    destinationIds: readonly string[]
  ) {
    const sourceChatId = store.getSnapshot().selectedChatId;
    if (sourceChatId === undefined) {
      throw new Error("MAX chat is unavailable");
    }
    return client.forwardMessage(
      sourceChatId,
      messageId,
      destinationIds
    );
  }

  async function reactMessage(
    messageId: string,
    reaction: ReactionEmoji | null
  ) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    await client.setReaction(chatId, messageId, reaction);
    await refreshHistory(chatId);
  }

  async function applyChatAction(
    chatId: string,
    action: MessengerChatAction
  ) {
    if (action === "mark_unread") {
      await store.markUnread(chatId, () => client.chatAction(chatId, action));
    } else {
      await client.chatAction(chatId, action);
    }
    const { chats } = await client.listChats();
    store.replaceChats(chats);

    if (action === "clear" && store.getSnapshot().selectedChatId === chatId) {
      await refreshHistory(chatId, true);
      return;
    }
    if (action !== "delete") {
      return;
    }
    historyCache.current.delete(chatId);
    if (store.getSnapshot().selectedChatId !== chatId) {
      return;
    }
    const next = chats[0];
    if (next === undefined) {
      store.clearSelection();
      return;
    }
    await selectChat(next.id);
  }

  async function loadStickers() {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return [];
    }
    return (await client.listStickers(chatId)).stickers;
  }

  async function sendSticker(stickerId: string) {
    const chatId = store.getSnapshot().selectedChatId;
    if (chatId === undefined) {
      return;
    }
    await client.sendSticker(chatId, stickerId);
    await refreshHistory(chatId);
  }

  /**
   * Fetches the page that sits before what is already on screen. MAX answers
   * "the N messages before this moment", so the oldest loaded message is the
   * cursor. A chat is marked exhausted once a page fails to move that oldest
   * message any further back — which covers both reaching the start of the
   * conversation and filling the store's bounded window.
   */
  const loadOlder = useCallback((): Promise<boolean> => {
    const { selectedChatId: chatId, messages } = store.getSnapshot();
    const oldest = messages[0];
    const generation = historyRequest.current;
    if (!chatId || !oldest || exhausted.current.get(chatId) === oldest.id) {
      return Promise.resolve(false);
    }
    if (loadingOlder.current?.generation === generation && loadingOlder.current.oldestId === oldest.id) {
      return loadingOlder.current.promise;
    }
    const promise = client.getHistory(chatId, oldest.sentAt).then((history) => {
      if (historyRequest.current !== generation || store.getSnapshot().selectedChatId !== chatId) {
        return false;
      }
      const older = toMessengerMessages(history.messages);
      if (older.length) store.mergeHistory(older);
      const moved = store.getSnapshot().messages[0]?.id !== oldest.id;
      if (!moved) exhausted.current.set(chatId, oldest.id);
      return moved;
    }).catch(() => false).finally(() => {
      if (loadingOlder.current?.promise === promise) loadingOlder.current = undefined;
    });
    loadingOlder.current = { generation, oldestId: oldest.id, promise };
    return promise;
  }, [client, store]);

  async function refreshHistory(chatId: string, replace = false) {
    const history = await client.getHistory(chatId);
    const messages = toMessengerMessages(history.messages);
    historyCache.current.set(chatId, messages);
    if (store.getSnapshot().selectedChatId !== chatId) {
      return;
    }
    if (replace) {
      store.replaceCurrentMessages(messages);
    } else {
      store.mergeHistory(messages);
    }
  }

  async function runAction(action: () => Promise<void>) {
    setActionError(undefined);
    try {
      await action();
    } catch {
      setActionError(
        "MAX не подтвердил действие. Повторите попытку."
      );
    }
  }

  async function logout() {
    if (!window.confirm("Выйти из аккаунта MAX на этом устройстве?")) {
      return;
    }
    await client.logoutMax();
    historyCache.current.clear();
    exhausted.current.clear();
    onLoggedOut();
  }

  if (!loaded) {
    return (
      <main className="centered-page" aria-busy="true">
        <p className="loading-label">Загружаем чаты из MAX…</p>
      </main>
    );
  }
  if (failed) {
    return (
      <main className="centered-page">
        <section className="auth-card">
          <h1>MAX временно недоступен</h1>
          <p className="muted">Закройте Mini App и повторите попытку.</p>
        </section>
      </main>
    );
  }
  return (
    <>
      {snapshot.connection !== "connected" && (
        <div className="connection-banner" role="status">
          {snapshot.authentication === "reauth_required"
            ? "Сессия Telegram устарела. Закройте и снова откройте Mini App."
            : snapshot.connection === "reconnecting"
            ? "Восстанавливаем соединение…"
            : "Нет соединения с MAX"}
        </div>
      )}
      {actionError !== undefined && (
        <button
          className="connection-banner action-error"
          type="button"
          role="alert"
          onClick={() => {
            setActionError(undefined);
          }}
        >
          {actionError}
        </button>
      )}
      <MessengerShell
        chats={snapshot.chats}
        messages={snapshot.messages}
        {...(snapshot.selectedChatId === undefined
          ? {}
          : { initialChatId: snapshot.selectedChatId })}
        initialPane="list"
        onViewed={markViewed}
        readOnOpen={readOnOpen !== undefined && readOnOpen === snapshot.selectedChatId}
        historyLoading={historyLoading}
        onLoadOlder={loadOlder}
        onSelectChat={(chatId) => {
          void selectChat(chatId);
        }}
        onSearchChats={searchChats}
        onSend={(text, replyToId) => {
          void runAction(() => send(text, replyToId));
        }}
        onAttach={(file, kind) => {
          void sendAttachment(file, kind);
        }}
        attachmentState={attachmentState}
        onRetryAttachment={() => {
          if (attachmentState.state === "failed") {
            void sendAttachment(attachmentState.file, attachmentState.kind);
          }
        }}
        onCancelAttachment={() => {
          setAttachmentState({ state: "idle" });
        }}
        onEditMessage={(messageId, text) => {
          void runAction(() => editMessage(messageId, text));
        }}
        onDeleteMessage={(messageId, forEveryone) => {
          void runAction(() => deleteMessage(messageId, forEveryone));
        }}
        onForwardMessage={forwardMessage}
        onReactMessage={(messageId, reaction) => {
          void runAction(() => reactMessage(messageId, reaction));
        }}
        onOpenForwardedSource={(source) => {
          void openForwardedSource(source);
        }}
        onChatAction={(chatId, action) => {
          void runAction(() => applyChatAction(chatId, action));
        }}
        onLoadStickers={loadStickers}
        onSendSticker={(stickerId) => {
          return runAction(() => sendSticker(stickerId));
        }}
        onOpenComments={(post) => {
          void openComments(post);
        }}
        botMutedChatIds={botMutedChatIds}
        onToggleBotNotifications={(chatId, muted) => {
          void runAction(async () => {
            setBotNotifications(await client.setChatNotifications(
              chatId,
              muted
            ));
          });
        }}
        onOpenSettings={() => {
          setSettingsOpen(true);
          if (settings === undefined) {
            setSettingsState("loading");
            void client.getSettings()
              .then(({ settings: loaded }) => {
                setSettings(loaded);
                setSettingsState("idle");
              })
              .catch(() => {
                setSettingsState("failed");
              });
          }
        }}
        onSubscribe={(chat) => {
          void runAction(() => subscribe(chat));
        }}
        onUnsubscribe={(chat) => {
          void runAction(() => unsubscribe(chat));
        }}
      />
      {thread !== undefined && (
        <CommentsPane
          post={thread.post}
          comments={thread.comments}
          loading={thread.loading}
          {...(thread.failed === true ? { failed: true } : {})}
          onClose={() => {
            threadRequest.current += 1;
            setThread(undefined);
          }}
          onReact={(messageId, reaction) => {
            void runAction(() => reactToComment(messageId, reaction));
          }}
          onOpenSender={(message) => {
            void runAction(() => openSenderProfile(message));
          }}
        />
      )}
      {settingsOpen && (
        <SettingsPane
          {...(settings === undefined ? {} : { settings })}
          loading={settingsState === "loading"}
          {...(settingsState === "failed" ? { failed: true } : {})}
          theme={theme}
          onThemeChange={onThemeChange}
          notifications={notifications}
          {...(botNotifications === undefined ? {} : { botNotifications })}
          chatTitles={chatTitles}
          onBotNotificationsToggle={(enabled) => {
            void runAction(async () => {
              setBotNotifications(
                await client.setNotificationsEnabled(enabled)
              );
            });
          }}
          onUnmuteChat={(chatId) => {
            void runAction(async () => {
              setBotNotifications(
                await client.setChatNotifications(chatId, false)
              );
            });
          }}
          onNotificationsChange={(next) => {
            setNotifications(next);
            writeNotificationPreferences(next);
          }}
          onClose={() => {
            setSettingsOpen(false);
          }}
          onLogout={() => {
            setSettingsOpen(false);
            void logout();
          }}
        />
      )}
      {profile !== undefined && (
        <ContactProfile
          chat={profile}
          subtitle={profileSubtitle(profile)}
          onClose={() => {
            setProfile(undefined);
          }}
        />
      )}
    </>
  );
}

function toMessengerMessages(
  values: readonly unknown[]
): readonly MessengerMessage[] {
  const messages = values
    .filter((value) => !isDeletedMessage(value))
    .map(toMessengerMessage);
  const byId = new Map(messages.map((message) => [message.id, message]));
  return messages.map((message) => {
    if (message.replyToId === undefined) {
      return message;
    }
    const replied = byId.get(message.replyToId);
    return {
      ...message,
      replyPreview: {
        messageId: message.replyToId,
        ...(replied?.senderName === undefined
          ? {}
          : { senderName: replied.senderName }),
        text: replied?.text || "Вложение"
      }
    };
  });
}

function toMessengerMessage(value: unknown): MessengerMessage {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("Invalid message");
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record["id"] !== "string" ||
    typeof record["direction"] !== "string" ||
    (record["direction"] !== "incoming" && record["direction"] !== "outgoing") ||
    typeof record["sentAt"] !== "string"
  ) {
    throw new TypeError("Invalid message");
  }
  const kind = messageKind(record["kind"]);
  const reactions = readReactions(record["reactions"]);
  const forwardedSource = readForwardedSource(record["forwardedSource"]);
  const textLinks = readTextLinks(record["textLinks"]);
  return {
    id: record["id"],
    ...(typeof record["chatId"] === "string"
      ? { chatId: record["chatId"] }
      : {}),
    kind,
    text: typeof record["text"] === "string" ? record["text"] : "",
    direction: record["direction"],
    sentAt: record["sentAt"],
    ...(typeof record["senderId"] === "string"
      ? { senderId: record["senderId"] }
      : {}),
    ...(typeof record["senderName"] === "string"
      ? { senderName: record["senderName"] }
      : {}),
    ...(isDeliveryStatus(record["status"])
      ? { status: record["status"] }
      : {}),
    ...(record["edited"] === true ? { edited: true } : {}),
    ...(typeof record["replyToId"] === "string"
      ? { replyToId: record["replyToId"] }
      : {}),
    ...(typeof record["forwardedFrom"] === "string"
      ? { forwardedFrom: record["forwardedFrom"] }
      : {}),
    ...(forwardedSource === undefined ? {} : { forwardedSource }),
    ...(textLinks.length === 0 ? {} : { textLinks }),
    ...(typeof record["attachmentType"] === "string"
      ? { attachmentType: record["attachmentType"] }
      : {}),
    ...(reactions.length === 0
      ? {}
      : { reactions }),
    ...(isCount(record["views"]) ? { views: record["views"] } : {}),
    ...(isCount(record["commentCount"])
      ? { commentCount: record["commentCount"] }
      : {}),
    ...(isMediaKind(kind) && isMedia(record["media"])
      ? { media: record["media"] }
      : {})
  };
}

/** The line under a name in the profile card: the bio, or what the chat is. */
function profileSubtitle(chat: MessengerChat): string {
  if (chat.description !== undefined && chat.description.length > 0) {
    return chat.description;
  }
  return chat.kind === "channel" ? "Канал" : "Контакт";
}

const NOTIFICATIONS_STORAGE_KEY = "maxbridge.notifications.v1";

/** Notification behaviour belongs to this client, so it is kept locally. */
function readNotificationPreferences(): NotificationPreferences {
  try {
    const stored = globalThis.localStorage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (stored === null) {
      return DEFAULT_NOTIFICATIONS;
    }
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null) {
      return DEFAULT_NOTIFICATIONS;
    }
    const record = parsed as Record<string, unknown>;
    return {
      messagePreview: record["messagePreview"] !== false,
      sound: record["sound"] !== false,
      groupNotifications: record["groupNotifications"] !== false
    };
  } catch {
    return DEFAULT_NOTIFICATIONS;
  }
}

function writeNotificationPreferences(next: NotificationPreferences): void {
  try {
    globalThis.localStorage.setItem(
      NOTIFICATIONS_STORAGE_KEY,
      JSON.stringify(next)
    );
  } catch {
    // A browser with storage disabled still works, just without memory.
  }
}

function isCount(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && value >= 0;
}

function isDeletedMessage(value: unknown): boolean {
  return typeof value === "object" && value !== null &&
    (value as Record<string, unknown>)["deleted"] === true;
}

function isDeliveryStatus(
  value: unknown
): value is NonNullable<MessengerMessage["status"]> {
  return value === "pending" || value === "sent" ||
    value === "delivered" || value === "read" || value === "failed";
}

function readReactions(value: unknown): readonly MessengerReaction[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item): MessengerReaction[] => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const record = item as Record<string, unknown>;
    const emoji = record["emoji"];
    if (
      typeof emoji !== "string" ||
      emoji.length < 1 ||
      emoji.length > 32 ||
      typeof record["count"] !== "number" ||
      !Number.isInteger(record["count"]) ||
      record["count"] < 1 ||
      typeof record["selectedByMe"] !== "boolean"
    ) {
      return [];
    }
    return [{
      emoji,
      count: record["count"],
      selectedByMe: record["selectedByMe"]
    }];
  });
}

function messageKind(value: unknown): NonNullable<MessengerMessage["kind"]> {
  return value === "system" || value === "image" || value === "video" ||
    value === "voice" || value === "file" || value === "unsupported"
    ? value
    : "text";
}

function isMediaKind(
  kind: NonNullable<MessengerMessage["kind"]>
): kind is "image" | "video" | "voice" | "file" {
  return kind === "image" || kind === "video" ||
    kind === "voice" || kind === "file";
}

function isMedia(value: unknown): value is MessengerMedia {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record["handle"] === "string" &&
    typeof record["mimeType"] === "string" &&
    typeof record["size"] === "number";
}

function readForwardedSource(
  value: unknown
): MessengerForwardedSource | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record["title"] !== "string" ||
    record["title"].length < 1 ||
    record["title"].length > 256 ||
    typeof record["chatId"] !== "string" ||
    record["chatId"].length < 1 ||
    record["chatId"].length > 512 ||
    hasControlCharacters(record["chatId"]) ||
    (
      record["kind"] !== "direct" &&
      record["kind"] !== "group" &&
      record["kind"] !== "channel"
    )
  ) {
    return undefined;
  }
  return {
    title: record["title"],
    chatId: record["chatId"],
    kind: record["kind"]
  };
}

function readTextLinks(
  value: unknown
): NonNullable<MessengerMessage["textLinks"]> {
  if (!Array.isArray(value) || value.length > 64) {
    return [];
  }
  const output: Array<{
    offset: number;
    length: number;
    url: string;
  }> = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const record = item as Record<string, unknown>;
    if (
      typeof record["offset"] !== "number" ||
      !Number.isSafeInteger(record["offset"]) ||
      record["offset"] < 0 ||
      typeof record["length"] !== "number" ||
      !Number.isSafeInteger(record["length"]) ||
      record["length"] < 1 ||
      typeof record["url"] !== "string" ||
      record["url"].length > 4_096
    ) {
      return [];
    }
    output.push({
      offset: record["offset"],
      length: record["length"],
      url: record["url"]
    });
  }
  return output;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) {
      return true;
    }
  }
  return false;
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}
