import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, Pause, Play } from "lucide-react";
import { base64ToAudioBlobUrl, formatDuration } from "../mediaUtils";

interface VoiceNotePlayerProps {
  id: string;
  voiceBase64?: string | null;
  voiceMimeType?: string | null;
  objectUrl?: string | null;
  durationSec?: number | null;
  activePlayingId: string | null;
  onRequestPlay: (id: string) => void;
  onPlaybackEnded: (id: string) => void;
  onError?: (message: string) => void;
  compact?: boolean;
}

export function VoiceNotePlayer({
  id,
  voiceBase64,
  voiceMimeType,
  objectUrl,
  durationSec,
  activePlayingId,
  onRequestPlay,
  onPlaybackEnded,
  onError,
  compact = false
}: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [metadataDurationSec, setMetadataDurationSec] = useState(0);
  const [playbackFailed, setPlaybackFailed] = useState(false);

  const generatedBlobUrl = useMemo(() => {
    if (objectUrl) return null;
    return base64ToAudioBlobUrl(voiceBase64, voiceMimeType);
  }, [objectUrl, voiceBase64, voiceMimeType]);

  useEffect(() => {
    return () => {
      if (generatedBlobUrl) {
        URL.revokeObjectURL(generatedBlobUrl);
      }
    };
  }, [generatedBlobUrl]);

  const audioSrc = objectUrl || generatedBlobUrl;

  useEffect(() => {
    setPlaybackFailed(false);
    setCurrentTimeSec(0);
    setIsPlaying(false);
    setMetadataDurationSec(0);
  }, [audioSrc]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (activePlayingId !== id && !audio.paused) {
      audio.pause();
    }
  }, [activePlayingId, id]);

  const totalDurationSec =
    Number.isFinite(metadataDurationSec) && metadataDurationSec > 0
      ? metadataDurationSec
      : Math.max(0, durationSec || 0);

  if (!audioSrc) {
    return (
      <div className="msg-voice-chip">
        <Mic size={14} />
        <span>
          Voice note{" "}
          {typeof durationSec === "number" && durationSec > 0
            ? `(${formatDuration(durationSec)})`
            : ""}
          {" · Audio unavailable"}
        </span>
      </div>
    );
  }

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || playbackFailed) return;

    if (!audio.paused) {
      audio.pause();
      if (activePlayingId === id) {
        onPlaybackEnded(id);
      }
      return;
    }

    onRequestPlay(id);
    try {
      if (totalDurationSec > 0 && audio.currentTime >= totalDurationSec) {
        audio.currentTime = 0;
      }
      await audio.play();
    } catch {
      setIsPlaying(false);
      onPlaybackEnded(id);
      onError?.("Could not play this voice note in your browser.");
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextSec = Number(e.target.value);
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(nextSec)) return;
    audio.currentTime = nextSec;
    setCurrentTimeSec(nextSec);
  };

  const progressPct =
    totalDurationSec > 0
      ? Math.min(100, Math.max(0, (currentTimeSec / totalDurationSec) * 100))
      : 0;

  return (
    <div className={`voice-player ${compact ? "compact" : ""}`}>
      <audio
        ref={audioRef}
        src={audioSrc}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setMetadataDurationSec(d);
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setMetadataDurationSec(d);
          }
        }}
        onTimeUpdate={(e) => {
          setCurrentTimeSec(e.currentTarget.currentTime || 0);
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTimeSec(0);
          onPlaybackEnded(id);
        }}
        onError={() => {
          setIsPlaying(false);
          setPlaybackFailed(true);
          onPlaybackEnded(id);
        }}
      />

      <button
        type="button"
        className="voice-play-btn"
        onClick={() => void togglePlay()}
        disabled={playbackFailed}
        aria-label={isPlaying ? "Pause voice note" : "Play voice note"}
        title={isPlaying ? "Pause voice note" : "Play voice note"}
      >
        {isPlaying ? <Pause size={15} /> : <Play size={15} style={{ marginLeft: 1 }} />}
      </button>

      <div className="voice-player-track-wrap">
        {playbackFailed ? (
          <div className="voice-player-error">Audio format unsupported in this browser</div>
        ) : (
          <input
            type="range"
            min={0}
            max={Math.max(totalDurationSec, 1)}
            step={0.1}
            value={Math.min(currentTimeSec, Math.max(totalDurationSec, 1))}
            onChange={handleSeek}
            className="voice-scrubber"
            aria-label="Seek voice note"
            style={{
              background: `linear-gradient(90deg, var(--accent-cyan) ${progressPct}%, rgba(148, 163, 184, 0.28) ${progressPct}%)`
            }}
          />
        )}
        <div className="voice-player-meta">
          <span>
            {isPlaying || currentTimeSec > 0 ? formatDuration(currentTimeSec) : "00:00"} /{" "}
            {formatDuration(totalDurationSec)}
          </span>
        </div>
      </div>
    </div>
  );
}
