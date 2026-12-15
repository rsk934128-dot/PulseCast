import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Check,
  Copy,
  Headphones,
  Image as ImageIcon,
  MessageSquare,
  Mic,
  Plus,
  Search,
  Send,
  SmilePlus,
  Sparkles,
  Square,
  Trash2,
  Users,
  X
} from "lucide-react";
import { callAudio } from "../callAudio";
import {
  blobToBase64,
  encodeImageFileToBase64,
  formatDuration,
  MAX_VOICE_NOTE_BASE64_LEN,
  MAX_VOICE_RECORDING_SEC,
  normalizeVoiceMimeType,
  pickSupportedVoiceMimeType,
  toThumbnailDataUrl
} from "../mediaUtils";
import { createChatThread, observeMessages, sendMessage, toggleMessageReaction } from "../repository";
import { CHAT_REACTION_EMOJIS, type ChatMessage, type ChatThread, type CreatorProfile } from "../types";
import {
  createLiveVoiceEffectSession,
  getVoiceEffectPreset,
  summarizeAppliedVoiceEffects,
  VOICE_EFFECT_PRESETS,
  type LiveVoiceEffectSession,
  type VoiceEffectId
} from "../voiceEffects";
import { buildCreatorLookup, matchesChatThreadQuery, resolveThreadParticipants } from "./chatSearch";
import { VoiceNotePlayer } from "./VoiceNotePlayer";

interface RecordedVoiceDraft {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  previewUrl: string;
  effectLabel: string;
}

interface ChatsViewProps {
  uid: string;
  creatorName: string;
  chats: ChatThread[];
  creators: CreatorProfile[];
  selectedChatId?: string | null;
  onSelectChatId?: (chatId: string | null) => void;
  onNotify: (msg: string) => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below when Clipboard API is restricted
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ChatsView({
  uid,
  creatorName,
  chats,
  creators,
  selectedChatId: controlledSelectedChatId,
  onSelectChatId,
  onNotify
}: ChatsViewProps) {
  const [search, setSearch] = useState("");
  const [internalSelectedChatId, setInternalSelectedChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [showNewModal, setShowNewModal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);
  const [brokenImageIds, setBrokenImageIds] = useState<Record<string, boolean>>({});
  const [activeVoiceId, setActiveVoiceId] = useState<string | null>(null);
  const [openReactionMsgId, setOpenReactionMsgId] = useState<string | null>(null);
  const [reactingBusyKey, setReactingBusyKey] = useState<string | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
  const [recordedVoice, setRecordedVoice] = useState<RecordedVoiceDraft | null>(null);
  const [selectedVoiceEffect, setSelectedVoiceEffect] = useState<VoiceEffectId>("natural");
  const [showVoiceFxBar, setShowVoiceFxBar] = useState(false);
  const [monitorVoiceFx, setMonitorVoiceFx] = useState(false);
  const [voiceInputLevel, setVoiceInputLevel] = useState(0);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
  );
  const endRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const voiceSessionRef = useRef<LiveVoiceEffectSession | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const levelTimerRef = useRef<number | null>(null);
  const recordStartMsRef = useRef<number>(0);
  const recordedEffectsRef = useRef<VoiceEffectId[]>([]);
  const stopActionRef = useRef<"preview" | "send" | "discard">("preview");

  const effectiveSelectedChatId =
    controlledSelectedChatId !== undefined ? controlledSelectedChatId : internalSelectedChatId;

  const stopMicResources = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (levelTimerRef.current !== null) {
      window.clearInterval(levelTimerRef.current);
      levelTimerRef.current = null;
    }
    setVoiceInputLevel(0);
    if (voiceSessionRef.current) {
      voiceSessionRef.current.dispose();
      voiceSessionRef.current = null;
    }
    const stream = mediaStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  const clearRecordedVoice = () => {
    setRecordedVoice((prev) => {
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });
    setActiveVoiceId((prev) => (prev === "voice_draft_preview" ? null : prev));
  };

  const cancelVoiceRecording = () => {
    stopActionRef.current = "discard";
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      try {
        mr.stop();
      } catch {
        stopMicResources();
      }
    } else {
      stopMicResources();
    }
    voiceChunksRef.current = [];
    setIsRecordingVoice(false);
    setRecordingElapsedSec(0);
    clearRecordedVoice();
  };

  const selectChat = (chatId: string | null) => {
    void callAudio.unlock();
    if (onSelectChatId) {
      onSelectChatId(chatId);
    } else {
      setInternalSelectedChatId(chatId);
    }
  };

  const requestChatAlertsPermission = () => {
    void callAudio.unlock();
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission === "default") {
      void Notification.requestPermission()
        .then((perm) => {
          setNotifPermission(perm);
          if (perm === "granted") {
            onNotify("Message sound & browser notifications enabled.");
          }
        })
        .catch(() => {});
    }
  };

  const activeChat = chats.find((c) => c.id === effectiveSelectedChatId) || chats[0] || null;

  useEffect(() => {
    cancelVoiceRecording();
    setActiveVoiceId(null);
    setOpenReactionMsgId(null);
    if (!activeChat) {
      setMessages([]);
      return;
    }
    return observeMessages(activeChat.id, uid, setMessages);
  }, [activeChat?.id, uid]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      stopActionRef.current = "discard";
      const mr = mediaRecorderRef.current;
      if (mr && mr.state !== "inactive") {
        try {
          mr.stop();
        } catch {
          // ignore
        }
      }
      stopMicResources();
      setRecordedVoice((prev) => {
        if (prev?.previewUrl) {
          URL.revokeObjectURL(prev.previewUrl);
        }
        return null;
      });
    };
  }, []);

  const creatorsById = buildCreatorLookup(creators);

  const filteredChats = chats.filter((chat) =>
    matchesChatThreadQuery(chat, search, creatorsById)
  );

  const sendVoiceBlob = async (
    blob: Blob,
    mimeType: string,
    durationSec: number,
    effectLabel = ""
  ) => {
    if (!activeChat) return;
    if (blob.size <= 0) {
      onNotify("Recorded voice note was empty. Please try again.");
      return;
    }
    setSending(true);
    try {
      const voiceBase64 = await blobToBase64(blob);
      if (voiceBase64.length > MAX_VOICE_NOTE_BASE64_LEN) {
        onNotify("Voice note exceeds the size limit. Please keep voice notes under 2 minutes.");
        return;
      }
      await sendMessage({
        chatId: activeChat.id,
        uid,
        senderName: creatorName,
        participantIds: activeChat.participantIds || [],
        messageType: "voice",
        text: effectLabel,
        voiceDurationSec: Math.max(1, durationSec),
        voiceBase64,
        voiceMimeType: normalizeVoiceMimeType(mimeType)
      });
      clearRecordedVoice();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to send voice note.");
    } finally {
      setSending(false);
    }
  };

  const handleSelectVoiceEffect = (effectId: VoiceEffectId) => {
    setSelectedVoiceEffect(effectId);
    if (isRecordingVoice && voiceSessionRef.current) {
      voiceSessionRef.current.setEffect(effectId);
      recordedEffectsRef.current.push(effectId);
    }
  };

  const handleToggleVoiceMonitor = () => {
    setMonitorVoiceFx((prev) => {
      const next = !prev;
      voiceSessionRef.current?.setMonitorEnabled(next);
      return next;
    });
  };

  const handleStartVoiceRecording = async () => {
    if (!activeChat || sending || isRecordingVoice) return;
    requestChatAlertsPermission();
    setActiveVoiceId(null);
    clearRecordedVoice();

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      onNotify("Browser microphone recording is not supported on this device.");
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        onNotify("Microphone permission denied. Please allow microphone access to record voice notes.");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        onNotify("No microphone was detected on this device.");
      } else {
        onNotify("Could not access microphone for voice recording.");
      }
      return;
    }

    let liveSession: LiveVoiceEffectSession | null = null;
    try {
      liveSession = await createLiveVoiceEffectSession(
        stream,
        selectedVoiceEffect,
        monitorVoiceFx
      );
    } catch {
      if (selectedVoiceEffect !== "natural") {
        onNotify("Real-time audio effects are unavailable in this browser; recording clean microphone audio.");
      }
      liveSession = null;
    }

    const captureStream = liveSession ? liveSession.outputStream : stream;
    const preferredMime = pickSupportedVoiceMimeType();
    let recorder: MediaRecorder;
    try {
      const options: MediaRecorderOptions = { audioBitsPerSecond: 24000 };
      if (preferredMime) options.mimeType = preferredMime;
      recorder = new MediaRecorder(captureStream, options);
    } catch {
      try {
        recorder = preferredMime
          ? new MediaRecorder(captureStream, { mimeType: preferredMime })
          : new MediaRecorder(captureStream);
      } catch {
        liveSession?.dispose();
        stream.getTracks().forEach((t) => t.stop());
        onNotify("Could not initialize audio recorder in this browser.");
        return;
      }
    }

    mediaStreamRef.current = stream;
    voiceSessionRef.current = liveSession;
    mediaRecorderRef.current = recorder;
    voiceChunksRef.current = [];
    recordedEffectsRef.current = [liveSession ? selectedVoiceEffect : "natural"];
    stopActionRef.current = "preview";
    recordStartMsRef.current = Date.now();
    setRecordingElapsedSec(0);
    setVoiceInputLevel(0);
    setIsRecordingVoice(true);

    if (liveSession) {
      levelTimerRef.current = window.setInterval(() => {
        setVoiceInputLevel(liveSession?.getInputLevel() || 0);
      }, 70);
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        voiceChunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      stopMicResources();
      setIsRecordingVoice(false);
      setRecordingElapsedSec(0);
      onNotify("Microphone recording encountered an error.");
    };

    recorder.onstop = () => {
      const action = stopActionRef.current;
      const chunks = voiceChunksRef.current.slice();
      const recordedMime = normalizeVoiceMimeType(recorder.mimeType || preferredMime);
      const elapsedSec = Math.max(
        1,
        Math.min(MAX_VOICE_RECORDING_SEC, Math.round((Date.now() - recordStartMsRef.current) / 1000))
      );
      const effectLabel = summarizeAppliedVoiceEffects(recordedEffectsRef.current);

      stopMicResources();
      voiceChunksRef.current = [];
      recordedEffectsRef.current = [];
      setIsRecordingVoice(false);
      setRecordingElapsedSec(0);

      if (action === "discard" || chunks.length === 0) {
        return;
      }

      const blob = new Blob(chunks, { type: recordedMime });
      if (action === "send") {
        void sendVoiceBlob(blob, recordedMime, elapsedSec, effectLabel);
      } else {
        const previewUrl = URL.createObjectURL(blob);
        setRecordedVoice({
          blob,
          mimeType: recordedMime,
          durationSec: elapsedSec,
          previewUrl,
          effectLabel
        });
      }
    };

    recorder.start(250);
    recordTimerRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartMsRef.current) / 1000);
      setRecordingElapsedSec(elapsed);
      if (elapsed >= MAX_VOICE_RECORDING_SEC) {
        stopActionRef.current = "preview";
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
          try {
            mediaRecorderRef.current.stop();
          } catch {
            // ignore
          }
        }
        onNotify("Reached maximum 2-minute voice note length. Review and press Send.");
      }
    }, 250);
  };

  const handleStopVoiceRecording = (mode: "preview" | "send") => {
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state === "inactive") {
      cancelVoiceRecording();
      return;
    }
    stopActionRef.current = mode;
    try {
      if (typeof mr.requestData === "function") {
        mr.requestData();
      }
      mr.stop();
    } catch {
      cancelVoiceRecording();
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChat) return;
    if (recordedVoice) {
      await sendVoiceBlob(
        recordedVoice.blob,
        recordedVoice.mimeType,
        recordedVoice.durationSec,
        recordedVoice.effectLabel
      );
      return;
    }
    if (!draft.trim()) return;
    requestChatAlertsPermission();
    setSending(true);
    try {
      await sendMessage({
        chatId: activeChat.id,
        uid,
        senderName: creatorName,
        participantIds: activeChat.participantIds || [],
        text: draft
      });
      setDraft("");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSending(false);
    }
  };

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeChat) return;

    setSending(true);
    try {
      const encoded = await encodeImageFileToBase64(file);
      if (!encoded) {
        onNotify("Could not prepare this photo. Please try a smaller image.");
        return;
      }
      const caption = draft.trim() || "Shared photo";
      await sendMessage({
        chatId: activeChat.id,
        uid,
        senderName: creatorName,
        participantIds: activeChat.participantIds || [],
        messageType: "image",
        text: caption,
        imageBase64: encoded
      });
      if (draft.trim()) {
        setDraft("");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to send photo.");
    } finally {
      setSending(false);
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    const value = (msg.text || "").trim();
    if (!value) return;
    const ok = await copyTextToClipboard(value);
    if (!ok) {
      onNotify("Could not copy message automatically. Select the text to copy.");
      return;
    }
    setCopiedId(msg.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId((prev) => (prev === msg.id ? null : prev));
    }, 1800);
    onNotify("Message copied.");
  };

  const handleToggleReaction = async (msg: ChatMessage, emoji: string) => {
    if (!activeChat) return;
    const busyKey = `${msg.id}_${emoji}`;
    if (reactingBusyKey === busyKey) return;
    setOpenReactionMsgId(null);
    setReactingBusyKey(busyKey);
    try {
      await toggleMessageReaction({
        chatId: activeChat.id,
        messageId: msg.id,
        uid,
        emoji
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update reaction.");
    } finally {
      setReactingBusyKey((prev) => (prev === busyKey ? null : prev));
    }
  };

  const resolveReactorLabel = (reactorId: string) => {
    if (reactorId === uid) return "You";
    const found = creators.find((c) => c.userId === reactorId);
    return found?.displayName || "Participant";
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Recent Messages</h1>
          <p className="page-subtitle">
            Real-time 1-on-1 and group conversations synced with PulseCast Android.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {notifPermission === "default" && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={requestChatAlertsPermission}
            >
              <Bell size={16} />
              Enable Alerts
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              requestChatAlertsPermission();
              setShowNewModal(true);
            }}
          >
            <Plus size={18} />
            New Chat
          </button>
        </div>
      </div>

      <div className="chats-layout">
        <section className="chat-list-panel">
          <div style={{ padding: 14, borderBottom: "1px solid var(--border-subtle)" }}>
            <div className="chat-search-wrap">
              <Search size={16} className="chat-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="input chat-search-input"
                placeholder="Search by participant or title..."
                aria-label="Search chat threads by participant name or title"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search.length > 0 && (
                <button
                  type="button"
                  className="chat-search-clear"
                  onClick={() => setSearch("")}
                  aria-label="Clear chat search"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="chat-list-scroll">
            {filteredChats.length === 0 ? (
              <div style={{ padding: 24, textAlign: "center", color: "var(--text-secondary)" }}>
                <MessageSquare size={26} style={{ marginBottom: 8 }} />
                {chats.length > 0 && search.trim().length > 0 ? (
                  <>
                    <div>No chat threads match "{search.trim()}".</div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ marginTop: 10 }}
                      onClick={() => setSearch("")}
                    >
                      Clear Search
                    </button>
                  </>
                ) : (
                  <div>No conversations yet. Start a chat with a creator.</div>
                )}
              </div>
            ) : (
              filteredChats.map((chat) => {
                const participants = resolveThreadParticipants(chat, uid, creatorsById);
                const participantsLine = participants.join(", ");
                return (
                  <button
                    key={chat.id}
                    type="button"
                    className={`chat-row ${activeChat?.id === chat.id ? "active" : ""}`}
                    onClick={() => selectChat(chat.id)}
                  >
                    <div className="avatar">
                      {chat.isGroup ? <Users size={18} /> : (chat.title || "C").charAt(0).toUpperCase()}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: "0.94rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {chat.title || "Studio Thread"}
                      </div>
                      {participantsLine && (
                        <div style={{ color: "var(--text-muted)", fontSize: "0.74rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 1 }}>
                          {participantsLine}
                        </div>
                      )}
                      <div style={{ color: "var(--text-secondary)", fontSize: "0.8rem", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginTop: 2 }}>
                        {chat.lastMessageText || ""}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="chat-thread-panel">
          {!activeChat ? (
            <div className="empty-state" style={{ margin: "auto", border: "none" }}>
              <MessageSquare size={32} style={{ color: "var(--accent-cyan)", marginBottom: 8 }} />
              <h3>Select or start a conversation</h3>
              <p>Messages sync instantly across your phone and browser.</p>
            </div>
          ) : (
            <>
              <div
                style={{
                  padding: "16px 20px",
                  borderBottom: "1px solid var(--border-subtle)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between"
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: "1.05rem" }}>{activeChat.title || "Studio Thread"}</div>
                  <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                    {(activeChat.participantIds || []).length} participants
                  </div>
                </div>
                <span className="badge">{activeChat.isGroup ? "Group" : "Direct"}</span>
              </div>

              <div className="messages-scroll">
                {messages.length === 0 ? (
                  <div style={{ textAlign: "center", color: "var(--text-muted)", margin: "auto" }}>
                    Say hello to start this thread!
                  </div>
                ) : (
                  messages.map((msg) => {
                    const mine = msg.senderId === uid;
                    const imageUrl = !brokenImageIds[msg.id] ? toThumbnailDataUrl(msg.imageBase64) : null;
                    const isImageMsg = msg.messageType === "image" || Boolean(msg.imageBase64?.trim());
                    const hasText = Boolean((msg.text || "").trim());
                    const isCopied = copiedId === msg.id;
                    const isCallEvent = msg.messageType === "call_event";
                    const pickerOpen = openReactionMsgId === msg.id;
                    const reactionEntries = CHAT_REACTION_EMOJIS.map((emoji) => {
                      const rawList = msg.reactions?.[emoji];
                      const userIds = Array.isArray(rawList)
                        ? Array.from(new Set(rawList.filter((v): v is string => typeof v === "string" && v.trim().length > 0)))
                        : [];
                      return {
                        emoji,
                        userIds,
                        count: userIds.length,
                        reactedByMe: userIds.includes(uid)
                      };
                    }).filter((entry) => entry.count > 0);

                    return (
                      <div key={msg.id} className={`msg-bubble ${mine ? "mine" : ""}`}>
                        {!mine && <div className="msg-sender">{msg.senderName}</div>}

                        {imageUrl ? (
                          <button
                            type="button"
                            className="msg-image-btn"
                            onClick={() => setPreviewPhotoUrl(imageUrl)}
                            title="View full photo"
                            aria-label="View full photo"
                          >
                            <img
                              src={imageUrl}
                              alt={msg.text || "Shared photo"}
                              className="msg-image"
                              onError={() =>
                                setBrokenImageIds((prev) => ({ ...prev, [msg.id]: true }))
                              }
                            />
                          </button>
                        ) : isImageMsg ? (
                          <div className="msg-photo-fallback">Photo unavailable</div>
                        ) : null}

                        {msg.messageType === "voice" && (
                          <VoiceNotePlayer
                            id={msg.id}
                            voiceBase64={msg.voiceBase64}
                            voiceMimeType={msg.voiceMimeType}
                            durationSec={msg.voiceDurationSec}
                            activePlayingId={activeVoiceId}
                            onRequestPlay={setActiveVoiceId}
                            onPlaybackEnded={(endedId) =>
                              setActiveVoiceId((prev) => (prev === endedId ? null : prev))
                            }
                            onError={onNotify}
                          />
                        )}

                        {hasText &&
                          (msg.messageType === "voice" && msg.text.startsWith("Voice FX:") ? (
                            <div className="msg-voice-fx-badge">
                              <Sparkles size={11} />
                              <span>{msg.text}</span>
                            </div>
                          ) : (
                            <div className="msg-text">{msg.text}</div>
                          ))}

                        {reactionEntries.length > 0 && (
                          <div className="msg-reaction-bar" aria-label="Message reactions">
                            {reactionEntries.map((entry) => {
                              const tooltip = entry.userIds.map(resolveReactorLabel).join(", ");
                              return (
                                <button
                                  key={entry.emoji}
                                  type="button"
                                  className={`msg-reaction-chip ${entry.reactedByMe ? "active" : ""}`}
                                  onClick={() => void handleToggleReaction(msg, entry.emoji)}
                                  disabled={reactingBusyKey === `${msg.id}_${entry.emoji}`}
                                  title={tooltip}
                                  aria-label={`Toggle ${entry.emoji} reaction (${entry.count})`}
                                  aria-pressed={entry.reactedByMe}
                                >
                                  <span>{entry.emoji}</span>
                                  <span className="msg-reaction-count">{entry.count}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {pickerOpen && !isCallEvent && (
                          <div className="msg-reaction-picker" role="toolbar" aria-label="Choose emoji reaction">
                            {CHAT_REACTION_EMOJIS.map((emoji) => {
                              const alreadyReacted = Boolean(
                                msg.reactions?.[emoji]?.includes(uid)
                              );
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  className={`msg-reaction-option ${alreadyReacted ? "active" : ""}`}
                                  onClick={() => void handleToggleReaction(msg, emoji)}
                                  aria-label={`React with ${emoji}`}
                                  title={`React with ${emoji}`}
                                >
                                  {emoji}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {(!isCallEvent || hasText) && (
                          <div className="msg-bubble-footer">
                            {!isCallEvent && (
                              <button
                                type="button"
                                className={`msg-copy-btn msg-react-btn ${pickerOpen ? "active" : ""}`}
                                onClick={() =>
                                  setOpenReactionMsgId((prev) => (prev === msg.id ? null : msg.id))
                                }
                                title="React with emoji"
                                aria-label="React with emoji"
                                aria-expanded={pickerOpen}
                              >
                                <SmilePlus size={12} />
                                <span>React</span>
                              </button>
                            )}
                            {hasText && (
                              <button
                                type="button"
                                className={`msg-copy-btn ${isCopied ? "copied" : ""}`}
                                onClick={() => handleCopyMessage(msg)}
                                title="Copy message"
                                aria-label="Copy message"
                              >
                                {isCopied ? <Check size={12} /> : <Copy size={12} />}
                                <span>{isCopied ? "Copied" : "Copy"}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {showVoiceFxBar && !isRecordingVoice && !recordedVoice && (
                <div className="voice-fx-tray" role="region" aria-label="Voice effect filters">
                  <div className="voice-fx-tray-header">
                    <span className="voice-fx-tray-title">
                      <Sparkles size={13} />
                      Voice Filter: {getVoiceEffectPreset(selectedVoiceEffect).label}
                    </span>
                    <button
                      type="button"
                      className={`voice-fx-monitor-btn ${monitorVoiceFx ? "active" : ""}`}
                      onClick={handleToggleVoiceMonitor}
                      aria-pressed={monitorVoiceFx}
                      title="Hear filtered mic live while recording (use headphones to avoid echo)"
                    >
                      <Headphones size={13} />
                      <span>{monitorVoiceFx ? "Monitor On" : "Monitor Off"}</span>
                    </button>
                  </div>
                  <div className="voice-fx-pills" role="radiogroup" aria-label="Choose voice distortion filter">
                    {VOICE_EFFECT_PRESETS.map((preset) => {
                      const active = selectedVoiceEffect === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={`voice-fx-pill ${active ? "active" : ""}`}
                          onClick={() => handleSelectVoiceEffect(preset.id)}
                          title={preset.shortHint}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <form onSubmit={handleSend} className="chat-composer">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={handlePickPhoto}
                />

                {isRecordingVoice ? (
                  <div className="voice-recording-bar" role="status" aria-live="polite">
                    <div className="voice-recording-top">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={cancelVoiceRecording}
                        disabled={sending}
                        aria-label="Discard voice recording"
                        title="Discard recording"
                      >
                        <Trash2 size={15} />
                        Cancel
                      </button>

                      <div className="voice-recording-status">
                        <span className="voice-rec-dot" aria-hidden="true" />
                        <span>
                          {formatDuration(recordingElapsedSec)} / {formatDuration(MAX_VOICE_RECORDING_SEC)}
                        </span>
                        <div className="voice-level-meter" aria-hidden="true">
                          {[0.18, 0.34, 0.5, 0.66, 0.82, 0.94].map((threshold, idx) => {
                            const activeBar = voiceInputLevel >= threshold * 0.65;
                            const scale = activeBar
                              ? Math.min(1, 0.38 + voiceInputLevel * 0.75)
                              : 0.22;
                            return (
                              <span
                                key={idx}
                                className={`voice-level-bar ${activeBar ? "lit" : ""}`}
                                style={{ transform: `scaleY(${scale.toFixed(2)})` }}
                              />
                            );
                          })}
                        </div>
                      </div>

                      <div className="voice-recording-actions">
                        <button
                          type="button"
                          className={`voice-fx-monitor-btn ${monitorVoiceFx ? "active" : ""}`}
                          onClick={handleToggleVoiceMonitor}
                          aria-pressed={monitorVoiceFx}
                          aria-label={monitorVoiceFx ? "Disable live mic monitor" : "Enable live mic monitor"}
                          title="Toggle live monitor (use headphones)"
                        >
                          <Headphones size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleStopVoiceRecording("preview")}
                          disabled={sending}
                          aria-label="Stop and preview voice note"
                          title="Stop and preview"
                        >
                          <Square size={14} />
                          Stop
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleStopVoiceRecording("send")}
                          disabled={sending}
                          aria-label="Send voice note"
                          title="Send voice note"
                        >
                          <Send size={14} />
                          Send
                        </button>
                      </div>
                    </div>

                    <div
                      className="voice-fx-pills live"
                      role="radiogroup"
                      aria-label="Live voice distortion filter"
                    >
                      {VOICE_EFFECT_PRESETS.map((preset) => {
                        const active = selectedVoiceEffect === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`voice-fx-pill ${active ? "active" : ""}`}
                            onClick={() => handleSelectVoiceEffect(preset.id)}
                            title={`${preset.label}: ${preset.shortHint}`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : recordedVoice ? (
                  <div className="voice-draft-bar">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={clearRecordedVoice}
                      disabled={sending}
                      aria-label="Discard recorded voice note"
                      title="Discard voice note"
                    >
                      <Trash2 size={15} />
                    </button>
                    {recordedVoice.effectLabel && (
                      <span className="voice-draft-fx-chip">
                        <Sparkles size={12} />
                        {recordedVoice.effectLabel.replace(/^Voice FX:\s*/, "")}
                      </span>
                    )}
                    <div className="voice-draft-player-wrap">
                      <VoiceNotePlayer
                        id="voice_draft_preview"
                        objectUrl={recordedVoice.previewUrl}
                        durationSec={recordedVoice.durationSec}
                        activePlayingId={activeVoiceId}
                        onRequestPlay={setActiveVoiceId}
                        onPlaybackEnded={(endedId) =>
                          setActiveVoiceId((prev) => (prev === endedId ? null : prev))
                        }
                        onError={onNotify}
                        compact
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={sending}
                      aria-label="Send recorded voice note"
                    >
                      <Send size={16} />
                      {sending ? "Sending..." : "Send Voice"}
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={sending}
                      onClick={() => photoInputRef.current?.click()}
                      title="Send photo"
                      aria-label="Send photo"
                    >
                      <ImageIcon size={17} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={sending}
                      onClick={() => void handleStartVoiceRecording()}
                      title={`Record voice note (${getVoiceEffectPreset(selectedVoiceEffect).label})`}
                      aria-label="Record voice note"
                    >
                      <Mic size={17} />
                    </button>
                    <button
                      type="button"
                      className={`btn btn-secondary voice-fx-toggle-btn ${
                        selectedVoiceEffect !== "natural" || showVoiceFxBar ? "active" : ""
                      }`}
                      disabled={sending}
                      onClick={() => setShowVoiceFxBar((prev) => !prev)}
                      aria-expanded={showVoiceFxBar}
                      aria-label="Voice distortion filters"
                      title="Choose real-time voice distortion filter"
                    >
                      <Sparkles size={15} />
                      <span>
                        {selectedVoiceEffect === "natural"
                          ? "FX"
                          : getVoiceEffectPreset(selectedVoiceEffect).label}
                      </span>
                    </button>
                    <input
                      className="input"
                      placeholder="Write a message..."
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      maxLength={2000}
                    />
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={sending || !draft.trim()}
                    >
                      <Send size={16} />
                      Send
                    </button>
                  </>
                )}
              </form>
            </>
          )}
        </section>
      </div>

      {previewPhotoUrl && (
        <div
          className="photo-lightbox-backdrop"
          onClick={() => setPreviewPhotoUrl(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Shared photo preview"
        >
          <div className="photo-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="btn btn-secondary photo-lightbox-close"
              onClick={() => setPreviewPhotoUrl(null)}
              aria-label="Close photo"
            >
              <X size={18} />
            </button>
            <img src={previewPhotoUrl} alt="Shared photo full view" className="photo-lightbox-img" />
          </div>
        </div>
      )}

      {showNewModal && (
        <NewChatModal
          uid={uid}
          creatorName={creatorName}
          creators={creators.filter((c) => c.userId !== uid)}
          onClose={() => setShowNewModal(false)}
          onCreated={(id) => {
            selectChat(id);
            setShowNewModal(false);
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}

function NewChatModal({
  uid,
  creatorName,
  creators,
  onClose,
  onCreated,
  onNotify
}: {
  uid: string;
  creatorName: string;
  creators: CreatorProfile[];
  onClose: () => void;
  onCreated: (chatId: string) => void;
  onNotify: (msg: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const toggleCreator = (userId: string) => {
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const picked = creators.filter((c) => selectedIds.includes(c.userId));
    const resolvedTitle =
      title.trim() ||
      (picked.length === 1 ? picked[0].displayName : picked.length > 1 ? "Studio Group" : "Creator Notes");

    setCreating(true);
    try {
      const id = await createChatThread({
        uid,
        creatorName,
        title: resolvedTitle,
        isGroup: picked.length > 1,
        participantIds: picked.map((p) => p.userId),
        participantNames: picked.map((p) => p.displayName)
      });
      onCreated(id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to create conversation.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Start Conversation</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label className="field-label">Thread Title (optional)</label>
            <input
              className="input"
              placeholder="Podcast Episode #12"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label">Select Creators ({selectedIds.length} selected)</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 220, overflowY: "auto" }}>
              {creators.length === 0 ? (
                <div style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
                  No other discoverable creators signed in yet. You can still start a personal Studio Notes thread.
                </div>
              ) : (
                creators.map((c) => {
                  const checked = selectedIds.includes(c.userId);
                  return (
                    <button
                      key={c.userId}
                      type="button"
                      className={`chat-row ${checked ? "active" : ""}`}
                      onClick={() => toggleCreator(c.userId)}
                    >
                      <div className="avatar">{c.displayName.charAt(0).toUpperCase()}</div>
                      <div style={{ textAlign: "left" }}>
                        <div style={{ fontWeight: 600 }}>{c.displayName}</div>
                        <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                          @{c.handle}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? "Creating..." : "Create Thread"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
