import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { Download, Film, LogOut, MessageSquare, PhoneCall, Radio, ShieldCheck, UserCircle } from "lucide-react";
import { auth, hasWebFirebaseConfig } from "./firebase";
import { callAudio } from "./callAudio";
import {
  createCallSession,
  createChatThread,
  declineCallSession,
  ensureUserAndCreatorInitialized,
  getOrCreateWebDeviceId,
  joinCallSession,
  observeAdmins,
  observeAllCallSessionsForAdmin,
  observeAllCreatorsForAdmin,
  observeAllDevicesForAdmin,
  observeAllUsersForAdmin,
  observeAllVideosForAdmin,
  observeCallSessions,
  observeChats,
  observeCreators,
  observeIsAdminDoc,
  observeMyDevice,
  observeMyVideos,
  observePublicAppConfig,
  observePublicVideos,
  observeRemoteSessionsForTarget,
  observeUserAccount,
  registerOrHeartbeatWebDevice,
  sendMessage,
  setDeviceRemoteStudioReady,
  toTimestampMillis,
  updateUserActivity
} from "./repository";
import { AuthView } from "./components/AuthView";
import { FeedView } from "./components/FeedView";
import { ChatsView } from "./components/ChatsView";
import { CallsView } from "./components/CallsView";
import { ProfileView } from "./components/ProfileView";
import { IncomingCallModal } from "./components/IncomingCallModal";
import { CreatorProfileModal } from "./components/CreatorProfileModal";
import { TargetRemoteConsentModal } from "./components/RemoteDeviceStage";
import { UserAvatar } from "./components/UserAvatar";
import type {
  AdminRecord,
  CallSession,
  ChatThread,
  CreatorProfile,
  PublicAppConfig,
  PublishedVideo,
  RegisteredDevice,
  RemoteDeviceSession,
  UserAccount
} from "./types";

type TabId = "feed" | "chats" | "calls" | "profile" | "admin";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function getInitialTabFromUrl(): TabId {
  if (typeof window === "undefined") return "feed";
  const tabParam = new URLSearchParams(window.location.search).get("tab")?.toLowerCase();
  if (tabParam === "chats" || tabParam === "calls" || tabParam === "profile" || tabParam === "admin") {
    return tabParam;
  }
  return "feed";
}

const BOOTSTRAPPED_ADMIN_EMAIL = "rsk755734@gmail.com";
const CALL_RING_WINDOW_MS = 3 * 60 * 1000;
const AdminView = lazy(() =>
  import("./components/AdminView").then((mod) => ({ default: mod.AdminView }))
);

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!hasWebFirebaseConfig);
  const [activeTab, setActiveTab] = useState<TabId>(() => getInitialTabFromUrl());
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [account, setAccount] = useState<UserAccount | null>(null);
  const [creators, setCreators] = useState<CreatorProfile[]>([]);
  const [publicVideos, setPublicVideos] = useState<PublishedVideo[]>([]);
  const [myVideos, setMyVideos] = useState<PublishedVideo[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("chatId")?.trim() || null;
  });
  const [callSessions, setCallSessions] = useState<CallSession[]>([]);
  const [activeCall, setActiveCall] = useState<CallSession | null>(null);
  const [dismissedCallIds, setDismissedCallIds] = useState<Set<string>>(() => new Set());
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [selectedCreatorProfile, setSelectedCreatorProfile] = useState<CreatorProfile | null>(null);
  const [hasAdminDoc, setHasAdminDoc] = useState(false);
  const [adminVideos, setAdminVideos] = useState<PublishedVideo[]>([]);
  const [adminCreators, setAdminCreators] = useState<CreatorProfile[]>([]);
  const [adminCalls, setAdminCalls] = useState<CallSession[]>([]);
  const [adminDevices, setAdminDevices] = useState<RegisteredDevice[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserAccount[]>([]);
  const [adminsList, setAdminsList] = useState<AdminRecord[]>([]);
  const [myDevice, setMyDevice] = useState<RegisteredDevice | null>(null);
  const [publicAppConfig, setPublicAppConfig] = useState<PublicAppConfig | null>(null);
  const [targetRemoteSessions, setTargetRemoteSessions] = useState<RemoteDeviceSession[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<PublishedVideo | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const activeTabRef = useRef<TabId>(activeTab);
  const selectedChatIdRef = useRef<string | null>(selectedChatId);
  const chatsBaselineUidRef = useRef<string | null>(null);
  const seenChatSignaturesRef = useRef<Map<string, string>>(new Map());
  const messageNotificationsRef = useRef<Notification[]>([]);

  const currentDeviceId = useMemo(
    () => (user ? getOrCreateWebDeviceId(user.uid) : ""),
    [user?.uid]
  );

  const notify = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      notify("PulseCast installed as an app.");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  useEffect(() => {
    const uninstallGesture = callAudio.installGestureUnlock();
    const unsubBlocked = callAudio.subscribeBlocked(setAudioBlocked);
    return () => {
      uninstallGesture();
      unsubBlocked();
      callAudio.stopIncomingRingtone();
      callAudio.stopOutgoingRingback();
    };
  }, []);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserAndCreatorInitialized(
            nextUser.uid,
            nextUser.displayName || "PulseCast Creator",
            nextUser.email || "",
            nextUser.photoURL
          );
        } catch (err) {
          notify(err instanceof Error ? err.message : "Could not initialize creator profile.");
        }
      }
    });
  }, []);

  const isBootstrappedAdmin = Boolean(
    user?.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && user?.emailVerified
  );
  const isAdmin = hasAdminDoc || isBootstrappedAdmin;

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    selectedChatIdRef.current = selectedChatId;
  }, [selectedChatId]);

  useEffect(() => {
    if (!user || !currentDeviceId) {
      setAccount(null);
      setCreators([]);
      setPublicVideos([]);
      setMyVideos([]);
      setChats([]);
      setChatsLoaded(false);
      setSelectedChatId(null);
      chatsBaselineUidRef.current = null;
      seenChatSignaturesRef.current.clear();
      setCallSessions([]);
      setMyDevice(null);
      setTargetRemoteSessions([]);
      setHasAdminDoc(false);
      return;
    }

    const syncDevice = (online: boolean) => {
      void registerOrHeartbeatWebDevice({
        deviceId: currentDeviceId,
        uid: user.uid,
        ownerName: user.displayName || "PulseCast Creator",
        ownerEmail: user.email || "",
        isOnline: online
      }).catch(() => {});
    };
    syncDevice(document.visibilityState === "visible");

    const unsubs = [
      observeUserAccount(user.uid, setAccount, (e) => notify(e.message)),
      observeCreators(setCreators, (e) => notify(e.message)),
      observePublicVideos(setPublicVideos, (e) => notify(e.message)),
      observeMyVideos(user.uid, setMyVideos, (e) => notify(e.message)),
      observeChats(
        user.uid,
        (nextChats) => {
          setChats(nextChats);
          setChatsLoaded(true);
        },
        (e) => notify(e.message)
      ),
      observeCallSessions(user.uid, setCallSessions, (e) => notify(e.message)),
      observeMyDevice(currentDeviceId, setMyDevice),
      observePublicAppConfig(setPublicAppConfig),
      observeRemoteSessionsForTarget(user.uid, currentDeviceId, setTargetRemoteSessions),
      observeIsAdminDoc(user.uid, setHasAdminDoc)
    ];

    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void updateUserActivity(user.uid, true).catch(() => {});
        syncDevice(true);
      }
    }, 60_000);
    const onVisibilityChange = () => {
      const visible = document.visibilityState === "visible";
      void updateUserActivity(user.uid, visible).catch(() => {});
      syncDevice(visible);
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      unsubs.forEach((fn) => fn());
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [user?.uid, currentDeviceId]);

  useEffect(() => {
    if (!user || !isAdmin) {
      setAdminVideos([]);
      setAdminCreators([]);
      setAdminCalls([]);
      setAdminDevices([]);
      setAdminUsers([]);
      setAdminsList([]);
      if (activeTab === "admin") setActiveTab("feed");
      return;
    }

    const unsubs = [
      observeAllVideosForAdmin(setAdminVideos, (e) => notify(e.message)),
      observeAllCreatorsForAdmin(setAdminCreators, (e) => notify(e.message)),
      observeAllCallSessionsForAdmin(setAdminCalls, (e) => notify(e.message)),
      observeAllDevicesForAdmin(setAdminDevices, (e) => notify(e.message)),
      observeAllUsersForAdmin(setAdminUsers, (e) => notify(e.message)),
      observeAdmins(setAdminsList, (e) => notify(e.message))
    ];
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [user?.uid, isAdmin]);

  const handleActiveCallChange = (next: CallSession | null) => {
    if (!next && activeCall) {
      callAudio.stopIncomingRingtone();
      callAudio.stopOutgoingRingback();
      const closedId = activeCall.id;
      const closedCode = activeCall.roomCode || activeCall.id;
      setDismissedCallIds((prev) => {
        const updatedSet = new Set(prev);
        if (closedId) updatedSet.add(closedId);
        if (closedCode) updatedSet.add(closedCode);
        return updatedSet;
      });
    }
    setActiveCall(next);
  };

  // Keep activeCall synced with live Firestore call_sessions updates
  useEffect(() => {
    if (!activeCall) return;
    const updated = callSessions.find(
      (s) => s.id === activeCall.id || s.roomCode === activeCall.roomCode
    );
    if (!updated) return;
    if (updated.status === "ended") {
      handleActiveCallChange(null);
      notify(`Call ${updated.roomCode} ended.`);
      return;
    }
    setActiveCall(updated);
  }, [callSessions, activeCall?.id, activeCall?.roomCode]);

  // Deep-link ?videoId=... from shared links
  const handledDeepLinkVideoRef = useRef(false);
  useEffect(() => {
    if (handledDeepLinkVideoRef.current || typeof window === "undefined") return;
    const targetVideoId = new URLSearchParams(window.location.search).get("videoId")?.trim();
    if (!targetVideoId) {
      handledDeepLinkVideoRef.current = true;
      return;
    }
    const match =
      publicVideos.find((v) => v.id === targetVideoId) ||
      myVideos.find((v) => v.id === targetVideoId);
    if (match) {
      handledDeepLinkVideoRef.current = true;
      setSelectedVideo(match);
      setActiveTab("feed");
    }
  }, [publicVideos, myVideos]);

  const firstObservedRingingRef = useRef<Map<string, number>>(new Map());
  const serverClockOffsetRef = useRef<number>(0);

  const incomingCall = useMemo(() => {
    if (!user || activeCall) return null;
    const nowMs = Date.now();
    const accountServerMs =
      toTimestampMillis(account?.lastActiveAt) || toTimestampMillis(account?.updatedAt);
    if (accountServerMs > 0) {
      serverClockOffsetRef.current = accountServerMs - nowMs;
    }
    const effectiveNowMs = nowMs + serverClockOffsetRef.current;

    return (
      callSessions.find((s) => {
        if (s.status !== "ringing") return false;
        if (!s.hostId || s.hostId === user.uid) return false;
        if (!(s.participantIds || []).includes(user.uid)) return false;
        if (dismissedCallIds.has(s.id) || dismissedCallIds.has(s.roomCode)) return false;

        const key = s.roomCode || s.id;
        let firstSeen = firstObservedRingingRef.current.get(key);
        if (firstSeen === undefined) {
          firstSeen = nowMs;
          firstObservedRingingRef.current.set(key, firstSeen);
        }
        const isLocallyFresh = nowMs - firstSeen <= CALL_RING_WINDOW_MS;
        const refMs = toTimestampMillis(s.updatedAt) || toTimestampMillis(s.createdAt);
        if (refMs > 0 && effectiveNowMs - refMs > CALL_RING_WINDOW_MS) {
          return serverClockOffsetRef.current === 0 && isLocallyFresh && Math.abs(nowMs - refMs) <= 24 * 60 * 60 * 1000;
        }
        return true;
      }) || null
    );
  }, [user?.uid, activeCall, callSessions, dismissedCallIds, account?.lastActiveAt, account?.updatedAt]);

  const activeOrPendingRemoteSession = useMemo(() => {
    if (!user || !currentDeviceId) return null;
    if (myDevice?.remoteStudioReady === false) {
      return (
        targetRemoteSessions.find((s) => s.status === "active" && s.consentGranted) || null
      );
    }
    const nowMs = Date.now();
    return (
      targetRemoteSessions.find((s) => {
        if (s.status === "active" && s.consentGranted) return true;
        if (s.status !== "pending_approval") return false;
        const createdMs = toTimestampMillis(s.updatedAt) || toTimestampMillis(s.createdAt);
        return createdMs === 0 || nowMs - createdMs <= 5 * 60 * 1000;
      }) || null
    );
  }, [user?.uid, currentDeviceId, myDevice?.remoteStudioReady, targetRemoteSessions]);

  // Trigger incoming ringtone & background browser notification
  useEffect(() => {
    if (!incomingCall) {
      callAudio.stopIncomingRingtone();
      document.title = "PulseCast";
      return;
    }

    const roomKey = incomingCall.roomCode || incomingCall.id;
    const caller = incomingCall.hostName || "PulseCast Caller";
    const callLabel =
      incomingCall.callType === "audio"
        ? "Incoming Audio Call"
        : incomingCall.callType === "group"
        ? "Incoming Group Call"
        : "Incoming Video Call";

    document.title = `${caller} — ${callLabel} · PulseCast`;
    callAudio.startIncomingRingtone(roomKey);

    let systemNotification: Notification | null = null;
    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted" &&
      (document.visibilityState !== "visible" || !document.hasFocus())
    ) {
      try {
        systemNotification = new Notification(`${caller} (${callLabel})`, {
          body: `Room ${roomKey} · Click to open and Answer or Decline`,
          tag: `pulsecast-call-${roomKey}`,
          requireInteraction: true
        });
        systemNotification.onclick = () => {
          window.focus();
          setActiveTab("calls");
          systemNotification?.close();
        };
      } catch {
        // Ignore browsers blocking foreground Notification construction
      }
    }

    return () => {
      systemNotification?.close();
    };
  }, [incomingCall?.id, incomingCall?.roomCode, incomingCall?.hostName, incomingCall?.callType]);

  useEffect(() => {
    if (user && activeCall && activeCall.status === "ringing" && activeCall.hostId === user.uid) {
      callAudio.startOutgoingRingback(activeCall.roomCode || activeCall.id);
    } else {
      callAudio.stopOutgoingRingback();
    }
  }, [user?.uid, activeCall?.id, activeCall?.roomCode, activeCall?.status, activeCall?.hostId]);

  useEffect(() => {
    if (!user || !chatsLoaded) return;

    const signatureFor = (chat: ChatThread) => {
      const ts = toTimestampMillis(chat.lastMessageAt) || toTimestampMillis(chat.updatedAt) || 0;
      return `${chat.id}|${chat.lastMessageSenderId || ""}|${ts}|${chat.lastMessageText || ""}`;
    };

    if (chatsBaselineUidRef.current !== user.uid) {
      seenChatSignaturesRef.current.clear();
      chats.forEach((chat) => {
        seenChatSignaturesRef.current.set(chat.id, signatureFor(chat));
      });
      chatsBaselineUidRef.current = user.uid;
      return;
    }

    const alertsEnabled = account?.pushMessageAlerts !== false;
    const isWindowActive =
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      document.hasFocus();
    const openChatId = selectedChatIdRef.current ?? chats[0]?.id ?? null;

    chats.forEach((chat) => {
      const nextSig = signatureFor(chat);
      const prevSig = seenChatSignaturesRef.current.get(chat.id);
      seenChatSignaturesRef.current.set(chat.id, nextSig);
      if (prevSig === nextSig || !alertsEnabled) return;

      const senderId = (chat.lastMessageSenderId || "").trim();
      const preview = (chat.lastMessageText || "").trim();
      if (!senderId || senderId === user.uid || !preview || preview === "Thread started") {
        return;
      }

      const activelyViewingThread =
        isWindowActive && activeTabRef.current === "chats" && openChatId === chat.id;
      if (activelyViewingThread) return;

      const senderCreator = creators.find((c) => c.userId === senderId);
      const senderName =
        senderCreator?.displayName?.trim() ||
        (!chat.isGroup && chat.title?.trim()) ||
        "PulseCast Message";

      callAudio.playMessageTone();
      notify(`${senderName}: ${preview}`);

      if (
        typeof window !== "undefined" &&
        "Notification" in window &&
        Notification.permission === "granted"
      ) {
        try {
          const title =
            chat.isGroup && chat.title?.trim()
              ? `${senderName} · ${chat.title.trim()}`
              : senderName;
          const notif = new Notification(title, {
            body: preview,
            tag: `pulsecast-msg-${chat.id}`
          });
          notif.onclick = () => {
            window.focus();
            setActiveTab("chats");
            setSelectedChatId(chat.id);
            notif.close();
          };
          messageNotificationsRef.current.push(notif);
        } catch {
          // Ignore browsers blocking Notification construction in current context
        }
      }
    });
  }, [user?.uid, chatsLoaded, chats, account?.pushMessageAlerts, creators]);

  useEffect(() => {
    return () => {
      messageNotificationsRef.current.forEach((n) => {
        try {
          n.close();
        } catch {
          // Ignore
        }
      });
      messageNotificationsRef.current = [];
    };
  }, [user?.uid]);

  if (!authReady) {
    return (
      <div className="auth-page">
        <div style={{ color: "var(--text-secondary)" }}>Connecting to PulseCast...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthView />;
  }

  const currentCreator = creators.find((c) => c.userId === user.uid) || null;
  const resolvedName =
    currentCreator?.displayName || account?.displayName || user.displayName || "Creator";

  const handleSignOut = async () => {
    if (!auth) return;
    callAudio.stopIncomingRingtone();
    callAudio.stopOutgoingRingback();
    await updateUserActivity(user.uid, false).catch(() => {});
    if (currentDeviceId) {
      await registerOrHeartbeatWebDevice({
        deviceId: currentDeviceId,
        uid: user.uid,
        ownerName: resolvedName,
        ownerEmail: user.email || "",
        isOnline: false
      }).catch(() => {});
    }
    await signOut(auth);
  };

  const handleInstallPwa = async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    await installPromptEvent.userChoice.catch(() => null);
    setInstallPromptEvent(null);
  };

  const handleStartCall = async (
    callType: "audio" | "video" | "group",
    targetCreator?: CreatorProfile | null
  ) => {
    void callAudio.unlock();
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => {});
    }
    try {
      const invitedIds = targetCreator ? [targetCreator.userId] : [];
      const invitedNames = targetCreator ? [targetCreator.displayName] : [];
      const session = await createCallSession(
        user.uid,
        resolvedName,
        callType,
        invitedIds,
        invitedNames
      );
      setActiveCall(session);
      setActiveTab("calls");

      if (targetCreator) {
        const existingThread = chats.find((t) => {
          const ids = t.participantIds || [];
          return (
            !t.isGroup &&
            ids.length === 2 &&
            ids.includes(user.uid) &&
            ids.includes(targetCreator.userId)
          );
        });
        const chatId =
          existingThread?.id ||
          (await createChatThread({
            uid: user.uid,
            creatorName: resolvedName,
            title: targetCreator.displayName || `@${targetCreator.handle || "creator"}`,
            isGroup: false,
            participantIds: [targetCreator.userId],
            participantNames: [targetCreator.displayName || "Creator"]
          }));
        await sendMessage({
          chatId,
          uid: user.uid,
          senderName: resolvedName,
          participantIds: [user.uid, targetCreator.userId],
          messageType: "call_event",
          text: `Started ${(callType || "video").toUpperCase()} call · Room ${session.roomCode}`
        }).catch(() => {});
      }

      notify(
        targetCreator
          ? `Ringing ${targetCreator.displayName} (${session.roomCode})...`
          : `Call room ${session.roomCode} is live.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not start call.");
    }
  };

  const handleAnswerCall = async (session: CallSession) => {
    void callAudio.unlock();
    if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => {});
    }
    callAudio.stopIncomingRingtone();
    const code = session.roomCode || session.id;
    setDismissedCallIds((prev) => {
      const next = new Set(prev);
      next.add(session.id);
      next.add(code);
      return next;
    });
    setActiveCall(session);
    setActiveTab("calls");
    try {
      const joined = await joinCallSession(code, user.uid, resolvedName);
      setActiveCall(joined);
    } catch (err) {
      setActiveCall(null);
      notify(err instanceof Error ? err.message : "Call is no longer active.");
    }
  };

  const handleDeclineCall = async (session: CallSession) => {
    callAudio.stopIncomingRingtone();
    const code = session.roomCode || session.id;
    setDismissedCallIds((prev) => {
      const next = new Set(prev);
      next.add(session.id);
      next.add(code);
      return next;
    });
    if (activeCall && (activeCall.id === session.id || activeCall.roomCode === code)) {
      setActiveCall(null);
    }
    try {
      await declineCallSession(code);
      notify("Call declined.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not decline call.");
    }
  };

  const navItems: { id: TabId; label: string; icon: typeof Film }[] = [
    { id: "feed", label: "Feed", icon: Film },
    { id: "chats", label: "Chats", icon: MessageSquare },
    { id: "calls", label: "Calls", icon: PhoneCall },
    { id: "profile", label: "Profile", icon: UserCircle },
    ...(isAdmin ? [{ id: "admin" as TabId, label: "Admin", icon: ShieldCheck }] : [])
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="brand-header">
            <div className="brand-logo">
              <Radio size={20} />
            </div>
            <div>
              <div className="brand-name">PulseCast</div>
              <div className="brand-sub">Web Studio</div>
            </div>
          </div>

          <nav className="nav-list">
            {navItems.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`nav-item ${activeTab === id ? "active" : ""}`}
                onClick={() => setActiveTab(id)}
              >
                <Icon size={19} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="mini-user">
            <UserAvatar
              displayName={resolvedName}
              photoUrl={currentCreator?.photoUrl || account?.photoUrl || user.photoURL}
              avatarBase64={currentCreator?.avatarBase64 || account?.avatarBase64}
              isOnline={true}
              size={38}
            />
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: "0.88rem",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis"
                }}
              >
                {resolvedName}
              </div>
              <div style={{ fontSize: "0.74rem", color: "var(--text-secondary)" }}>
                @{currentCreator?.handle || "creator"}
              </div>
            </div>
          </div>
          {installPromptEvent && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ marginBottom: 8, width: "100%" }}
              onClick={handleInstallPwa}
            >
              <Download size={15} />
              Install App
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleSignOut}>
            <LogOut size={15} />
            Sign Out
          </button>
        </div>
      </aside>

      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <header className="mobile-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="brand-logo" style={{ width: 32, height: 32, borderRadius: 10 }}>
              <Radio size={16} />
            </div>
            <span className="brand-name" style={{ fontSize: "1.05rem" }}>
              PulseCast
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            {installPromptEvent && (
              <button type="button" className="btn btn-primary btn-sm" onClick={handleInstallPwa}>
                <Download size={15} />
                Install
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleSignOut}>
              <LogOut size={16} />
            </button>
          </div>
        </header>

        <main className="main-area">
          {activeTab === "feed" && (
            <FeedView
              uid={user.uid}
              authorName={resolvedName}
              videos={publicVideos}
              liveSessions={callSessions.filter((s) => s.status !== "ended")}
              selectedVideo={
                selectedVideo
                  ? publicVideos.find((v) => v.id === selectedVideo.id) ||
                    myVideos.find((v) => v.id === selectedVideo.id) ||
                    selectedVideo
                  : null
              }
              onSelectVideo={setSelectedVideo}
              onStartLiveStream={() => void handleStartCall("video")}
              onOpenLiveSession={(session) => {
                setActiveCall(session);
                setActiveTab("calls");
              }}
              showUploadModal={showUploadModal}
              onOpenUploadModal={setShowUploadModal}
              onNotify={notify}
            />
          )}

          {activeTab === "chats" && (
            <ChatsView
              uid={user.uid}
              creatorName={resolvedName}
              chats={chats}
              creators={creators}
              selectedChatId={selectedChatId}
              onSelectChatId={setSelectedChatId}
              onNotify={notify}
            />
          )}

          {activeTab === "calls" && (
            <CallsView
              uid={user.uid}
              userName={resolvedName}
              sessions={callSessions}
              creators={creators}
              activeCall={activeCall}
              publicAppConfig={publicAppConfig}
              onActiveCallChange={handleActiveCallChange}
              onStartCall={handleStartCall}
              onAnswerCall={handleAnswerCall}
              onDeclineCall={handleDeclineCall}
              onOpenCreatorProfile={setSelectedCreatorProfile}
              onNotify={notify}
            />
          )}

          {activeTab === "profile" && (
            <ProfileView
              uid={user.uid}
              email={user.email || ""}
              photoUrl={user.photoURL}
              fallbackDisplayName={user.displayName || "Creator"}
              account={account}
              creator={currentCreator}
              myDevice={myDevice}
              myVideos={myVideos}
              onWatchVideo={(video) => {
                setSelectedVideo(video);
                setActiveTab("feed");
              }}
              onOpenUpload={() => {
                setActiveTab("feed");
                setShowUploadModal(true);
              }}
              onToggleRemoteReady={(ready) => {
                if (!currentDeviceId) return;
                void setDeviceRemoteStudioReady(currentDeviceId, ready)
                  .then(() =>
                    notify(
                      ready
                        ? "Admin remote studio requests enabled for this browser."
                        : "Admin remote studio requests paused for this browser."
                    )
                  )
                  .catch((err) =>
                    notify(err instanceof Error ? err.message : "Could not update device setting.")
                  );
              }}
              onSignOut={handleSignOut}
              onNotify={notify}
            />
          )}

          {activeTab === "admin" && isAdmin && (
            <Suspense
              fallback={
                <div className="card" style={{ textAlign: "center", color: "var(--text-secondary)" }}>
                  Loading Admin Console...
                </div>
              }
            >
              <AdminView
                currentUserId={user.uid}
                currentUserName={resolvedName}
                currentUserEmail={user.email || ""}
                currentDeviceId={currentDeviceId}
                videos={adminVideos}
                creators={adminCreators}
                calls={adminCalls}
                devices={adminDevices}
                users={adminUsers}
                admins={adminsList}
                publicAppConfig={publicAppConfig}
                onNotify={notify}
              />
            </Suspense>
          )}
        </main>
      </div>

      {!activeCall && (
        <nav
          className="mobile-bottom-nav"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, 1fr)` }}
        >
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`mobile-nav-btn ${activeTab === id ? "active" : ""}`}
              onClick={() => setActiveTab(id)}
            >
              <Icon size={20} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}

      {incomingCall && (
        <IncomingCallModal
          session={incomingCall}
          callerProfile={creators.find((c) => c.userId === incomingCall.hostId) || null}
          audioBlocked={audioBlocked}
          onUnlockAudio={() => {
            void callAudio.unlock().then((ok) => {
              if (ok) {
                const key = incomingCall.roomCode || incomingCall.id;
                callAudio.stopIncomingRingtone();
                callAudio.startIncomingRingtone(key);
              }
            });
          }}
          onAnswer={() => void handleAnswerCall(incomingCall)}
          onDecline={() => void handleDeclineCall(incomingCall)}
        />
      )}

      {selectedCreatorProfile && (
        <CreatorProfileModal
          creator={selectedCreatorProfile}
          isCurrentUser={selectedCreatorProfile.userId === user.uid}
          videos={publicVideos.filter((v) => v.authorId === selectedCreatorProfile.userId)}
          onClose={() => setSelectedCreatorProfile(null)}
          onMessage={(creator) => {
            setSelectedCreatorProfile(null);
            const existing = chats.find((t) => {
              const ids = t.participantIds || [];
              return !t.isGroup && ids.length === 2 && ids.includes(user.uid) && ids.includes(creator.userId);
            });
            if (existing) {
              setSelectedChatId(existing.id);
            }
            setActiveTab("chats");
          }}
          onAudioCall={(creator) => {
            setSelectedCreatorProfile(null);
            void handleStartCall("audio", creator);
          }}
          onVideoCall={(creator) => {
            setSelectedCreatorProfile(null);
            void handleStartCall("video", creator);
          }}
          onWatchVideo={(video) => {
            setSelectedCreatorProfile(null);
            setSelectedVideo(video);
            setActiveTab("feed");
          }}
          onEditOwnProfile={() => {
            setSelectedCreatorProfile(null);
            setActiveTab("profile");
          }}
        />
      )}

      {activeOrPendingRemoteSession && (
        <TargetRemoteConsentModal
          session={activeOrPendingRemoteSession}
          userId={user.uid}
          publicAppConfig={publicAppConfig}
          onNotify={notify}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
export default App;
