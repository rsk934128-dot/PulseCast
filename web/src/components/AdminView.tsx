import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Film,
  Globe,
  MonitorSmartphone,
  PhoneOff,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  Video,
  Wrench,
  X
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import {
  adminDeleteCallSession,
  adminGrantRole,
  adminRequestRemoteDeviceSession,
  adminRevokeRole,
  adminSavePublicAppConfig,
  adminUpdateCreatorModeration,
  adminUpdateVideoVisibility,
  deleteVideo,
  endCallSession,
  resolveIsDeviceOnline
} from "../repository";
import { formatDuration, toThumbnailDataUrl } from "../mediaUtils";
import {
  TURN_RELAY_PRESETS,
  buildIceConfiguration,
  evaluateTurnReadiness,
  isRelayUrl,
  parseTurnUrlsInput
} from "../webrtcConfig";
import {
  analyzeIceConnectionTroubleshooting,
  appendTcpTlsFallbackUrls,
  fixMalformedIceUrls,
  type TroubleshootingActionType
} from "../iceTroubleshooting";
import {
  createIdleStunTurnProbeResult,
  runLiveStunTurnProbe,
  type StunTurnProbeResult
} from "../stunTurnProbe";
import { StunTurnProbePanel } from "./NetworkDiagnosticGauge";
import { AdminRemoteMonitorCard } from "./RemoteDeviceStage";
import type {
  AdminRecord,
  CallSession,
  CreatorProfile,
  PublicAppConfig,
  PublishedVideo,
  RegisteredDevice,
  UserAccount
} from "../types";

type AdminSection = "videos" | "creators" | "calls" | "devices" | "network" | "access";

interface DailyActivityPoint {
  dateKey: string;
  label: string;
  fullDate: string;
  videos: number;
  calls: number;
}

function toDateSafe(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === "object" && ts !== null) {
    const maybeTs = ts as { toDate?: () => Date; toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toDate === "function") {
      const d = maybeTs.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof maybeTs.toMillis === "function") {
      const d = new Date(maybeTs.toMillis());
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof maybeTs.seconds === "number") {
      const d = new Date(maybeTs.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  if (typeof ts === "number" || typeof ts === "string") {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

interface ActivityTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    payload?: DailyActivityPoint;
  }>;
  label?: string;
}

function ActivityTooltip({ active, payload, label }: ActivityTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const fullDate = payload[0]?.payload?.fullDate || label;
  return (
    <div
      style={{
        background: "var(--bg-elevated)",
        border: "1px solid var(--border-accent)",
        borderRadius: 12,
        padding: "10px 14px",
        boxShadow: "var(--shadow-lg)",
        fontSize: "0.82rem"
      }}
    >
      <div style={{ fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>
        {fullDate}
      </div>
      {payload.map((entry) => (
        <div
          key={entry.name}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            color: "var(--text-secondary)",
            marginTop: 2
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                background: entry.color || "var(--accent-cyan)",
                display: "inline-block"
              }}
            />
            {entry.name}
          </span>
          <strong style={{ color: "var(--text-primary)" }}>{entry.value ?? 0}</strong>
        </div>
      ))}
    </div>
  );
}

interface AdminViewProps {
  currentUserId: string;
  currentUserName: string;
  currentUserEmail: string;
  currentDeviceId: string;
  videos: PublishedVideo[];
  creators: CreatorProfile[];
  calls: CallSession[];
  devices: RegisteredDevice[];
  users: UserAccount[];
  admins: AdminRecord[];
  publicAppConfig?: PublicAppConfig | null;
  onNotify: (msg: string) => void;
}

export function AdminView({
  currentUserId,
  currentUserName,
  currentUserEmail,
  currentDeviceId,
  videos,
  creators,
  calls,
  devices,
  users,
  admins,
  publicAppConfig,
  onNotify
}: AdminViewProps) {
  const [section, setSection] = useState<AdminSection>("videos");
  const [search, setSearch] = useState("");
  const [activeRemoteSessionId, setActiveRemoteSessionId] = useState<string | null>(null);
  const [connectingDeviceId, setConnectingDeviceId] = useState<string | null>(null);
  const [turnUrlsInput, setTurnUrlsInput] = useState(
    () => (publicAppConfig?.turnUrls || []).join("\n")
  );
  const [turnUsernameInput, setTurnUsernameInput] = useState(
    () => publicAppConfig?.turnUsername || ""
  );
  const [turnCredentialInput, setTurnCredentialInput] = useState(
    () => publicAppConfig?.turnCredential || ""
  );
  const [stunTurnProbe, setStunTurnProbe] = useState<StunTurnProbeResult>(() =>
    createIdleStunTurnProbeResult(false)
  );
  const probeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      probeAbortRef.current?.abort();
    };
  }, []);
  const [selectedTurnPresetId, setSelectedTurnPresetId] = useState<string | null>(null);
  const [savingTurn, setSavingTurn] = useState(false);
  const [showGrantModal, setShowGrantModal] = useState(false);
  const [grantUid, setGrantUid] = useState("");
  const [grantName, setGrantName] = useState("");
  const [grantEmail, setGrantEmail] = useState("");
  const [grantRole, setGrantRole] = useState<"moderator" | "super_admin">("moderator");
  const [granting, setGranting] = useState(false);

  useEffect(() => {
    setTurnUrlsInput((publicAppConfig?.turnUrls || []).join("\n"));
    setTurnUsernameInput(publicAppConfig?.turnUsername || "");
    setTurnCredentialInput(publicAppConfig?.turnCredential || "");
  }, [
    publicAppConfig?.turnUrls?.join(","),
    publicAppConfig?.turnUsername,
    publicAppConfig?.turnCredential
  ]);

  const iceSummary = useMemo(() => buildIceConfiguration(publicAppConfig), [publicAppConfig]);
  const turnReadiness = useMemo(
    () => evaluateTurnReadiness(turnUrlsInput, turnUsernameInput, turnCredentialInput),
    [turnUrlsInput, turnUsernameInput, turnCredentialInput]
  );
  const activeTurnPreset = useMemo(
    () =>
      TURN_RELAY_PRESETS.find((preset) => preset.id === selectedTurnPresetId) ||
      TURN_RELAY_PRESETS[0],
    [selectedTurnPresetId]
  );

  const troubleshootingCards = useMemo(
    () =>
      analyzeIceConnectionTroubleshooting({
        urlsRaw: turnUrlsInput,
        username: turnUsernameInput,
        credential: turnCredentialInput,
        savedConfig: publicAppConfig,
        probeResult: stunTurnProbe
      }),
    [turnUrlsInput, turnUsernameInput, turnCredentialInput, publicAppConfig, stunTurnProbe]
  );

  const saveTurnRelaySettings = async () => {
    const parsedUrls = parseTurnUrlsInput(turnUrlsInput);
    if (turnUrlsInput.trim() && parsedUrls.length === 0) {
      onNotify("Enter valid turn:, turns:, or stun: server URLs.");
      return;
    }
    setSavingTurn(true);
    try {
      await adminSavePublicAppConfig({
        webBaseUrl:
          publicAppConfig?.webBaseUrl ||
          (typeof window !== "undefined" && window.location.origin.startsWith("https://")
            ? window.location.origin
            : "https://callsync-ten.vercel.app"),
        turnUrls: parsedUrls,
        turnUsername: turnUsernameInput,
        turnCredential: turnCredentialInput,
        updatedBy: currentUserId
      });
      onNotify(
        parsedUrls.some(isRelayUrl)
          ? "Cross-network TURN relay saved for Android & Web."
          : "Network ICE configuration updated."
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save TURN configuration.");
    } finally {
      setSavingTurn(false);
    }
  };

  const runAdminStunTurnProbe = () => {
    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;
    const draftConfig: PublicAppConfig = {
      webBaseUrl: publicAppConfig?.webBaseUrl || "https://callsync-ten.vercel.app",
      turnUrls: parseTurnUrlsInput(turnUrlsInput),
      turnUsername: turnUsernameInput.trim(),
      turnCredential: turnCredentialInput.trim()
    };
    const effectiveIce = buildIceConfiguration(draftConfig);
    void runLiveStunTurnProbe({
      iceServers: effectiveIce.iceServers,
      hasTurnConfigured: effectiveIce.hasTurnRelay,
      onUpdate: (next) => setStunTurnProbe(next),
      signal: controller.signal
    });
  };

  const handleTroubleshootingAction = (actionType: TroubleshootingActionType) => {
    if (actionType === "apply_metered_tcp_tls_preset") {
      const preset =
        TURN_RELAY_PRESETS.find((p) => p.id === "metered_global_tcp") || TURN_RELAY_PRESETS[0];
      setSelectedTurnPresetId(preset.id);
      setTurnUrlsInput(preset.urls.join("\n"));
      return;
    }
    if (actionType === "apply_regional_low_latency_preset") {
      const preset =
        TURN_RELAY_PRESETS.find((p) => p.id === "metered_standard") || TURN_RELAY_PRESETS[0];
      setSelectedTurnPresetId(preset.id);
      setTurnUrlsInput(preset.urls.join("\n"));
      return;
    }
    if (actionType === "append_tcp_tls_fallback") {
      setTurnUrlsInput((prev) => appendTcpTlsFallbackUrls(prev));
      return;
    }
    if (actionType === "fix_malformed_urls") {
      setTurnUrlsInput((prev) => fixMalformedIceUrls(prev));
      return;
    }
    if (actionType === "save_config") {
      void saveTurnRelaySettings();
      return;
    }
    if (actionType === "run_probe") {
      runAdminStunTurnProbe();
    }
  };

  const q = search.trim().toLowerCase();
  const activeCallCount = calls.filter((c) => c.status !== "ended").length;
  const onlineDeviceCount = devices.filter((d) => resolveIsDeviceOnline(d)).length;
  const adminUidSet = new Set(admins.map((a) => a.userId));

  const activitySummary = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const days: DailyActivityPoint[] = [];
    const byKey = new Map<string, DailyActivityPoint>();

    for (let offset = 29; offset >= 0; offset -= 1) {
      const d = new Date(today);
      d.setDate(today.getDate() - offset);
      const dateKey = toLocalDateKey(d);
      const point: DailyActivityPoint = {
        dateKey,
        label: d.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        fullDate: d.toLocaleDateString(undefined, {
          weekday: "short",
          month: "short",
          day: "numeric",
          year: "numeric"
        }),
        videos: 0,
        calls: 0
      };
      days.push(point);
      byKey.set(dateKey, point);
    }

    let totalVideos30d = 0;
    for (const video of videos) {
      const created = toDateSafe(video.createdAt);
      if (!created) continue;
      const point = byKey.get(toLocalDateKey(created));
      if (point) {
        point.videos += 1;
        totalVideos30d += 1;
      }
    }

    let totalCalls30d = 0;
    for (const call of calls) {
      const created = toDateSafe(call.createdAt);
      if (!created) continue;
      const point = byKey.get(toLocalDateKey(created));
      if (point) {
        point.calls += 1;
        totalCalls30d += 1;
      }
    }

    return {
      data: days,
      totalVideos30d,
      totalCalls30d
    };
  }, [videos, calls]);

  const filteredVideos = videos.filter((v) =>
    !q ||
    (v.title || "").toLowerCase().includes(q) ||
    (v.authorName || "").toLowerCase().includes(q) ||
    (v.category || "").toLowerCase().includes(q)
  );
  const filteredCreators = creators.filter((c) =>
    !q ||
    (c.displayName || "").toLowerCase().includes(q) ||
    (c.handle || "").toLowerCase().includes(q) ||
    (c.userId || "").toLowerCase().includes(q)
  );
  const filteredCalls = calls.filter((c) =>
    !q ||
    (c.roomCode || "").toLowerCase().includes(q) ||
    (c.hostName || "").toLowerCase().includes(q) ||
    (c.status || "").toLowerCase().includes(q)
  );
  const filteredUsers = users.filter((u) =>
    !q ||
    (u.displayName || "").toLowerCase().includes(q) ||
    (u.email || "").toLowerCase().includes(q) ||
    (u.userId || "").toLowerCase().includes(q)
  );
  const filteredDevices = devices.filter((d) =>
    !q ||
    (d.deviceName || "").toLowerCase().includes(q) ||
    (d.ownerName || "").toLowerCase().includes(q) ||
    (d.ownerEmail || "").toLowerCase().includes(q) ||
    (d.platform || "").toLowerCase().includes(q)
  );

  const openGrantModal = (prefill?: UserAccount) => {
    setGrantUid(prefill?.userId || "");
    setGrantName(prefill?.displayName || "");
    setGrantEmail(prefill?.email || "");
    setGrantRole("moderator");
    setShowGrantModal(true);
  };

  const handleGrantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grantUid.trim() || !grantName.trim()) return;
    setGranting(true);
    try {
      await adminGrantRole({
        targetUid: grantUid,
        displayName: grantName,
        email: grantEmail,
        role: grantRole,
        grantedByUid: currentUserId
      });
      onNotify(`Granted ${grantRole} role to ${grantName}.`);
      setShowGrantModal(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to grant admin role.");
    } finally {
      setGranting(false);
    }
  };

  return (
    <div>
      <section className="call-stage" style={{ marginBottom: 22 }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 14 }}>
          <div>
            <span className="badge green">
              <ShieldCheck size={14} />
              RBAC Admin Console Active
            </span>
            <h1 className="page-title" style={{ marginTop: 10 }}>
              PulseCast Admin Panel
            </h1>
            <p className="page-subtitle" style={{ marginBottom: 0 }}>
              Signed in as {currentUserEmail || "Administrator"} · Real-time moderation &amp; role governance
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openGrantModal()}
          >
            <UserPlus size={17} />
            Add Admin
          </button>
        </div>

        <div className="stats-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", marginBottom: 0 }}>
          <div className="stat-card">
            <div className="stat-value">{videos.length}</div>
            <div className="stat-label">Total Videos</div>
          </div>
          <div className="stat-card">
            <div className="stat-value">{creators.length}</div>
            <div className="stat-label">Creators</div>
          </div>
          <div className="stat-card">
            <div className="stat-value">{activeCallCount}</div>
            <div className="stat-label">Active Calls</div>
          </div>
          <div className="stat-card">
            <div className="stat-value">{onlineDeviceCount}/{devices.length}</div>
            <div className="stat-label">Online Devices</div>
          </div>
          <div className="stat-card">
            <div className="stat-value">{Math.max(1, admins.length)}</div>
            <div className="stat-label">Admins</div>
          </div>
        </div>
      </section>

      <section className="card" style={{ marginBottom: 22 }} aria-label="30-day upload and call activity">
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 16
          }}
        >
          <div>
            <h2 style={{ fontSize: "1.1rem", display: "flex", alignItems: "center", gap: 8 }}>
              <BarChart3 size={18} style={{ color: "var(--accent-cyan)" }} />
              30-Day Platform Activity
            </h2>
            <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "var(--text-secondary)" }}>
              Daily video uploads and call sessions over the last 30 days
            </p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <span className="badge">{activitySummary.totalVideos30d} uploads (30d)</span>
            <span className="badge violet">{activitySummary.totalCalls30d} calls (30d)</span>
          </div>
        </div>

        <div style={{ width: "100%", height: 280 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={activitySummary.data}
              margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
            >
              <CartesianGrid stroke="rgba(148, 163, 184, 0.12)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="#94a3b8"
                tick={{ fill: "#94a3b8", fontSize: 11 }}
                tickLine={false}
                axisLine={{ stroke: "rgba(148, 163, 184, 0.18)" }}
                minTickGap={22}
              />
              <YAxis
                allowDecimals={false}
                stroke="#94a3b8"
                tick={{ fill: "#94a3b8", fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: "rgba(148, 163, 184, 0.08)" }}
                content={<ActivityTooltip />}
              />
              <Legend
                wrapperStyle={{ fontSize: "0.82rem", color: "#94a3b8", paddingTop: 8 }}
              />
              <Bar
                dataKey="videos"
                name="Video Uploads"
                fill="#22d3ee"
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
              <Bar
                dataKey="calls"
                name="Call Sessions"
                fill="#8b5cf6"
                radius={[4, 4, 0, 0]}
                maxBarSize={18}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
        <div className="chip-row">
          <button
            type="button"
            className={`chip ${section === "videos" ? "active" : ""}`}
            onClick={() => setSection("videos")}
          >
            Videos ({videos.length})
          </button>
          <button
            type="button"
            className={`chip ${section === "creators" ? "active" : ""}`}
            onClick={() => setSection("creators")}
          >
            Creators ({creators.length})
          </button>
          <button
            type="button"
            className={`chip ${section === "calls" ? "active" : ""}`}
            onClick={() => setSection("calls")}
          >
            Call Rooms ({calls.length})
          </button>
          <button
            type="button"
            className={`chip ${section === "devices" ? "active" : ""}`}
            onClick={() => setSection("devices")}
          >
            Devices ({devices.length})
          </button>
          <button
            type="button"
            className={`chip ${section === "network" ? "active" : ""}`}
            onClick={() => setSection("network")}
          >
            Network &amp; TURN
          </button>
          <button
            type="button"
            className={`chip ${section === "access" ? "active" : ""}`}
            onClick={() => setSection("access")}
          >
            Users &amp; Admins ({users.length})
          </button>
        </div>

        <div style={{ position: "relative", minWidth: 260, flex: "0 1 340px" }}>
          <Search
            size={16}
            style={{
              position: "absolute",
              left: 12,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-muted)"
            }}
          />
          <input
            className="input"
            style={{ paddingLeft: 36 }}
            placeholder="Search videos, creators, rooms, users..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {section === "videos" && (
        filteredVideos.length === 0 ? (
          <div className="empty-state">
            <Film size={32} style={{ color: "var(--accent-cyan)", marginBottom: 8 }} />
            <h3>No videos found</h3>
          </div>
        ) : (
          <div className="video-grid">
            {filteredVideos.map((video) => {
              const thumb = toThumbnailDataUrl(video.thumbnailBase64);
              const isPrivate = video.visibility === "private";
              return (
                <article key={video.id} className="video-card">
                  <div className="thumb-wrap" style={{ cursor: "default" }}>
                    {thumb ? (
                      <img src={thumb} alt={video.title} />
                    ) : (
                      <div className="thumb-fallback">
                        <Film size={28} />
                      </div>
                    )}
                    <span className="duration-pill">{formatDuration(video.durationSec)}</span>
                  </div>
                  <div className="video-body">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span className="badge">{video.category}</span>
                      <span className={`badge ${isPrivate ? "amber" : "green"}`}>
                        {isPrivate ? "Private" : "Public"}
                      </span>
                    </div>
                    <div className="video-title" style={{ cursor: "default" }}>{video.title}</div>
                    <div className="video-meta">
                      <span>By {video.authorName}</span>
                      <span>{video.likesCount} likes</span>
                    </div>
                    <div className="video-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async () => {
                          try {
                            const next = isPrivate ? "public" : "private";
                            await adminUpdateVideoVisibility(video.id, next);
                            onNotify(`Moved "${video.title}" to ${next}.`);
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : "Failed to update visibility.");
                          }
                        }}
                      >
                        {isPrivate ? <Eye size={14} /> : <EyeOff size={14} />}
                        {isPrivate ? "Publish" : "Unpublish"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={async () => {
                          if (!window.confirm(`Delete "${video.title}" permanently as Admin?`)) return;
                          try {
                            await deleteVideo(video.id, video.videoUri);
                            onNotify("Video removed by admin.");
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : "Admin delete failed.");
                          }
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      )}

      {section === "creators" && (
        <div className="calls-grid">
          {filteredCreators.map((creator) => (
            <div key={creator.userId} className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div>
                  <h3 style={{ fontSize: "1.05rem" }}>{creator.displayName}</h3>
                  <div style={{ color: "var(--accent-cyan)", fontSize: "0.85rem" }}>
                    @{creator.handle}
                  </div>
                </div>
                <span className={`badge ${creator.isDiscoverable ? "green" : "red"}`}>
                  {creator.isDiscoverable ? "Visible" : "Hidden"}
                </span>
              </div>
              <p style={{ color: "var(--text-secondary)", fontSize: "0.86rem", margin: "10px 0 14px" }}>
                {creator.bio || "No bio"}
              </p>
              <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
                <select
                  className="select"
                  style={{ width: "auto", minWidth: 120 }}
                  value={creator.status || "online"}
                  onChange={async (e) => {
                    try {
                      await adminUpdateCreatorModeration(
                        creator.userId,
                        creator.isDiscoverable,
                        e.target.value
                      );
                      onNotify("Creator status updated.");
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : "Update failed.");
                    }
                  }}
                >
                  <option value="online">online</option>
                  <option value="studio">studio</option>
                  <option value="in_call">in_call</option>
                  <option value="away">away</option>
                </select>
                <button
                  type="button"
                  className={`btn btn-sm ${creator.isDiscoverable ? "btn-secondary" : "btn-primary"}`}
                  onClick={async () => {
                    try {
                      await adminUpdateCreatorModeration(
                        creator.userId,
                        !creator.isDiscoverable,
                        creator.status || "online"
                      );
                      onNotify(
                        !creator.isDiscoverable ? "Creator restored to directory." : "Creator hidden from directory."
                      );
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : "Moderation update failed.");
                    }
                  }}
                >
                  {creator.isDiscoverable ? "Hide Creator" : "Show Creator"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {section === "calls" && (
        <div className="card">
          {filteredCalls.length === 0 ? (
            <div style={{ color: "var(--text-secondary)" }}>No call sessions found.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {filteredCalls.map((s) => {
                const isEnded = s.status === "ended";
                return (
                  <div
                    key={s.id}
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "12px 14px",
                      borderRadius: 14,
                      background: "var(--bg-elevated)",
                      border: "1px solid var(--border-subtle)"
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700 }}>
                        {s.roomCode} · {(s.callType || "video").toUpperCase()}
                      </div>
                      <div style={{ fontSize: "0.82rem", color: "var(--text-secondary)", marginTop: 2 }}>
                        Host: {s.hostName || "Creator"} · {(s.participantIds || []).length} participant(s) · {formatDuration(s.durationSec ?? 0)}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className={`badge ${isEnded ? "amber" : "green"}`}>{s.status}</span>
                      {!isEnded ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={async () => {
                            try {
                              await endCallSession(s.id, s.durationSec);
                              onNotify(`Ended call ${s.roomCode}.`);
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : "Failed to end room.");
                            }
                          }}
                        >
                          <PhoneOff size={14} />
                          End Room
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={async () => {
                            try {
                              await adminDeleteCallSession(s.id);
                              onNotify("Call log deleted.");
                            } catch (err) {
                              onNotify(err instanceof Error ? err.message : "Failed to delete call log.");
                            }
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {section === "devices" && (
        <div>
          {activeRemoteSessionId && (
            <AdminRemoteMonitorCard
              sessionId={activeRemoteSessionId}
              adminUserId={currentUserId}
              publicAppConfig={publicAppConfig}
              onClose={() => setActiveRemoteSessionId(null)}
              onNotify={onNotify}
            />
          )}

          {filteredDevices.length === 0 ? (
            <div className="empty-state">
              <MonitorSmartphone size={32} style={{ color: "var(--accent-cyan)", marginBottom: 8 }} />
              <h3>No account devices registered yet</h3>
              <p>Sign in on an Android device or Web browser to manage its remote camera and microphone here.</p>
            </div>
          ) : (
            <div className="calls-grid">
              {filteredDevices.map((device) => {
                const isOnline = resolveIsDeviceOnline(device);
                const isCurrent = device.deviceId === currentDeviceId;
                return (
                  <div key={device.deviceId} className="card remote-device-card">
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 10
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <h3 style={{ fontSize: "1.02rem", margin: 0 }}>{device.deviceName}</h3>
                          {isCurrent && <span className="badge">This browser</span>}
                        </div>
                        <div style={{ color: "var(--text-secondary)", fontSize: "0.82rem", marginTop: 4 }}>
                          {device.ownerName} · {device.ownerEmail || device.userId}
                        </div>
                      </div>
                      <span className={`badge ${isOnline ? "green" : "amber"}`}>
                        {isOnline ? "Online" : "Offline"}
                      </span>
                    </div>

                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        marginTop: 14,
                        flexWrap: "wrap"
                      }}
                    >
                      <span style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                        {(device.platform || "web").toUpperCase()} ·{" "}
                        {device.remoteStudioReady ? "Studio requests enabled" : "Paused by user"}
                      </span>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={!device.remoteStudioReady || connectingDeviceId === device.deviceId}
                        onClick={async () => {
                          setConnectingDeviceId(device.deviceId);
                          try {
                            const session = await adminRequestRemoteDeviceSession({
                              adminId: currentUserId,
                              adminName: currentUserName,
                              targetDevice: device
                            });
                            setActiveRemoteSessionId(session.sessionId);
                            onNotify(`Remote camera/mic request sent to ${device.deviceName}.`);
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : "Could not request device camera/mic."
                            );
                          } finally {
                            setConnectingDeviceId(null);
                          }
                        }}
                      >
                        <Video size={14} />
                        {connectingDeviceId === device.deviceId ? "Requesting..." : "Connect Cam & Mic"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {section === "network" && (
        <section className="card" style={{ maxWidth: 680 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
            <h3 style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
              <Globe size={19} style={{ color: "var(--accent-cyan)" }} />
              Cross-Network WebRTC TURN Relay
            </h3>
            <span className={`badge ${iceSummary.hasTurnRelay ? "green" : "amber"}`}>
              {iceSummary.hasTurnRelay ? "TURN Relay Active" : "STUN Only"}
            </span>
          </div>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.88rem", lineHeight: 1.55, marginBottom: 14 }}>
            Audio &amp; video calls across separate networks (4G/5G mobile data ↔ Wi-Fi or symmetric NAT) require a TURN/TURNS relay server to pass media packets when direct peer-to-peer UDP is blocked. Saving here updates both Web and Android immediately.
          </p>

          <div
            style={{
              marginBottom: 16,
              padding: 12,
              borderRadius: 12,
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid var(--border-subtle)"
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: "0.84rem",
                fontWeight: 600,
                marginBottom: 8
              }}
            >
              <SlidersHorizontal size={15} style={{ color: "var(--accent-cyan)" }} />
              Guided TURN Setup Presets
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
              {TURN_RELAY_PRESETS.map((preset) => {
                const active = selectedTurnPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`btn btn-sm ${active ? "btn-primary" : "btn-secondary"}`}
                    onClick={() => {
                      setSelectedTurnPresetId(preset.id);
                      setTurnUrlsInput(preset.urls.join("\n"));
                    }}
                  >
                    {preset.label} · {preset.badge}
                  </button>
                );
              })}
            </div>
            <div
              style={{
                fontSize: "0.8rem",
                color: "var(--text-secondary)",
                lineHeight: 1.5,
                padding: "10px 12px",
                borderRadius: 10,
                background: "rgba(15, 23, 42, 0.55)",
                border: "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 6
              }}
            >
              {activeTurnPreset.recommendedFor && (
                <div style={{ fontWeight: 600, color: "var(--accent-cyan)", fontSize: "0.8rem" }}>
                  {activeTurnPreset.recommendedFor}
                </div>
              )}
              {activeTurnPreset.transportProtocols.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {activeTurnPreset.transportProtocols.map((protocol) => (
                    <span
                      key={protocol}
                      style={{
                        fontSize: "0.7rem",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: 999,
                        background: "rgba(34, 211, 238, 0.14)",
                        color: "var(--accent-cyan)",
                        border: "1px solid rgba(34, 211, 238, 0.3)"
                      }}
                    >
                      {protocol}
                    </span>
                  ))}
                </div>
              )}
              <div>{activeTurnPreset.setupGuide}</div>
              <div
                style={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                  fontSize: "0.72rem",
                  color: "var(--text-muted)",
                  wordBreak: "break-word"
                }}
              >
                {activeTurnPreset.urls.join("  •  ")}
              </div>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await saveTurnRelaySettings();
            }}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            <div>
              <label className="field-label">TURN / TURNS Server URLs (comma or newline separated)</label>
              <textarea
                className="input"
                rows={3}
                value={turnUrlsInput}
                onChange={(e) => setTurnUrlsInput(e.target.value)}
                placeholder={"turn:global.relay.metered.ca:80?transport=tcp\nturns:global.relay.metered.ca:443?transport=tcp"}
              />
            </div>
            <div>
              <label className="field-label">TURN Username</label>
              <input
                className="input"
                value={turnUsernameInput}
                onChange={(e) => setTurnUsernameInput(e.target.value)}
                placeholder="Relay username"
              />
            </div>
            <div>
              <label className="field-label">TURN Credential / Password</label>
              <input
                type="password"
                className="input"
                value={turnCredentialInput}
                onChange={(e) => setTurnCredentialInput(e.target.value)}
                placeholder="Relay credential"
              />
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: "rgba(15, 23, 42, 0.55)",
                border: turnReadiness.isReadyForCrossNetwork
                  ? "1px solid rgba(52, 211, 153, 0.4)"
                  : "1px solid var(--border-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 6
              }}
            >
              <div
                style={{
                  fontSize: "0.82rem",
                  fontWeight: 600,
                  color: turnReadiness.isReadyForCrossNetwork ? "#34d399" : "var(--text-primary)"
                }}
              >
                {turnReadiness.isReadyForCrossNetwork
                  ? "Ready for cross-network Android & Web calls"
                  : "Cross-Network Readiness Check"}
              </div>
              {[
                {
                  label: `TURN / TURNS relay URL configured (${turnReadiness.validUrls.length} valid)`,
                  ok: turnReadiness.hasRelayUrl
                },
                {
                  label: "Mobile-friendly TCP 80 / TLS 443 transport included",
                  ok: turnReadiness.hasTlsOrTcpPort
                },
                {
                  label: "Relay username & credential provided",
                  ok: turnReadiness.hasCredentials
                }
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: "0.78rem",
                    color: item.ok ? "var(--text-primary)" : "var(--text-secondary)"
                  }}
                >
                  {item.ok ? (
                    <CheckCircle2 size={14} style={{ color: "#34d399", flexShrink: 0 }} />
                  ) : (
                    <Circle size={14} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />
                  )}
                  <span>{item.label}</span>
                </div>
              ))}
            </div>

            {troubleshootingCards.length > 0 && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  marginTop: 4
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: "0.84rem",
                    fontWeight: 600,
                    color: "var(--text-primary)"
                  }}
                >
                  <Wrench size={15} style={{ color: "var(--accent-cyan)" }} />
                  Automated ICE Troubleshooting
                </div>
                {troubleshootingCards.map((card) => {
                  const accent =
                    card.severity === "critical"
                      ? "#f87171"
                      : card.severity === "warning"
                        ? "#fbbf24"
                        : "#34d399";
                  const bg =
                    card.severity === "critical"
                      ? "rgba(248, 113, 113, 0.1)"
                      : card.severity === "warning"
                        ? "rgba(251, 191, 36, 0.1)"
                        : "rgba(52, 211, 153, 0.1)";
                  const border =
                    card.severity === "critical"
                      ? "rgba(248, 113, 113, 0.4)"
                      : card.severity === "warning"
                        ? "rgba(251, 191, 36, 0.4)"
                        : "rgba(52, 211, 153, 0.4)";
                  const badgeText =
                    card.severity === "critical"
                      ? "Action Required"
                      : card.severity === "warning"
                        ? "Recommended Fix"
                        : "Healthy";

                  return (
                    <div
                      key={card.id}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: bg,
                        border: `1px solid ${border}`,
                        display: "flex",
                        flexDirection: "column",
                        gap: 8
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            fontSize: "0.84rem",
                            fontWeight: 600,
                            color: "var(--text-primary)"
                          }}
                        >
                          {card.severity === "critical" ? (
                            <AlertCircle size={15} style={{ color: accent, flexShrink: 0 }} />
                          ) : card.severity === "warning" ? (
                            <AlertTriangle size={15} style={{ color: accent, flexShrink: 0 }} />
                          ) : (
                            <CheckCircle2 size={15} style={{ color: accent, flexShrink: 0 }} />
                          )}
                          <span>{card.title}</span>
                        </div>
                        <span
                          style={{
                            fontSize: "0.7rem",
                            fontWeight: 600,
                            padding: "2px 8px",
                            borderRadius: 999,
                            color: accent,
                            background: "rgba(15, 23, 42, 0.55)",
                            whiteSpace: "nowrap"
                          }}
                        >
                          {badgeText}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: "0.79rem",
                          color: "var(--text-secondary)",
                          lineHeight: 1.45
                        }}
                      >
                        {card.summary}
                      </div>
                      {card.actionLabel && card.actionType && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            disabled={card.actionType === "save_config" && savingTurn}
                            onClick={() => handleTroubleshootingAction(card.actionType!)}
                            style={{
                              borderColor: border,
                              color: "var(--text-primary)"
                            }}
                          >
                            {card.actionLabel}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: "flex", gap: 10, marginTop: 4 }}>
              <button type="submit" className="btn btn-primary" disabled={savingTurn}>
                {savingTurn ? "Saving..." : "Save Relay Config"}
              </button>
              {(turnUrlsInput.trim() || iceSummary.hasTurnRelay) && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={savingTurn}
                  onClick={async () => {
                    setSavingTurn(true);
                    try {
                      await adminSavePublicAppConfig({
                        webBaseUrl: publicAppConfig?.webBaseUrl || "https://callsync-ten.vercel.app",
                        turnUrls: [],
                        turnUsername: "",
                        turnCredential: "",
                        updatedBy: currentUserId
                      });
                      setSelectedTurnPresetId(null);
                      setTurnUrlsInput("");
                      setTurnUsernameInput("");
                      setTurnCredentialInput("");
                      onNotify("Cleared custom TURN relay servers.");
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : "Failed to clear TURN config.");
                    } finally {
                      setSavingTurn(false);
                    }
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </form>

          <div style={{ marginTop: 18 }}>
            <StunTurnProbePanel
              result={stunTurnProbe}
              hasTurnConfigured={turnReadiness.hasRelayUrl}
              onRunProbe={runAdminStunTurnProbe}
              title="Live STUN / TURN Latency & Packet Loss Gauge"
            />
          </div>
        </section>
      )}

      {section === "access" && (
        <div className="calls-grid">
          <section className="card">
            <h3 style={{ marginBottom: 14 }}>Assigned Admins &amp; Moderators ({admins.length})</h3>
            {admins.length === 0 ? (
              <div style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
                Bootstrapped super-admin ({currentUserEmail}) is active. Promote users on the right or click Add Admin.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {admins.map((a) => (
                  <div
                    key={a.userId}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 12,
                      background: "var(--bg-elevated)"
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600 }}>{a.displayName}</div>
                      <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                        {a.email || a.userId} · {a.role}
                      </div>
                    </div>
                    {a.userId !== currentUserId ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={async () => {
                          try {
                            await adminRevokeRole(a.userId);
                            onNotify(`Revoked admin role for ${a.displayName}.`);
                          } catch (err) {
                            onNotify(err instanceof Error ? err.message : "Failed to revoke role.");
                          }
                        }}
                      >
                        Revoke
                      </button>
                    ) : (
                      <span className="badge">You</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h3 style={{ marginBottom: 14 }}>
              <Users size={18} style={{ verticalAlign: "middle", marginRight: 6 }} />
              Registered Users ({filteredUsers.length})
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {filteredUsers.map((u) => {
                const alreadyAdmin = adminUidSet.has(u.userId);
                return (
                  <div
                    key={u.userId}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "10px 12px",
                      borderRadius: 12,
                      background: "var(--bg-elevated)"
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{u.displayName}</div>
                      <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {u.email}
                      </div>
                    </div>
                    {alreadyAdmin ? (
                      <span className="badge green">Admin</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openGrantModal(u)}
                      >
                        <UserPlus size={14} />
                        Make Mod
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {showGrantModal && (
        <div className="modal-backdrop" onClick={() => !granting && setShowGrantModal(false)}>
          <div className="modal-panel" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Grant Admin Access</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowGrantModal(false)}
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleGrantSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label className="field-label">User UID</label>
                <input
                  className="input"
                  value={grantUid}
                  onChange={(e) => setGrantUid(e.target.value)}
                  placeholder="Firebase Auth UID"
                />
              </div>
              <div>
                <label className="field-label">Display Name</label>
                <input
                  className="input"
                  value={grantName}
                  onChange={(e) => setGrantName(e.target.value)}
                  placeholder="Moderator Name"
                />
              </div>
              <div>
                <label className="field-label">Email</label>
                <input
                  className="input"
                  value={grantEmail}
                  onChange={(e) => setGrantEmail(e.target.value)}
                  placeholder="mod@example.com"
                />
              </div>
              <div>
                <label className="field-label">Role</label>
                <select
                  className="select"
                  value={grantRole}
                  onChange={(e) => setGrantRole(e.target.value as "moderator" | "super_admin")}
                >
                  <option value="moderator">Moderator</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={granting}
                  onClick={() => setShowGrantModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={granting || !grantUid.trim() || !grantName.trim()}
                >
                  {granting ? "Granting..." : "Grant Role"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
