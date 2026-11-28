import { useEffect, useRef, useState } from "react";

let currentVoice: HTMLAudioElement | null = null;

export function VoiceMessage({ src, durationMs }: Readonly<{
  src: string | null;
  durationMs: number;
}>) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "failed">("idle");
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(durationMs / 1000);
  const [seekable, setSeekable] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (currentVoice === audio) currentVoice = null;
      if (audio?.hasAttribute("src")) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
    };
  }, []);

  async function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (state === "playing" || state === "loading") {
      audio.pause();
      setState("idle");
      return;
    }
    if (!src) {
      setState("failed");
      return;
    }
    if (currentVoice !== audio) currentVoice?.pause();
    currentVoice = audio;
    if (!audio.hasAttribute("src") || audio.error) {
      audio.src = src;
    }
    setState("loading");
    try {
      // Start inside the tap handler so iOS grants playback before any
      // asynchronous network operation. Safari can seek via byte ranges.
      await audio.play();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setState("failed");
    }
  }

  const busy = state === "loading";
  const playing = state === "playing";
  const failed = state === "failed";
  const action = failed ? "Повторить загрузку голосового сообщения"
    : busy || playing ? "Приостановить голосовое сообщение" : "Прослушать голосовое сообщение";
  const elapsed = voiceTime(Math.min(position, duration || position));
  const total = duration > 0 ? voiceTime(duration) : "–:––";
  return (
    <div className="voice-message" data-no-swipe>
      <audio ref={audioRef} preload="none"
        onPlaying={() => { setState("playing"); }}
        onWaiting={(event) => { if (!event.currentTarget.paused) setState("loading"); }}
        onPause={() => { setState((value) => value === "failed" ? value : "idle"); }}
        onEnded={() => { setState("idle"); setPosition(0); }}
        onLoadedMetadata={() => { setSeekable(true); }}
        onTimeUpdate={(event) => { setPosition(event.currentTarget.currentTime); }}
        onDurationChange={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds)) setDuration(seconds);
        }}
        onError={() => {
          setSeekable(false);
          setState("failed");
        }} />
      <button className="voice-message__play" type="button" data-loading={busy || undefined}
        aria-label={action} onClick={() => { void toggle(); }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          {failed ? (
            <path d="M19 10a7 7 0 1 0 0 5m0-11v6h-6" fill="none" stroke="currentColor"
              strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          ) : playing || busy ? (
            <path d="M6 5h4v14H6z M14 5h4v14h-4z" />
          ) : (
            <path d="M8 4.8a1 1 0 0 1 1.5-.86l11 7.2a1 1 0 0 1 0 1.72l-11 7.2a1 1 0 0 1-1.5-.86z" />
          )}
        </svg>
      </button>
      <div className="voice-message__track">
        <span className="voice-message__label" aria-live="polite">
          {failed ? "Не удалось загрузить" : busy ? "Загрузка…" : "Голосовое сообщение"}
        </span>
        <input type="range" aria-label="Позиция воспроизведения"
          aria-valuetext={elapsed + " из " + total}
          min={0} max={duration || 1} step="0.1" value={Math.min(position, duration)}
          disabled={!seekable || !duration}
          onChange={(event) => {
            const audio = audioRef.current;
            if (audio) {
              audio.currentTime = Number(event.currentTarget.value);
              setPosition(audio.currentTime);
            }
          }} />
        <span className="voice-message__time">{elapsed} / {total}</span>
      </div>
    </div>
  );
}

function voiceTime(value: number): string {
  const seconds = Math.floor(value);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;
}
