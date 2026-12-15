import { useEffect, useState } from "react";
import { Music, Pause, Play, Volume2, VolumeX } from "lucide-react";
import {
  BACKGROUND_MUSIC_TRACKS,
  backgroundMusicPlayer,
  clampBackgroundMusicVolume,
  type BackgroundMusicTrackId
} from "../backgroundMusic";

interface BackgroundMusicSelectorProps {
  selectedTrackId: string | null | undefined;
  volumePct: number | null | undefined;
  onSelectTrack: (trackId: BackgroundMusicTrackId) => void;
  onChangeVolume: (volumePct: number) => void;
  disabled?: boolean;
  compact?: boolean;
}

export function BackgroundMusicSelector({
  selectedTrackId,
  volumePct,
  onSelectTrack,
  onChangeVolume,
  disabled = false,
  compact = false
}: BackgroundMusicSelectorProps) {
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const safeVolume = clampBackgroundMusicVolume(volumePct);
  const normalizedSelected: BackgroundMusicTrackId =
    BACKGROUND_MUSIC_TRACKS.some((t) => t.id === selectedTrackId)
      ? (selectedTrackId as BackgroundMusicTrackId)
      : "none";

  useEffect(() => {
    return () => {
      backgroundMusicPlayer.stop();
    };
  }, []);

  const togglePreview = (trackId: Exclude<BackgroundMusicTrackId, "none">) => {
    if (previewingId === trackId) {
      backgroundMusicPlayer.stop();
      setPreviewingId(null);
      return;
    }
    backgroundMusicPlayer.play(trackId, safeVolume);
    setPreviewingId(trackId);
  };

  return (
    <div className={`bg-music-selector ${compact ? "compact" : ""}`}>
      <div className="bg-music-header">
        <span className="bg-music-title">
          <Music size={14} />
          <span>Background Music Track</span>
        </span>
        {previewingId && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              backgroundMusicPlayer.stop();
              setPreviewingId(null);
            }}
          >
            <Pause size={12} />
            Stop Preview
          </button>
        )}
      </div>

      <div className="bg-music-grid" role="radiogroup" aria-label="Select background music track">
        <button
          type="button"
          role="radio"
          aria-checked={normalizedSelected === "none"}
          disabled={disabled}
          className={`bg-music-option ${normalizedSelected === "none" ? "active" : ""}`}
          onClick={() => {
            if (previewingId) {
              backgroundMusicPlayer.stop();
              setPreviewingId(null);
            }
            onSelectTrack("none");
          }}
        >
          <VolumeX size={14} />
          <div className="bg-music-option-text">
            <span className="bg-music-option-title">No Music</span>
            <span className="bg-music-option-meta">Original audio only</span>
          </div>
        </button>

        {BACKGROUND_MUSIC_TRACKS.map((track) => {
          const isSelected = normalizedSelected === track.id;
          const isPreviewing = previewingId === track.id;
          return (
            <div
              key={track.id}
              className={`bg-music-option ${isSelected ? "active" : ""}`}
            >
              <button
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={disabled}
                className="bg-music-select-area"
                onClick={() => onSelectTrack(track.id)}
              >
                <Music size={14} />
                <div className="bg-music-option-text">
                  <span className="bg-music-option-title">{track.title}</span>
                  <span className="bg-music-option-meta">
                    {track.mood} · {track.bpm} BPM
                  </span>
                </div>
              </button>
              <button
                type="button"
                className={`bg-music-preview-btn ${isPreviewing ? "playing" : ""}`}
                disabled={disabled}
                onClick={() => togglePreview(track.id)}
                aria-label={isPreviewing ? `Stop ${track.title} preview` : `Preview ${track.title}`}
                title={isPreviewing ? "Stop preview" : "Preview track"}
              >
                {isPreviewing ? <Pause size={12} /> : <Play size={12} />}
              </button>
            </div>
          );
        })}
      </div>

      {normalizedSelected !== "none" && (
        <div className="bg-music-volume-row">
          <Volume2 size={14} />
          <label htmlFor="bg-music-volume-slider" className="bg-music-volume-label">
            Music Mix
          </label>
          <input
            id="bg-music-volume-slider"
            type="range"
            min={5}
            max={100}
            step={5}
            disabled={disabled}
            value={safeVolume}
            onChange={(e) => {
              const next = clampBackgroundMusicVolume(Number(e.target.value));
              onChangeVolume(next);
              if (previewingId) {
                backgroundMusicPlayer.setVolume(next);
              }
            }}
            className="bg-music-volume-slider"
          />
          <span className="bg-music-volume-pct">{safeVolume}%</span>
        </div>
      )}
    </div>
  );
}
