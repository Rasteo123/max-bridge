import type { Readable } from "node:stream";

import type {
  FastifyPluginCallback,
  FastifyReply,
  FastifyRequest
} from "fastify";

import type { SessionPrincipal } from "../auth/session-store.js";

export type MediaDownload = Readonly<{
  openStream(range?: Readonly<{ start: number; end: number }>): Readable;
  mimeType: string;
  fileName: string;
  size: number;
  expiresAt: number;
}>;

export interface MediaGateway {
  open(
    userLookup: string,
    handle: string
  ): Promise<MediaDownload | null>;
}

export type MediaRouteOptions = Readonly<{
  gateway: MediaGateway;
  resolvePrincipal(request: FastifyRequest): SessionPrincipal | null;
  now?: () => number;
}>;

export const registerMediaRoutes: FastifyPluginCallback<
  MediaRouteOptions
> = (app, options, done) => {
  app.get<{
    Params: { handle: string };
    Querystring: { download?: "1" };
  }>("/api/media/:handle", {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: ["handle"],
        properties: {
          handle: {
            type: "string",
            minLength: 1,
            maxLength: 512,
            pattern: "^[A-Za-z0-9_-]+$"
          }
        }
      },
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: { download: { type: "string", enum: ["1"] } }
      }
    }
  }, async (request, reply) => {
    const principal = options.resolvePrincipal(request);
    if (principal === null) {
      await reply.code(401).send({ code: "authentication_required" });
      return;
    }
    const media = await options.gateway.open(
      principal.userLookup,
      request.params.handle
    );
    const now = options.now?.() ?? Date.now();
    if (media === null || media.expiresAt <= now) {
      await reply.code(404).send({ code: "media_not_found" });
      return;
    }
    await sendMedia(reply, media, request.query.download === "1", request.headers.range);
  });
  done();
};

async function sendMedia(
  reply: FastifyReply,
  media: MediaDownload,
  forceDownload: boolean,
  rangeHeader?: string
): Promise<void> {
  // A photo is shown in place, but the viewer can still ask to keep it, and
  // then the browser needs to be told to save rather than render.
  const disposition = !forceDownload && isInlineMime(media.mimeType)
    ? "inline"
    : "attachment";
  reply
    .header("cache-control", "private, no-store, max-age=0")
    .header("content-security-policy", "sandbox")
    .header("x-content-type-options", "nosniff")
    .header(
      "content-disposition",
      `${disposition}; filename*=UTF-8''${encodeURIComponent(
        normalizedFileName(media.fileName)
      )}`
    )
    .type(media.mimeType);
  if (!forceDownload && media.mimeType.startsWith("audio/")) {
    reply.header("accept-ranges", "bytes");
    if (rangeHeader?.startsWith("bytes=")) {
      const range = audioRange(rangeHeader, media.size);
      if (range === null) {
        await reply.code(416).header("content-range", `bytes */${String(media.size)}`).send();
        return;
      }
      await reply.code(206)
        .header("content-range", `bytes ${String(range.start)}-${String(range.end)}/${String(media.size)}`)
        .header("content-length", String(range.end - range.start + 1))
        .send(media.openStream(range));
      return;
    }
  }
  await reply.header("content-length", String(media.size)).send(media.openStream());
}

function audioRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const first = match[1] ? Number(match[1]) : undefined;
  const last = match[2] ? Number(match[2]) : undefined;
  const start = first ?? Math.max(0, size - (last ?? 0));
  const end = first !== undefined && last !== undefined ? Math.min(last, size - 1) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end
    ? { start, end } : null;
}

function isInlineMime(mimeType: string): boolean {
  return mimeType.startsWith("image/") ||
    mimeType.startsWith("video/") ||
    mimeType.startsWith("audio/");
}

function normalizedFileName(value: string): string {
  const normalized = value.normalize("NFKC");
  let safe = "";
  for (let index = 0; index < normalized.length && safe.length < 180; index += 1) {
    const character = normalized[index] ?? "";
    const code = normalized.charCodeAt(index);
    safe += code < 32 || code === 127 ||
      character === "/" || character === "\\" ? "_" : character;
  }
  return safe.length === 0 ? "media" : safe;
}
