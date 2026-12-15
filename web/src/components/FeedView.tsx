import { useEffect, useRef, useState } from "react";
import {
  Film,
  Heart,
  MessageCircle,
  Music,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Scan,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import {
  backgroundMusicPlayer,
  clampBackgroundMusicVolume,
  DEFAULT_BACKGROUND_MUSIC_VOLUME,
  formatBackgroundMusicBadge,
  resolveBackgroundMusicTrack,
  type BackgroundMusicTrackId
} from "../backgroundMusic";
import {
  MAX_FIRESTORE_VIDEO_BYTES,
  addComment,
  deleteVideo,
  isAudioTrackVideo,
  observeComments,
  observeIsVideoLiked,
  resolvePlayableMediaSource,
  toggleVideoLike,
  updateCallSessionBackgroundMusic,
  updateVideoBackgroundMusic,
  uploadAndPublishVideo,
  type ResolvedPlayableMedia
} from "../repository";
import {
  extractWebVideoMetadata,
  formatDuration,
  formatFileSize,
  isLikelyAudioFile,
  toThumbnailDataUrl
} from "../mediaUtils";
import type { CallSession, PublishedVideo, VideoCategory, VideoComment } from "../types";
import { BackgroundMusicSelector } from "./BackgroundMusicSelector";

const CATEGORIES: ("All" | VideoCategory)[] = [
  "All",
  "Tech",
  "Studio",
  "Podcast",
  "Music",
  "Vlog",
  "Live"
];

interface FeedViewProps {
  uid: string;
  authorName: string;
  videos: PublishedVideo[];
  liveSessions?: CallSession[];
  selectedVideo: PublishedVideo | null;
  onSelectVideo: (video: PublishedVideo | null) => void;
  onStartLiveStream?: () => void;
  onOpenLiveSession?: (session: CallSession) => void;
  showUploadModal: boolean;
  onOpenUploadModal: (open: boolean) => void;
  onNotify: (message: string) => void;
}

export function FeedView({
  uid,
  authorName,
  videos,
  liveSessions = [],
  selectedVideo,
  onSelectVideo,
  onStartLiveStream,
  onOpenLiveSession,
  showUploadModal,
  onOpenUploadModal,
  onNotify
}: FeedViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<"All" | VideoCategory>("All");
  const [editingLiveSessionId, setEditingLiveSessionId] = useState<string | null>(null);
  const [liveTrackDraft, setLiveTrackDraft] = useState<BackgroundMusicTrackId>("none");
  const [liveVolumeDraft, setLiveVolumeDraft] = useState<number>(DEFAULT_BACKGROUND_MUSIC_VOLUME);
  const [savingLiveMusic, setSavingLiveMusic] = useState(false);
  const [listeningLiveSessionId, setListeningLiveSessionId] = useState<string | null>(null);

  useEffect(() => {
    if (!listeningLiveSessionId) return;
    const session = liveSessions.find((s) => s.id === listeningLiveSessionId);
    const track = session ? resolveBackgroundMusicTrack(session.backgroundTrackId) : null;
    if (!session || !track) {
      backgroundMusicPlayer.stop();
      setListeningLiveSessionId(null);
      return;
    }
    backgroundMusicPlayer.play(track.id, clampBackgroundMusicVolume(session.backgroundTrackVolume));
  }, [liveSessions, listeningLiveSessionId]);

  useEffect(() => {
    return () => {
      backgroundMusicPlayer.stop();
    };
  }, []);

  const openLiveMusicEditor = (session: CallSession) => {
    if (editingLiveSessionId === session.id) {
      setEditingLiveSessionId(null);
      return;
    }
    const existingTrack = resolveBackgroundMusicTrack(session.backgroundTrackId);
    setLiveTrackDraft(existingTrack ? existingTrack.id : "none");
    setLiveVolumeDraft(clampBackgroundMusicVolume(session.backgroundTrackVolume));
    setEditingLiveSessionId(session.id);
  };

  const handleSaveLiveSessionMusic = async (session: CallSession) => {
    setSavingLiveMusic(true);
    try {
      await updateCallSessionBackgroundMusic(
        session.id,
        liveTrackDraft === "none" ? null : liveTrackDraft,
        liveVolumeDraft
      );
      setEditingLiveSessionId(null);
      onNotify(
        liveTrackDraft === "none"
          ? `Removed background music from live session ${session.roomCode}.`
          : `Updated live session ${session.roomCode} music to ${formatBackgroundMusicBadge(liveTrackDraft, liveVolumeDraft)}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update live session background music.");
    } finally {
      setSavingLiveMusic(false);
    }
  };

  const filteredVideos =
    selectedCategory === "All"
      ? videos
      : videos.filter((v) => v.category === selectedCategory);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Creator Video Feed</h1>
          <p className="page-subtitle">
            Stream clips published from Android & Web, or upload a new studio recording.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onOpenUploadModal(true)}
        >
          <Plus size={18} />
          Upload Video
        </button>
      </div>

      <div className="chip-row">
        {CATEGORIES.map((category) => (
          <button
            key={category}
            type="button"
            className={`chip ${selectedCategory === category ? "active" : ""}`}
            onClick={() => setSelectedCategory(category)}
          >
            {category}
          </button>
        ))}
      </div>

      {(liveSessions.length > 0 || selectedCategory === "Live") && (
        <section className="live-feed-deck" aria-label="Live stream sessions background music">
          <div className="live-feed-deck-header">
            <div>
              <div className="live-feed-deck-title">
                <Radio size={15} />
                <span>Live Stream Sessions ({liveSessions.length})</span>
              </div>
              <div className="live-feed-deck-subtitle">
                Pick background music for active studio broadcasts or launch a live stream.
              </div>
            </div>
            {onStartLiveStream && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onStartLiveStream}
              >
                <Radio size={14} />
                Go Live
              </button>
            )}
          </div>

          {liveSessions.length === 0 ? (
            <div className="live-feed-empty">
              No active live stream sessions right now. Start a live room to cue studio background music.
            </div>
          ) : (
            <div className="live-session-list">
              {liveSessions.map((session) => {
                const trackBadge = formatBackgroundMusicBadge(
                  session.backgroundTrackId,
                  session.backgroundTrackVolume
                );
                const isParticipant = (session.participantIds || []).includes(uid);
                const isEditing = editingLiveSessionId === session.id;
                const isListening = listeningLiveSessionId === session.id;
                const hasTrack = Boolean(resolveBackgroundMusicTrack(session.backgroundTrackId));

                return (
                  <div key={session.id} className="live-session-card">
                    <div className="live-session-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span className={`badge ${session.status === "active" ? "green" : "amber"}`}>
                            {session.status === "active" ? "LIVE" : "RINGING"}
                          </span>
                          <strong style={{ fontSize: "0.92rem" }}>
                            {session.hostName || "Studio Host"} · {session.roomCode}
                          </strong>
                          {trackBadge && (
                            <span className="badge violet">
                              <Music size={11} />
                              {trackBadge}
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {hasTrack && (
                          <button
                            type="button"
                            className={`btn btn-sm ${isListening ? "btn-primary" : "btn-secondary"}`}
                            onClick={() => {
                              if (isListening) {
                                backgroundMusicPlayer.stop();
                                setListeningLiveSessionId(null);
                              } else {
                                setListeningLiveSessionId(session.id);
                              }
                            }}
                          >
                            {isListening ? <VolumeX size={14} /> : <Volume2 size={14} />}
                            {isListening ? "Mute BG" : "Listen BG"}
                          </button>
                        )}
                        {isParticipant && (
                          <button
                            type="button"
                            className={`btn btn-sm ${isEditing ? "btn-primary" : "btn-secondary"}`}
                            onClick={() => openLiveMusicEditor(session)}
                          >
                            <Music size={14} />
                            {isEditing ? "Close Music" : "Set Music"}
                          </button>
                        )}
                        {onOpenLiveSession && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => onOpenLiveSession(session)}
                          >
                            Open Room
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="live-session-music-editor">
                        <BackgroundMusicSelector
                          selectedTrackId={liveTrackDraft}
                          volumePct={liveVolumeDraft}
                          onSelectTrack={setLiveTrackDraft}
                          onChangeVolume={setLiveVolumeDraft}
                          disabled={savingLiveMusic}
                          compact
                        />
                        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={savingLiveMusic}
                            onClick={() => setEditingLiveSessionId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={savingLiveMusic}
                            onClick={() => void handleSaveLiveSessionMusic(session)}
                          >
                            {savingLiveMusic ? "Saving..." : "Apply to Live Stream"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {filteredVideos.length === 0 ? (
        <div className="empty-state" style={{ marginTop: 22 }}>
          <Film size={34} style={{ marginBottom: 10, color: "#22d3ee" }} />
          <h3 style={{ marginBottom: 6 }}>No public videos in {selectedCategory}</h3>
          <p style={{ margin: "0 0 16px" }}>
            Publish your first clip from your computer or phone to see it here immediately.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenUploadModal(true)}
          >
            <Upload size={16} />
            Upload First Video
          </button>
        </div>
      ) : (
        <div className="video-grid">
          {filteredVideos.map((video) => {
            const thumb = toThumbnailDataUrl(video.thumbnailBase64);
            const isAudio = isAudioTrackVideo(video) || video.category === "Music";
            const bgTrack = resolveBackgroundMusicTrack(video.backgroundTrackId);
            return (
              <article key={video.id} className="video-card">
                <div className="thumb-wrap" onClick={() => onSelectVideo(video)}>
                  {thumb ? (
                    <img src={thumb} alt={video.title} />
                  ) : (
                    <div className="thumb-fallback">
                      {isAudio ? <Music size={30} /> : <Film size={30} />}
                      <span style={{ fontSize: "0.78rem" }}>{video.category}</span>
                    </div>
                  )}
                  <div className="play-overlay">
                    <div className="play-circle">
                      <Play size={22} fill="currentColor" />
                    </div>
                  </div>
                  <span className="duration-pill">{formatDuration(video.durationSec ?? 0)}</span>
                </div>

                <div className="video-body">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span className="badge">{video.category || "Studio"}</span>
                      {bgTrack && (
                        <span className="badge violet" title={`Background track: ${bgTrack.title}`}>
                          <Music size={11} />
                          {bgTrack.title}
                        </span>
                      )}
                    </div>
                    {video.visibility === "private" && <span className="badge amber">Draft</span>}
                  </div>
                  <div className="video-title" onClick={() => onSelectVideo(video)}>
                    {video.title || "Untitled Video"}
                  </div>
                  <div className="video-meta">
                    <span>@{video.authorName || "Creator"}</span>
                    <span>
                      {video.likesCount ?? 0} likes · {video.commentsCount ?? 0} comments
                    </span>
                  </div>
                  <div className="video-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onSelectVideo(video)}
                    >
                      {isAudio ? <Music size={14} /> : <Play size={14} />}
                      {isAudio ? "Listen" : "Watch"}
                    </button>
                    {video.authorId === uid && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        title="Delete media"
                        onClick={async () => {
                          if (!window.confirm(`Delete "${video.title}"?`)) return;
                          try {
                            await deleteVideo(video.id, video.videoUri);
                            onNotify("Removed from feed.");
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : "Failed to delete item.");
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selectedVideo && (
        <VideoDetailModal
          uid={uid}
          authorName={authorName}
          video={selectedVideo}
          onClose={() => onSelectVideo(null)}
          onNotify={onNotify}
        />
      )}

      {showUploadModal && (
        <VideoUploadModal
          uid={uid}
          authorName={authorName}
          onClose={() => onOpenUploadModal(false)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

function VideoDetailModal({
  uid,
  authorName,
  video,
  onClose,
  onNotify
}: {
  uid: string;
  authorName: string;
  video: PublishedVideo;
  onClose: () => void;
  onNotify: (msg: string) => void;
}) {
  const [liked, setLiked] = useState(false);
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [posting, setPosting] = useState(false);
  const [resolvedMedia, setResolvedMedia] = useState<ResolvedPlayableMedia | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [bgMusicMuted, setBgMusicMuted] = useState(false);
  const [isEditingMusic, setIsEditingMusic] = useState(false);
  const [draftTrackId, setDraftTrackId] = useState<BackgroundMusicTrackId>(() => {
    const resolved = resolveBackgroundMusicTrack(video.backgroundTrackId);
    return resolved ? resolved.id : "none";
  });
  const [draftVolume, setDraftVolume] = useState<number>(() =>
    clampBackgroundMusicVolume(video.backgroundTrackVolume)
  );
  const [savingMusic, setSavingMusic] = useState(false);
  const [isMediaPlaying, setIsMediaPlaying] = useState(false);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const resolved = resolveBackgroundMusicTrack(video.backgroundTrackId);
    setDraftTrackId(resolved ? resolved.id : "none");
    setDraftVolume(clampBackgroundMusicVolume(video.backgroundTrackVolume));
  }, [video.id, video.backgroundTrackId, video.backgroundTrackVolume]);

  useEffect(() => {
    if (isEditingMusic) return;
    const track = resolveBackgroundMusicTrack(video.backgroundTrackId);
    if (!track || bgMusicMuted || !isMediaPlaying) {
      backgroundMusicPlayer.stop();
      return;
    }
    backgroundMusicPlayer.play(track.id, clampBackgroundMusicVolume(video.backgroundTrackVolume));
  }, [
    video.backgroundTrackId,
    video.backgroundTrackVolume,
    bgMusicMuted,
    isMediaPlaying,
    isEditingMusic
  ]);

  useEffect(() => {
    return () => {
      backgroundMusicPlayer.stop();
    };
  }, []);

  useEffect(() => {
    const unsubLike = observeIsVideoLiked(video.id, uid, setLiked);
    const unsubComments = observeComments(video.id, setComments);
    return () => {
      unsubLike();
      unsubComments();
    };
  }, [video.id, uid]);

  useEffect(() => {
    let active = true;
    let revokeCurrent: (() => void) | undefined;
    setResolvedMedia(null);
    setMediaError(null);
    setAutoplayBlocked(false);

    if (!video.videoUri) {
      setMediaLoading(false);
      return;
    }

    setMediaLoading(true);
    void resolvePlayableMediaSource(video)
      .then((resolved) => {
        if (!active) {
          resolved.revoke?.();
          return;
        }
        revokeCurrent = resolved.revoke;
        setResolvedMedia(resolved);
        setMediaLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setMediaLoading(false);
        setMediaError(
          err instanceof Error ? err.message : "Unable to load media stream."
        );
      });

    return () => {
      active = false;
      revokeCurrent?.();
    };
  }, [video.id, video.videoUri, reloadNonce]);

  const attemptUnmutedPlay = async (el: HTMLMediaElement | null) => {
    if (!el) return;
    el.muted = false;
    el.volume = 1;
    try {
      await el.play();
      setAutoplayBlocked(false);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError") {
        setAutoplayBlocked(true);
      }
    }
  };

  const handleToggleLike = async () => {
    try {
      await toggleVideoLike(video.id, uid);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Unable to update like.");
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setPosting(true);
    try {
      await addComment(video.id, uid, authorName, commentText);
      setCommentText("");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to post comment.");
    } finally {
      setPosting(false);
    }
  };

  const thumbUrl = toThumbnailDataUrl(video.thumbnailBase64) || undefined;
  const [fillFrame, setFillFrame] = useState(false);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel video-modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <span className="badge">{video.category}</span>
            <h2 style={{ marginTop: 8 }}>{video.title}</h2>
            <div style={{ color: "var(--text-secondary)", fontSize: "0.85rem", marginTop: 4 }}>
              Published by {video.authorName} · {formatDuration(video.durationSec)}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        {mediaLoading ? (
          <div className="player-loading-card">
            {thumbUrl && (
              <img src={thumbUrl} alt={video.title} className="player-loading-thumb" />
            )}
            <div className="player-loading-overlay">
              <RefreshCw size={22} className="spin" />
              <span>Loading cloud audio &amp; video stream...</span>
            </div>
          </div>
        ) : mediaError || !video.videoUri ? (
          <div className="empty-state">
            <Film size={32} />
            <p style={{ marginTop: 8 }}>
              {mediaError || "This video entry does not have a playable stream URL yet."}
            </p>
            {video.videoUri && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 12 }}
                onClick={() => setReloadNonce((n) => n + 1)}
              >
                <RefreshCw size={14} />
                Retry Stream
              </button>
            )}
          </div>
        ) : resolvedMedia?.isAudio ? (
          <div className="player-audio-card">
            <div className="player-audio-art">
              {thumbUrl ? (
                <img src={thumbUrl} alt={video.title} />
              ) : (
                <div className="player-audio-art-fallback">
                  <Music size={40} />
                </div>
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="badge violet" style={{ marginBottom: 6 }}>Audio Track</div>
                <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>{video.title}</div>
                <div style={{ color: "var(--text-secondary)", fontSize: "0.85rem", marginTop: 2 }}>
                  {video.authorName} · {formatDuration(video.durationSec)}
                </div>
              </div>
            </div>
            <audio
              key={resolvedMedia.url}
              ref={audioElRef}
              src={resolvedMedia.url}
              controls
              autoPlay
              preload="auto"
              style={{ width: "100%", marginTop: 14 }}
              onCanPlay={(e) => {
                const el = e.currentTarget;
                el.muted = false;
                el.volume = 1;
                if (el.paused) {
                  void attemptUnmutedPlay(el);
                }
              }}
              onPlay={() => setAutoplayBlocked(false)}
              onError={() =>
                setMediaError("Browser could not decode this audio format or stream.")
              }
            />
            {autoplayBlocked && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ marginTop: 10 }}
                onClick={() => void attemptUnmutedPlay(audioElRef.current)}
              >
                <Volume2 size={15} />
                Tap to Play Song
              </button>
            )}
          </div>
        ) : resolvedMedia ? (
          <div>
            <div className="player-video-wrap">
              <video
                key={resolvedMedia.url}
                ref={videoElRef}
                className={`player-video ${fillFrame ? "fit-fill" : ""}`}
                src={resolvedMedia.url}
                poster={thumbUrl}
                controls
                autoPlay
                playsInline
                preload="auto"
                onCanPlay={(e) => {
                  const el = e.currentTarget;
                  el.muted = false;
                  el.volume = 1;
                  if (el.paused) {
                    void attemptUnmutedPlay(el);
                  }
                }}
                onPlay={() => {
                  setAutoplayBlocked(false);
                  setIsMediaPlaying(true);
                }}
                onPause={() => setIsMediaPlaying(false)}
                onEnded={() => setIsMediaPlaying(false)}
                onError={() => {
                  setIsMediaPlaying(false);
                  setMediaError("Browser could not decode this video/audio stream.");
                }}
              />
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFillFrame((prev) => !prev)}
              >
                <Scan size={14} />
                {fillFrame ? "Show Full Video" : "Zoom Fill"}
              </button>
              {autoplayBlocked && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void attemptUnmutedPlay(videoElRef.current)}
                >
                  <Volume2 size={15} />
                  Tap to Play with Sound
                </button>
              )}
            </div>
          </div>
        ) : null}

        {(resolveBackgroundMusicTrack(video.backgroundTrackId) || video.authorId === uid) && (
          <div className="detail-bg-music-panel">
            <div className="detail-bg-music-bar">
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Music size={15} style={{ color: "var(--accent-cyan)" }} />
                <span style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                  {resolveBackgroundMusicTrack(video.backgroundTrackId)
                    ? `Background Music: ${formatBackgroundMusicBadge(
                        video.backgroundTrackId,
                        video.backgroundTrackVolume
                      )}`
                    : "No background music selected"}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {resolveBackgroundMusicTrack(video.backgroundTrackId) && (
                  <button
                    type="button"
                    className={`btn btn-sm ${bgMusicMuted ? "btn-secondary" : "btn-primary"}`}
                    onClick={() => setBgMusicMuted((prev) => !prev)}
                  >
                    {bgMusicMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    {bgMusicMuted ? "Unmute Track" : "Mute Track"}
                  </button>
                )}
                {video.authorId === uid && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setIsEditingMusic((prev) => !prev)}
                  >
                    <SlidersHorizontal size={14} />
                    {isEditingMusic ? "Close" : "Change Track"}
                  </button>
                )}
              </div>
            </div>

            {isEditingMusic && video.authorId === uid && (
              <div style={{ marginTop: 10 }}>
                <BackgroundMusicSelector
                  selectedTrackId={draftTrackId}
                  volumePct={draftVolume}
                  onSelectTrack={setDraftTrackId}
                  onChangeVolume={setDraftVolume}
                  disabled={savingMusic}
                  compact
                />
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={savingMusic}
                    onClick={() => setIsEditingMusic(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={savingMusic}
                    onClick={async () => {
                      setSavingMusic(true);
                      try {
                        await updateVideoBackgroundMusic(
                          video.id,
                          draftTrackId === "none" ? null : draftTrackId,
                          draftVolume
                        );
                        setIsEditingMusic(false);
                        onNotify(
                          draftTrackId === "none"
                            ? "Background music removed."
                            : `Saved background music: ${formatBackgroundMusicBadge(draftTrackId, draftVolume)}`
                        );
                      } catch (err) {
                        onNotify(
                          err instanceof Error ? err.message : "Failed to save background music."
                        );
                      } finally {
                        setSavingMusic(false);
                      }
                    }}
                  >
                    {savingMusic ? "Saving..." : "Save Track"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {video.description && (
          <p style={{ color: "var(--text-secondary)", lineHeight: 1.55, marginTop: 14 }}>
            {video.description}
          </p>
        )}

        <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
          <button
            type="button"
            className={`btn btn-sm ${liked ? "btn-primary" : "btn-secondary"}`}
            onClick={handleToggleLike}
          >
            <Heart size={15} fill={liked ? "currentColor" : "none"} />
            {liked ? "Liked" : "Like"} ({video.likesCount})
          </button>
          <span className="btn btn-secondary btn-sm" style={{ cursor: "default" }}>
            <MessageCircle size={15} />
            {comments.length || video.commentsCount} Comments
          </span>
        </div>

        <form onSubmit={handlePostComment} style={{ display: "flex", gap: 8, marginTop: 18 }}>
          <input
            className="input"
            placeholder="Write a comment..."
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            maxLength={500}
          />
          <button type="submit" className="btn btn-primary" disabled={posting || !commentText.trim()}>
            <Send size={16} />
          </button>
        </form>

        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 16 }}>
          {comments.map((c) => (
            <div
              key={c.id}
              style={{
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-subtle)",
                borderRadius: 14,
                padding: "10px 14px"
              }}
            >
              <div style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--accent-cyan)" }}>
                {c.authorName}
              </div>
              <div style={{ fontSize: "0.9rem", marginTop: 3 }}>{c.text}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function VideoUploadModal({
  uid,
  authorName,
  onClose,
  onNotify
}: {
  uid: string;
  authorName: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<VideoCategory>("Studio");
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [externalUrl, setExternalUrl] = useState("");
  const [durationSec, setDurationSec] = useState(15);
  const [thumbnailBase64, setThumbnailBase64] = useState<string | null>(null);
  const [backgroundTrackId, setBackgroundTrackId] = useState<BackgroundMusicTrackId>("none");
  const [backgroundTrackVolume, setBackgroundTrackVolume] = useState<number>(
    DEFAULT_BACKGROUND_MUSIC_VOLUME
  );
  const [preparingFile, setPreparingFile] = useState(false);
  const [uploadStage, setUploadStage] = useState<"idle" | "uploading" | "saving">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoFile(file);
    setError(null);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, "").slice(0, 80));
    }
    if (isLikelyAudioFile(file) && category === "Studio") {
      setCategory("Music");
    }
    setPreparingFile(true);
    try {
      const meta = await extractWebVideoMetadata(file);
      setDurationSec(meta.durationSec);
      setThumbnailBase64(meta.thumbnailBase64);
    } finally {
      setPreparingFile(false);
    }
  };

  const handleClearFile = () => {
    setVideoFile(null);
    setThumbnailBase64(null);
    setDurationSec(15);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Please enter a title.");
      return;
    }
    const cleanExternalUrl = externalUrl.trim();
    if (!videoFile && !cleanExternalUrl) {
      setError("Select an audio/video file or provide a direct https:// stream URL.");
      return;
    }
    if (!videoFile && cleanExternalUrl && !/^https?:\/\//i.test(cleanExternalUrl)) {
      setError("Stream URL must start with https:// or http://.");
      return;
    }
    setError(null);
    setUploadStage("uploading");
    setProgress(0.01);
    try {
      await uploadAndPublishVideo({
        uid,
        authorName,
        title,
        description,
        category,
        videoFile,
        externalVideoUrl: videoFile ? undefined : cleanExternalUrl,
        thumbnailBase64,
        visibility,
        durationSec,
        backgroundTrackId: backgroundTrackId === "none" ? null : backgroundTrackId,
        backgroundTrackVolume: backgroundTrackId === "none" ? null : backgroundTrackVolume,
        onProgress: (stage, pct) => {
          setUploadStage(stage);
          setProgress(pct);
        }
      });
      backgroundMusicPlayer.stop();
      onNotify("Published to PulseCast.");
      onClose();
    } catch (err) {
      setUploadStage("idle");
      setProgress(0);
      setError(err instanceof Error ? err.message : "Upload failed. Check your connection and try again.");
    }
  };

  const isBusy = uploadStage !== "idle";
  const thumbPreview = toThumbnailDataUrl(thumbnailBase64);
  const exceedsBuiltInCloudLimit = Boolean(videoFile && videoFile.size > MAX_FIRESTORE_VIDEO_BYTES);

  return (
    <div className="modal-backdrop" onClick={() => !isBusy && onClose()}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2>Upload &amp; Publish Media</h2>
            <p style={{ margin: "4px 0 0", color: "var(--text-secondary)", fontSize: "0.86rem" }}>
              Publishes video or audio tracks to Cloud so everyone can play &amp; listen on Android &amp; Web.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close upload form"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label className="field-label">Video or Song File (MP4 / MP3 / M4A / WAV / WebM)</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,audio/*"
              className="input"
              disabled={isBusy}
              onChange={handleFileChange}
            />
            {videoFile && (
              <div
                style={{
                  marginTop: 8,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: "0.82rem",
                  color: "var(--accent-cyan)"
                }}
              >
                <span>
                  Selected: {videoFile.name} ({formatFileSize(videoFile.size)}
                  {preparingFile ? " · Reading preview…" : ` · ${formatDuration(durationSec)}`})
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={isBusy}
                  onClick={handleClearFile}
                >
                  <X size={14} />
                  Remove
                </button>
              </div>
            )}
            {exceedsBuiltInCloudLimit && (
              <div style={{ marginTop: 6, fontSize: "0.8rem", color: "#fcd34d" }}>
                This file is over 24 MB. Built-in cloud sync supports up to 24 MB if Firebase Storage is not enabled.
              </div>
            )}
            {thumbPreview && (
              <img
                src={thumbPreview}
                alt="Extracted thumbnail"
                style={{
                  marginTop: 10,
                  width: 180,
                  borderRadius: 12,
                  border: "1px solid var(--border-subtle)"
                }}
              />
            )}
          </div>

          {!videoFile && (
            <div>
              <label className="field-label">Or Direct Video Stream URL</label>
              <input
                className="input"
                placeholder="https://example.com/studio-clip.mp4"
                value={externalUrl}
                disabled={isBusy}
                onChange={(e) => setExternalUrl(e.target.value)}
              />
            </div>
          )}

          <div>
            <label className="field-label">Title</label>
            <input
              className="input"
              placeholder="Behind the scenes studio mix"
              value={title}
              disabled={isBusy}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label">Description</label>
            <textarea
              className="textarea"
              rows={3}
              placeholder="Tell viewers what this clip covers..."
              value={description}
              disabled={isBusy}
              maxLength={1000}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label className="field-label">Category</label>
              <select
                className="select"
                value={category}
                disabled={isBusy}
                onChange={(e) => setCategory(e.target.value as VideoCategory)}
              >
                {CATEGORIES.filter((c) => c !== "All").map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Visibility</label>
              <select
                className="select"
                value={visibility}
                disabled={isBusy}
                onChange={(e) => setVisibility(e.target.value as "public" | "private")}
              >
                <option value="public">Public (Visible in Feed)</option>
                <option value="private">Private Draft</option>
              </select>
            </div>
          </div>

          <BackgroundMusicSelector
            selectedTrackId={backgroundTrackId}
            volumePct={backgroundTrackVolume}
            onSelectTrack={setBackgroundTrackId}
            onChangeVolume={setBackgroundTrackVolume}
            disabled={isBusy}
          />

          {isBusy && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.84rem", marginBottom: 6 }}>
                <span>
                  {uploadStage === "uploading"
                    ? "Uploading media to Cloud..."
                    : "Saving metadata to Firestore..."}
                </span>
                <span>{Math.round(progress * 100)}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
            </div>
          )}

          {error && (
            <div style={{ color: "#fca5a5", fontSize: "0.86rem" }}>
              {error}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={isBusy}>
              <Upload size={16} />
              {isBusy ? "Publishing..." : "Publish Video"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
