import {
  type CSSProperties,
  useEffect,
  useRef,
  useState
} from "react";

import {
  requestTelegramMediaFullscreen,
  type TelegramMediaFullscreenLease
} from "../auth/telegram.js";
import { VoiceMessage } from "./VoiceMessage.js";
import type { MessengerMedia } from "./types.js";

export type MediaOpenInput = Readonly<{
  kind: "image" | "video";
  url: string;
  alt: string;
  telegramFullscreenLease: TelegramMediaFullscreenLease | null;
}>;

type MediaMessageProps = Readonly<{
  kind: "image" | "video" | "voice" | "file";
  media: MessengerMedia;
  onOpen?(input: MediaOpenInput): void;
}>;

export function MediaMessage({
  kind,
  media,
  onOpen
}: MediaMessageProps) {
  if (kind === "file") return <FileMessage media={media} />;
  if (kind === "voice") {
    return <VoiceMessage key={media.handle} src={mediaPath(media.handle)} durationMs={media.durationMs ?? 0} />;
  }
  return <VisualMedia key={`${kind}:${media.handle}:${media.sourceUrl ?? ""}`} kind={kind} media={media} onOpen={onOpen} />;
}

function VisualMedia({ kind, media, onOpen }: Readonly<{
  kind: "image" | "video";
  media: MessengerMedia;
  onOpen: MediaMessageProps["onOpen"];
}>) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  const [nearViewport, setNearViewport] = useState(typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (nearViewport || !frame.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNearViewport(true);
    }, { root: frame.current.closest(".conversation__messages"), rootMargin: "400px 0px" });
    observer.observe(frame.current);
    return () => { observer.disconnect(); };
  }, [nearViewport]);

  useEffect(() => {
    if (!nearViewport) return;
    const controller = new AbortController();
    let active = true;
    let createdUrl: string | null = null;
    setObjectUrl(null);
    setFailed(false);
    setReady(false);
    const directUrl = safeMaxMediaUrl(media.sourceUrl);
    if (directUrl !== null) {
      setFailed(false);
      setObjectUrl(directUrl);
      return () => {
        controller.abort();
      };
    }
    void resolveMediaUrl(media, controller.signal)
      .then((resolved) => {
        if (!active) {
          if (resolved.revoke) {
            URL.revokeObjectURL(resolved.url);
          }
          return;
        }
        createdUrl = resolved.revoke ? resolved.url : null;
        setFailed(false);
        setObjectUrl(resolved.url);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
      controller.abort();
      if (createdUrl !== null) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [media.handle, media.mimeType, media.size, media.sourceUrl, attempt, nearViewport]);

  const ratio = media.width && media.width > 0 && media.height && media.height > 0
    ? media.width / media.height
    : kind === "video" ? 16 / 9 : 4 / 3;
  // Very tall or wide attachments are letterboxed in the preview. The
  // full-screen viewer always has the original proportions.
  const frameStyle = { "--media-ratio": Math.max(0.4, Math.min(3, ratio)) } as CSSProperties;
  const label = kind === "image" ? "Изображение" : "Видео";
  const preview = objectUrl === null ? null : kind === "image" ? (
    <img className="message-media" src={objectUrl} alt={label}
      onLoad={() => { setReady(true); }} onError={() => { setFailed(true); }} />
  ) : (
    <video className="message-media" src={objectUrl} playsInline preload="metadata"
      controls={onOpen === undefined} muted={onOpen !== undefined}
      onLoadedMetadata={() => { setReady(true); }} onError={() => { setFailed(true); }} />
  );
  return (
    <div ref={frame} className="media-frame" style={frameStyle} data-ready={ready && !failed}
      aria-busy={!ready && !failed}>
      {failed ? (
        <button type="button" className="media-retry" data-no-swipe
          onClick={() => { setAttempt((previous) => previous + 1); }}>
          <span>Медиа недоступно</span><strong>Повторить</strong>
        </button>
      ) : onOpen === undefined || objectUrl === null ? preview : (
        <button className="message-media-button" type="button" data-no-swipe
          aria-label={kind === "image" ? "Открыть изображение" : "Открыть видео"}
          onClick={() => { onOpen({ kind, url: objectUrl, alt: label,
            telegramFullscreenLease: requestTelegramMediaFullscreen() }); }}>
          {preview}
          {kind === "video" && <span className="message-media-button__play" aria-hidden="true">▶</span>}
        </button>
      )}
      {!ready && !failed && <span className="media-frame__placeholder" aria-hidden="true" />}
    </div>
  );
}

/**
 * A document in the chat. The link points at the media route itself rather
 * than at bytes held in the page: the response says `attachment`, which is
 * what makes a WebView hand the file to the system downloader.
 */
function FileMessage({ media }: Readonly<{ media: MessengerMedia }>) {
  const href = downloadUrl(media);
  const name = media.fileName ?? "Файл";
  if (href === null) {
    return <span className="media-unavailable">Файл недоступен</span>;
  }
  return (
    <a
      className="message-file"
      href={href}
      download={name}
      data-no-swipe
      rel="noreferrer"
    >
      <span className="message-file__icon" aria-hidden="true">📄</span>
      <span className="message-file__body">
        <span className="message-file__name">{name}</span>
        <span className="message-file__meta">
          Скачать{media.size > 0 ? ` · ${formatBytes(media.size)}` : ""}
        </span>
      </span>
    </a>
  );
}

/** The route address that saves a file instead of rendering it. */
export function downloadUrl(media: MessengerMedia): string | null {
  const direct = safeMaxMediaUrl(media.sourceUrl);
  if (direct !== null) {
    return direct;
  }
  const path = mediaPath(media.handle);
  return path === null ? null : `${path}?download=1`;
}

export function formatBytes(size: number): string {
  if (size < 1_024) {
    return `${String(size)} Б`;
  }
  if (size < 1_024 * 1_024) {
    return `${(size / 1_024).toFixed(1).replace(".", ",")} КБ`;
  }
  return `${(size / (1_024 * 1_024)).toFixed(1).replace(".", ",")} МБ`;
}

export type ResolvedMediaUrl = Readonly<{
  url: string;
  revoke: boolean;
}>;

const SIZE_TOLERANCE_BYTES = 1_024;
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

/** The part of a MIME type that decides how the bytes will be rendered. */
function mediaCategory(mime: string): string {
  return mime.split("/")[0] ?? "";
}

export async function resolveMediaUrl(
  media: MessengerMedia,
  signal?: AbortSignal
): Promise<ResolvedMediaUrl> {
  const directUrl = safeMaxMediaUrl(media.sourceUrl);
  if (directUrl !== null) {
    return { url: directUrl, revoke: false };
  }
  const path = mediaPath(media.handle);
  if (path === null) {
    throw new Error("media_handle_invalid");
  }
  const response = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    ...(signal === undefined ? {} : { signal }),
    headers: { accept: media.mimeType }
  });
  if (!response.ok) {
    throw new Error("media_unavailable");
  }
  const blob = await response.blob();
  // MAX states no size for a video, so a declared zero means "unknown" and
  // only the transfer ceiling applies.
  const ceiling = media.size > 0
    ? media.size + SIZE_TOLERANCE_BYTES
    : MAX_MEDIA_BYTES;
  if (blob.size > ceiling) {
    throw new Error("media_size_mismatch");
  }
  const expectedMime = normalizedMime(media.mimeType);
  const actualMime = normalizedMime(
    blob.type || response.headers.get("content-type") || ""
  );
  // The subtype is whatever MAX stored; what matters is that a video did not
  // arrive where an image was expected.
  if (
    expectedMime.length === 0
    || mediaCategory(actualMime) !== mediaCategory(expectedMime)
  ) {
    throw new Error("media_mime_mismatch");
  }
  return {
    url: URL.createObjectURL(blob),
    revoke: true
  };
}

export function mediaPath(handle: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,512}$/u.test(handle)) {
    return null;
  }
  return `/api/media/${encodeURIComponent(handle)}`;
}

export function safeMaxMediaUrl(value: string | undefined): string | null {
  if (value === undefined || value.length > 4_096) {
    return null;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:"
      && parsed.hostname === "i.oneme.ru"
      && parsed.port.length === 0
      && parsed.username.length === 0
      && parsed.password.length === 0
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function normalizedMime(value: string): string {
  return value.split(";", 1)[0]?.trim().toLocaleLowerCase("en-US") ?? "";
}
