import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe
} from "firebase/firestore";
import { deleteObject, getDownloadURL, getStorage, ref, uploadBytesResumable, type FirebaseStorage } from "firebase/storage";
import { db, firebaseApp, firebaseWebConfig, storage } from "./firebase";
import {
  CHAT_REACTION_EMOJIS,
  type AdminRecord,
  type CallSession,
  type CallSignal,
  type ChatMessage,
  type ChatThread,
  type CreatorProfile,
  type PublicAppConfig,
  type PublishedVideo,
  type RegisteredDevice,
  type RemoteDeviceSession,
  type RemoteDeviceSignal,
  type UserAccount,
  type VideoComment
} from "./types";

function requireDb() {
  if (!db) throw new Error("Firebase Firestore is not configured.");
  return db;
}

export function toTimestampMillis(ts?: { toMillis?: () => number } | null): number {
  return ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0;
}

export function resolveIsUserOnline(
  isOnlineFlag?: boolean | null,
  lastActiveAt?: { toMillis?: () => number } | null,
  updatedAt?: { toMillis?: () => number } | null,
  nowMs: number = Date.now(),
  windowMs: number = 5 * 60 * 1000
): boolean {
  if (!isOnlineFlag) return false;
  const refMs = toTimestampMillis(lastActiveAt) || toTimestampMillis(updatedAt);
  if (!refMs) return true;
  return nowMs - refMs <= windowMs;
}

export async function ensureUserAndCreatorInitialized(
  uid: string,
  displayName: string,
  email: string,
  photoUrl?: string | null
): Promise<void> {
  const firestore = requireDb();
  const safeName = (displayName || "").trim().slice(0, 60) || "PulseCast Creator";
  const safeEmail = (email || "").trim().slice(0, 254) || `${uid}@pulsecast.app`;
  const cleanPhotoUrl = photoUrl?.trim().slice(0, 2000) || null;

  const userRef = doc(firestore, "users", uid);
  const userSnap = await getDoc(userRef);
  if (!userSnap.exists()) {
    await setDoc(userRef, {
      userId: uid,
      email: safeEmail,
      displayName: safeName,
      pushCallAlerts: true,
      pushMessageAlerts: true,
      hdVideoDefault: true,
      isOnline: true,
      ...(cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {}),
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } else {
    await updateDoc(userRef, {
      isOnline: true,
      ...(cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {}),
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }

  const creatorRef = doc(firestore, "creators", uid);
  const creatorSnap = await getDoc(creatorRef);
  if (!creatorSnap.exists()) {
    const baseHandle = safeName
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "")
      .slice(0, 20) || "creator";
    const suffix = uid.slice(0, 4).toLowerCase();
    await setDoc(creatorRef, {
      userId: uid,
      displayName: safeName,
      handle: `${baseHandle}_${suffix}`,
      bio: "Audio, video & live studio creator on PulseCast",
      status: "online",
      isDiscoverable: true,
      isOnline: true,
      ...(cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {}),
      lastActiveAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } else {
    await updateDoc(creatorRef, {
      isOnline: true,
      ...(cleanPhotoUrl ? { photoUrl: cleanPhotoUrl } : {}),
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }
}

export async function updateUserActivity(uid: string, isOnline: boolean): Promise<void> {
  if (!uid || !db) return;
  const userRef = doc(db, "users", uid);
  const creatorRef = doc(db, "creators", uid);
  const updates = {
    isOnline,
    lastActiveAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const [userSnap, creatorSnap] = await Promise.all([getDoc(userRef), getDoc(creatorRef)]);
  const batch = writeBatch(db);
  let hasUpdates = false;
  if (userSnap.exists()) {
    batch.update(userRef, updates);
    hasUpdates = true;
  }
  if (creatorSnap.exists()) {
    batch.update(creatorRef, updates);
    hasUpdates = true;
  }
  if (hasUpdates) {
    await batch.commit();
  }
}

export async function updateProfilePhoto(
  uid: string,
  avatarBase64: string | null,
  photoUrl?: string | null
): Promise<void> {
  const firestore = requireDb();
  const cleanBase64 = avatarBase64 && avatarBase64.trim().length > 0 && avatarBase64.length <= 250000
    ? avatarBase64
    : null;
  const cleanPhotoUrl = photoUrl?.trim().slice(0, 2000) || null;
  const updates: Record<string, unknown> = {
    avatarBase64: cleanBase64,
    updatedAt: serverTimestamp()
  };
  if (cleanPhotoUrl) {
    updates.photoUrl = cleanPhotoUrl;
  }
  const userRef = doc(firestore, "users", uid);
  const creatorRef = doc(firestore, "creators", uid);
  const [userSnap, creatorSnap] = await Promise.all([getDoc(userRef), getDoc(creatorRef)]);
  const batch = writeBatch(firestore);
  let hasUpdates = false;
  if (creatorSnap.exists()) {
    batch.update(creatorRef, updates);
    hasUpdates = true;
  }
  if (userSnap.exists()) {
    batch.update(userRef, updates);
    hasUpdates = true;
  }
  if (hasUpdates) {
    await batch.commit();
  }
}

export function observeUserAccount(
  uid: string,
  onData: (account: UserAccount | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    doc(firestore, "users", uid),
    (snap) => {
      onData(snap.exists() ? ({ id: snap.id, ...snap.data() } as UserAccount) : null);
    },
    (err) => onError?.(err)
  );
}

export function observeCreators(
  onData: (creators: CreatorProfile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(collection(firestore, "creators"), where("isDiscoverable", "==", true));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as CreatorProfile)
        .sort((a, b) =>
          (a.displayName || "").toLowerCase().localeCompare((b.displayName || "").toLowerCase())
        );
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export async function updateCreatorProfile(
  uid: string,
  displayName: string,
  handle: string,
  bio: string,
  status: string
): Promise<void> {
  const firestore = requireDb();
  const cleanName = displayName.trim().slice(0, 60) || "Creator";
  const cleanHandle = handle.trim().toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 32) || "creator";
  const cleanBio = bio.trim().slice(0, 240);
  await updateDoc(doc(firestore, "creators", uid), {
    displayName: cleanName,
    handle: cleanHandle,
    bio: cleanBio,
    status,
    updatedAt: serverTimestamp()
  });
}

export async function updateUserPreferences(
  uid: string,
  pushCallAlerts: boolean,
  pushMessageAlerts: boolean,
  hdVideoDefault: boolean
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "users", uid), {
    pushCallAlerts,
    pushMessageAlerts,
    hdVideoDefault,
    updatedAt: serverTimestamp()
  });
}

// --- Video Publishing & Storage ---

export function observePublicVideos(
  onData: (videos: PublishedVideo[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(collection(firestore, "videos"), where("visibility", "==", "public"));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as PublishedVideo)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeMyVideos(
  uid: string,
  onData: (videos: PublishedVideo[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(collection(firestore, "videos"), where("authorId", "==", uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as PublishedVideo)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export const FIRESTORE_VIDEO_SCHEME = "firestore://videos/";
const RAW_CHUNK_SIZE_BYTES = 450_000;
export const MAX_FIRESTORE_VIDEO_BYTES = 24 * 1024 * 1024;

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  "mp4",
  "webm",
  "mov",
  "3gp",
  "mkv",
  "mp3",
  "m4a",
  "aac",
  "wav",
  "ogg",
  "flac"
]);

const AUDIO_EXTENSIONS = new Set(["mp3", "m4a", "aac", "wav", "ogg", "flac", "opus"]);

export interface FirestoreMediaRef {
  videoId: string;
  extension: string;
}

export interface ResolvedPlayableMedia {
  url: string;
  mimeType: string;
  isAudio: boolean;
  fromFirestoreChunks: boolean;
  revoke?: () => void;
}

export function sanitizeMediaExtension(ext?: string | null): string {
  const clean = (ext || "").trim().toLowerCase();
  return ALLOWED_MEDIA_EXTENSIONS.has(clean) ? clean : "mp4";
}

export function isFirestoreMediaUri(uri?: string | null): boolean {
  return Boolean(uri && uri.trim().toLowerCase().startsWith(FIRESTORE_VIDEO_SCHEME));
}

export function parseFirestoreMediaUri(uri?: string | null): FirestoreMediaRef | null {
  const trimmed = (uri || "").trim();
  if (!trimmed.toLowerCase().startsWith(FIRESTORE_VIDEO_SCHEME)) return null;
  const remainder = trimmed.slice(FIRESTORE_VIDEO_SCHEME.length);
  const qIdx = remainder.indexOf("?");
  const rawId = (qIdx >= 0 ? remainder.slice(0, qIdx) : remainder).trim();
  if (!rawId) return null;
  let ext = "mp4";
  if (qIdx >= 0 && qIdx + 1 < remainder.length) {
    const params = new URLSearchParams(remainder.slice(qIdx + 1));
    const parsedExt = params.get("ext");
    if (parsedExt) {
      ext = sanitizeMediaExtension(parsedExt);
    }
  }
  return { videoId: rawId, extension: ext };
}

export function mimeTypeForExtension(ext?: string | null): string {
  switch ((ext || "").trim().toLowerCase()) {
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "3gp":
      return "video/3gpp";
    case "mkv":
      return "video/x-matroska";
    case "mp3":
      return "audio/mpeg";
    case "m4a":
      return "audio/mp4";
    case "aac":
      return "audio/aac";
    case "wav":
      return "audio/wav";
    case "ogg":
      return "audio/ogg";
    case "flac":
      return "audio/flac";
    case "opus":
      return "audio/opus";
    default:
      return "video/mp4";
  }
}

export function inferMediaExtensionFromMimeAndName(
  mimeType?: string | null,
  fileName?: string | null
): string {
  const baseMime = (mimeType || "").toLowerCase().split(";")[0].trim();
  switch (baseMime) {
    case "video/webm":
      return "webm";
    case "video/quicktime":
      return "mov";
    case "video/3gpp":
      return "3gp";
    case "video/x-matroska":
      return "mkv";
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/mp4":
    case "audio/x-m4a":
    case "audio/m4a":
      return "m4a";
    case "audio/aac":
    case "audio/x-aac":
      return "aac";
    case "audio/wav":
    case "audio/x-wav":
    case "audio/wave":
      return "wav";
    case "audio/ogg":
    case "application/ogg":
      return "ogg";
    case "audio/webm":
      return "webm";
    case "audio/flac":
    case "audio/x-flac":
      return "flac";
    default: {
      const fromName = (fileName || "").split(".").pop()?.trim().toLowerCase();
      return sanitizeMediaExtension(fromName);
    }
  }
}

export function isAudioTrackVideo(video: Pick<PublishedVideo, "videoUri" | "category">): boolean {
  const ref = parseFirestoreMediaUri(video.videoUri);
  if (ref && AUDIO_EXTENSIONS.has(ref.extension)) return true;
  const cleanUrl = (video.videoUri || "").split("?")[0].split("#")[0].toLowerCase();
  const dotExt = cleanUrl.includes(".") ? cleanUrl.split(".").pop() || "" : "";
  return AUDIO_EXTENSIONS.has(dotExt);
}

function sniffMediaContainer(bytes: Uint8Array): { mimeType: string; isAudio: boolean } | null {
  if (bytes.length < 4) return null;
  // ISO BMFF / MP4 / M4A: check bytes 4..7 == 'ftyp'
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === "M4A " || brand === "M4B " || brand === "M4P ") {
      return { mimeType: "audio/mp4", isAudio: true };
    }
    return { mimeType: "video/mp4", isAudio: false };
  }
  // WebM / Matroska EBML header
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return null;
  }
  // ID3 tag -> MP3
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return { mimeType: "audio/mpeg", isAudio: true };
  }
  // RIFF....WAVE -> WAV
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return { mimeType: "audio/wav", isAudio: true };
  }
  // OggS -> OGG
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return { mimeType: "audio/ogg", isAudio: true };
  }
  // fLaC -> FLAC
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return { mimeType: "audio/flac", isAudio: true };
  }
  // Raw AAC ADTS frame sync (0xFFFx with layer bits == 0)
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) {
    return { mimeType: "audio/aac", isAudio: true };
  }
  // Raw MP3 frame sync (0xFF followed by E0..FF, layer != 0)
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) {
    return { mimeType: "audio/mpeg", isAudio: true };
  }
  return null;
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, "");
  const binary = window.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  const sliceSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += sliceSize) {
    const chunk = bytes.subarray(offset, offset + sliceSize);
    binary += String.fromCharCode(...chunk);
  }
  return window.btoa(binary);
}

export async function resolvePlayableMediaSource(
  video: PublishedVideo
): Promise<ResolvedPlayableMedia> {
  const rawUri = (video.videoUri || "").trim();
  if (!rawUri) {
    throw new Error(
      "This clip was saved locally on the creator's device only and has not synced to the cloud yet."
    );
  }

  const ref = parseFirestoreMediaUri(rawUri);
  if (ref) {
    const firestore = requireDb();
    const targetVideoId = ref.videoId || video.id;
    const chunksQuery = query(
      collection(firestore, "videos", targetVideoId, "media_chunks"),
      where("videoId", "==", targetVideoId)
    );
    const snap = await getDocs(chunksQuery);
    if (snap.empty) {
      throw new Error("Cloud media data was not found for this track.");
    }

    const parsedChunks = snap.docs
      .map((d) => d.data() as {
        index?: number;
        totalChunks?: number;
        mimeType?: string;
        dataBase64?: string;
      })
      .filter((c) => typeof c.index === "number" && typeof c.dataBase64 === "string" && c.dataBase64.length > 0)
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

    if (parsedChunks.length === 0) {
      throw new Error("Cloud media chunks are empty or unreadable.");
    }

    const expectedTotal =
      typeof parsedChunks[0].totalChunks === "number" && parsedChunks[0].totalChunks > 0
        ? parsedChunks[0].totalChunks
        : parsedChunks.length;

    if (parsedChunks.length !== expectedTotal) {
      throw new Error(
        `Media stream is incomplete (${parsedChunks.length}/${expectedTotal} chunks uploaded).`
      );
    }

    const parts: BlobPart[] = [];
    let firstBytes: Uint8Array | null = null;
    for (let i = 0; i < parsedChunks.length; i++) {
      if (parsedChunks[i].index !== i) {
        throw new Error(`Media stream chunk #${i} is missing.`);
      }
      const bytes = decodeBase64ToUint8Array(parsedChunks[i].dataBase64!);
      if (i === 0) firstBytes = bytes;
      parts.push(bytes.buffer as ArrayBuffer);
    }

    const storedMime = (parsedChunks[0].mimeType || "").trim().toLowerCase();
    const extMime = mimeTypeForExtension(ref.extension);
    const sniffed = firstBytes ? sniffMediaContainer(firstBytes) : null;

    let resolvedMime = extMime;
    if (sniffed && sniffed.isAudio) {
      resolvedMime = sniffed.mimeType;
    } else if (storedMime.startsWith("audio/")) {
      resolvedMime = storedMime;
    } else if (AUDIO_EXTENSIONS.has(ref.extension)) {
      resolvedMime = extMime;
    } else if (storedMime.startsWith("video/")) {
      resolvedMime = storedMime;
    }

    const isAudio =
      resolvedMime.startsWith("audio/") ||
      Boolean(sniffed?.isAudio) ||
      AUDIO_EXTENSIONS.has(ref.extension);

    const blob = new Blob(parts, { type: resolvedMime });
    const objectUrl = URL.createObjectURL(blob);
    return {
      url: objectUrl,
      mimeType: resolvedMime,
      isAudio,
      fromFirestoreChunks: true,
      revoke: () => URL.revokeObjectURL(objectUrl)
    };
  }

  const cleanUrl = rawUri.split("?")[0].split("#")[0].toLowerCase();
  const ext = cleanUrl.includes(".") ? cleanUrl.split(".").pop() || "" : "";
  const isAudio = AUDIO_EXTENSIONS.has(ext);
  return {
    url: rawUri,
    mimeType: mimeTypeForExtension(ext),
    isAudio,
    fromFirestoreChunks: false
  };
}

const storageBucketAvailabilityCache = new Map<string, boolean>();

function resolveAlternateBucketName(primaryBucket: string, projectId: string): string | null {
  const cleanBucket = primaryBucket.trim();
  const cleanProject = projectId.trim();
  if (!cleanProject) return null;
  if (cleanBucket.endsWith(".firebasestorage.app")) {
    return `${cleanProject}.appspot.com`;
  }
  if (cleanBucket.endsWith(".appspot.com")) {
    return `${cleanProject}.firebasestorage.app`;
  }
  return null;
}

async function isWebStorageBucketAvailable(bucketName: string): Promise<boolean> {
  const clean = bucketName.trim();
  if (!clean) return false;
  const cached = storageBucketAvailabilityCache.get(clean);
  if (cached !== undefined) return cached;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(
      `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(clean)}/o?maxResults=1`,
      { method: "GET", signal: controller.signal }
    );
    const available = res.status !== 404;
    storageBucketAvailabilityCache.set(clean, available);
    return available;
  } catch {
    storageBucketAvailabilityCache.set(clean, false);
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function shouldFallbackToFirestoreChunks(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = String((err as { code?: unknown }).code || "").toLowerCase();
  const msg = String((err as { message?: unknown }).message || "").toLowerCase();
  return (
    code.includes("bucket-not-found") ||
    code.includes("project-not-found") ||
    code.includes("unknown") ||
    code.includes("retry-limit-exceeded") ||
    code.includes("unauthorized") ||
    code.includes("unauthenticated") ||
    code.includes("canceled") ||
    msg.includes("404") ||
    msg.includes("403") ||
    msg.includes("cors") ||
    msg.includes("network") ||
    msg.includes("not found") ||
    msg.includes("bucket") ||
    msg.includes("not configured")
  );
}

async function uploadToStorageBucket(
  targetStorage: FirebaseStorage,
  objectPath: string,
  file: File,
  safeMime: string,
  uid: string,
  videoId: string,
  onProgress?: (stage: "uploading" | "saving", progress: number) => void
): Promise<string> {
  const storageRef = ref(targetStorage, objectPath);
  return new Promise<string>((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, {
      contentType: safeMime,
      customMetadata: {
        authorId: uid,
        videoId
      }
    });
    const stallTimer = window.setTimeout(() => {
      task.cancel();
      reject(new Error("storage/retry-limit-exceeded: Storage upload timed out or blocked by CORS."));
    }, 15_000);
    let lastBytes = -1;
    task.on(
      "state_changed",
      (snapshot) => {
        if (snapshot.bytesTransferred > lastBytes) {
          lastBytes = snapshot.bytesTransferred;
        }
        if (snapshot.bytesTransferred > 0) {
          window.clearTimeout(stallTimer);
        }
        if (snapshot.totalBytes > 0) {
          onProgress?.("uploading", snapshot.bytesTransferred / snapshot.totalBytes);
        }
      },
      (err) => {
        window.clearTimeout(stallTimer);
        reject(err);
      },
      async () => {
        window.clearTimeout(stallTimer);
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          onProgress?.("uploading", 1);
          resolve(url);
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}

async function deleteMediaChunksBestEffort(
  docRef: DocumentReference,
  videoId: string
): Promise<void> {
  const firestore = requireDb();
  const q = query(collection(docRef, "media_chunks"), where("videoId", "==", videoId));
  const snap = await getDocs(q).catch(() => null);
  if (!snap || snap.empty) return;
  for (let i = 0; i < snap.docs.length; i += 200) {
    const batch = writeBatch(firestore);
    for (const chunkDoc of snap.docs.slice(i, i + 200)) {
      batch.delete(chunkDoc.ref);
    }
    await batch.commit().catch(() => {});
  }
}

export async function uploadAndPublishVideo(params: {
  uid: string;
  authorName: string;
  title: string;
  description?: string;
  category: string;
  videoFile?: File | null;
  externalVideoUrl?: string;
  coverKey?: string;
  thumbnailBase64?: string | null;
  visibility: "public" | "private";
  durationSec: number;
  backgroundTrackId?: string | null;
  backgroundTrackVolume?: number | null;
  onProgress?: (stage: "uploading" | "saving", progress: number) => void;
}): Promise<string> {
  const firestore = requireDb();
  const docRef = doc(collection(firestore, "videos"));
  let uploadedStorageRefPath: string | null = null;
  let uploadedStorageBucketInstance: FirebaseStorage | null = null;
  let resolvedVideoUri: string | undefined = params.externalVideoUrl?.trim() || undefined;
  let fallbackMediaFile: { file: File; mimeType: string; ext: string } | null = null;

  if (params.videoFile) {
    if (params.videoFile.size <= 0) {
      throw new Error("Selected media file is empty.");
    }
    const rawType = (params.videoFile.type || "").toLowerCase().split(";")[0].trim();
    const ext = inferMediaExtensionFromMimeAndName(rawType, params.videoFile.name);
    const safeMime =
      rawType.startsWith("video/") || rawType.startsWith("audio/")
        ? rawType
        : mimeTypeForExtension(ext);

    let storageSucceeded = false;
    const objectPath = `videos/${params.uid}/${docRef.id}.${ext}`;
    const primaryBucket = firebaseWebConfig.storageBucket?.trim() || "";
    const altBucket = resolveAlternateBucketName(primaryBucket, firebaseWebConfig.projectId);

    params.onProgress?.("uploading", 0.01);

    if (storage && primaryBucket) {
      const primaryReady = await isWebStorageBucketAvailable(primaryBucket);
      if (primaryReady) {
        try {
          resolvedVideoUri = await uploadToStorageBucket(
            storage,
            objectPath,
            params.videoFile,
            safeMime,
            params.uid,
            docRef.id,
            params.onProgress
          );
          uploadedStorageRefPath = objectPath;
          uploadedStorageBucketInstance = storage;
          storageSucceeded = true;
        } catch (storageErr) {
          if (!shouldFallbackToFirestoreChunks(storageErr)) {
            throw storageErr;
          }
          storageBucketAvailabilityCache.set(primaryBucket, false);
        }
      }
    }

    if (!storageSucceeded && firebaseApp && altBucket) {
      const altReady = await isWebStorageBucketAvailable(altBucket);
      if (altReady) {
        try {
          const altStorage = getStorage(firebaseApp, `gs://${altBucket}`);
          altStorage.maxUploadRetryTime = 10_000;
          altStorage.maxOperationRetryTime = 10_000;
          resolvedVideoUri = await uploadToStorageBucket(
            altStorage,
            objectPath,
            params.videoFile,
            safeMime,
            params.uid,
            docRef.id,
            params.onProgress
          );
          uploadedStorageRefPath = objectPath;
          uploadedStorageBucketInstance = altStorage;
          storageSucceeded = true;
        } catch (altErr) {
          if (!shouldFallbackToFirestoreChunks(altErr)) {
            throw altErr;
          }
          storageBucketAvailabilityCache.set(altBucket, false);
        }
      }
    }

    if (!storageSucceeded) {
      if (params.videoFile.size > MAX_FIRESTORE_VIDEO_BYTES) {
        const sizeMb = (params.videoFile.size / (1024 * 1024)).toFixed(1);
        throw new Error(
          `File (${sizeMb} MB) exceeds the 24 MB built-in cloud sync limit while Firebase Storage is unavailable from this browser. Pick a file <= 24 MB or paste an https:// video URL.`
        );
      }
      fallbackMediaFile = { file: params.videoFile, mimeType: safeMime, ext };
      resolvedVideoUri = `${FIRESTORE_VIDEO_SCHEME}${docRef.id}?ext=${ext}`;
    }
  }

  const safeDurationSec = Number.isFinite(params.durationSec)
    ? Math.max(0, Math.min(36000, Math.round(params.durationSec)))
    : 15;

  const basePayload: Record<string, unknown> = {
    authorId: params.uid,
    authorName: params.authorName.trim().slice(0, 60) || "Creator",
    title: params.title.trim().slice(0, 120),
    category: params.category,
    visibility: params.visibility,
    likesCount: 0,
    commentsCount: 0,
    durationSec: safeDurationSec,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  if (params.description?.trim()) basePayload.description = params.description.trim().slice(0, 1000);
  if (params.coverKey?.trim()) basePayload.coverKey = params.coverKey.trim().slice(0, 64);
  if (params.thumbnailBase64 && params.thumbnailBase64.length <= 250000) {
    basePayload.thumbnailBase64 = params.thumbnailBase64;
  }
  const cleanBgTrack = params.backgroundTrackId?.trim();
  if (cleanBgTrack && cleanBgTrack !== "none") {
    basePayload.backgroundTrackId = cleanBgTrack.slice(0, 64);
    const safeVol =
      typeof params.backgroundTrackVolume === "number" && Number.isFinite(params.backgroundTrackVolume)
        ? Math.min(100, Math.max(0, Math.round(params.backgroundTrackVolume)))
        : 35;
    basePayload.backgroundTrackVolume = safeVol;
  }

  if (fallbackMediaFile && resolvedVideoUri) {
    let createdParentDoc = false;
    try {
      params.onProgress?.("uploading", 0.03);
      await setDoc(docRef, {
        ...basePayload,
        visibility: "private"
      });
      createdParentDoc = true;

      const buffer = new Uint8Array(await fallbackMediaFile.file.arrayBuffer());
      const totalChunks = Math.ceil(buffer.length / RAW_CHUNK_SIZE_BYTES);
      const chunksCol = collection(docRef, "media_chunks");

      let batch = writeBatch(firestore);
      let pendingInBatch = 0;

      for (let index = 0; index < totalChunks; index++) {
        const start = index * RAW_CHUNK_SIZE_BYTES;
        const end = Math.min(start + RAW_CHUNK_SIZE_BYTES, buffer.length);
        const base64 = encodeUint8ArrayToBase64(buffer.subarray(start, end));
        batch.set(doc(chunksCol, `chunk_${index}`), {
          videoId: docRef.id,
          authorId: params.uid,
          index,
          totalChunks,
          mimeType: fallbackMediaFile.mimeType.slice(0, 64),
          dataBase64: base64,
          createdAt: serverTimestamp()
        });
        pendingInBatch++;
        if (pendingInBatch >= 2 || index === totalChunks - 1) {
          await batch.commit();
          params.onProgress?.("uploading", 0.05 + 0.9 * ((index + 1) / totalChunks));
          batch = writeBatch(firestore);
          pendingInBatch = 0;
        }
      }

      params.onProgress?.("saving", 1);
      await updateDoc(docRef, {
        videoUri: resolvedVideoUri.slice(0, 2000),
        visibility: params.visibility,
        updatedAt: serverTimestamp()
      });
      return docRef.id;
    } catch (err) {
      if (createdParentDoc) {
        await deleteMediaChunksBestEffort(docRef, docRef.id);
        await deleteDoc(docRef).catch(() => {});
      }
      throw err;
    }
  }

  params.onProgress?.("saving", 1);
  if (resolvedVideoUri) basePayload.videoUri = resolvedVideoUri.slice(0, 2000);

  try {
    await setDoc(docRef, basePayload);
    return docRef.id;
  } catch (err) {
    if (uploadedStorageRefPath && uploadedStorageBucketInstance) {
      await deleteObject(ref(uploadedStorageBucketInstance, uploadedStorageRefPath)).catch(() => {});
    }
    throw err;
  }
}

export async function updateVideoBackgroundMusic(
  videoId: string,
  backgroundTrackId: string | null,
  backgroundTrackVolume?: number | null
): Promise<void> {
  const firestore = requireDb();
  const docRef = doc(firestore, "videos", videoId);
  const cleanTrack = backgroundTrackId?.trim();
  const hasTrack = Boolean(cleanTrack && cleanTrack !== "none");
  const safeVol =
    typeof backgroundTrackVolume === "number" && Number.isFinite(backgroundTrackVolume)
      ? Math.min(100, Math.max(0, Math.round(backgroundTrackVolume)))
      : 35;
  await updateDoc(docRef, {
    backgroundTrackId: hasTrack ? cleanTrack!.slice(0, 64) : null,
    backgroundTrackVolume: hasTrack ? safeVol : null,
    updatedAt: serverTimestamp()
  });
}

export async function deleteVideo(videoId: string, videoUri?: string | null): Promise<void> {
  const firestore = requireDb();
  const docRef = doc(firestore, "videos", videoId);
  await deleteMediaChunksBestEffort(docRef, videoId);
  await deleteDoc(docRef);
  if (
    storage &&
    videoUri &&
    (videoUri.startsWith("https://firebasestorage.googleapis.com/") || videoUri.startsWith("gs://"))
  ) {
    await deleteObject(ref(storage, videoUri)).catch(() => {});
  }
}

export function observeIsVideoLiked(
  videoId: string,
  uid: string,
  onData: (liked: boolean) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(doc(firestore, "videos", videoId, "likes", uid), (snap) => {
    onData(snap.exists());
  });
}

export async function toggleVideoLike(videoId: string, uid: string): Promise<void> {
  const firestore = requireDb();
  const videoRef = doc(firestore, "videos", videoId);
  const likeRef = doc(firestore, "videos", videoId, "likes", uid);
  const snap = await getDoc(likeRef);
  const batch = writeBatch(firestore);
  if (snap.exists()) {
    batch.delete(likeRef);
    batch.update(videoRef, { likesCount: increment(-1), updatedAt: serverTimestamp() });
  } else {
    batch.set(likeRef, { userId: uid, createdAt: serverTimestamp() });
    batch.update(videoRef, { likesCount: increment(1), updatedAt: serverTimestamp() });
  }
  await batch.commit();
}

export function observeComments(
  videoId: string,
  onData: (comments: VideoComment[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "videos", videoId, "comments"),
    where("videoId", "==", videoId)
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as VideoComment)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
    onData(list);
  });
}

export async function addComment(
  videoId: string,
  uid: string,
  authorName: string,
  text: string
): Promise<void> {
  const firestore = requireDb();
  const videoRef = doc(firestore, "videos", videoId);
  const commentRef = doc(collection(firestore, "videos", videoId, "comments"));
  const batch = writeBatch(firestore);
  batch.set(commentRef, {
    videoId,
    authorId: uid,
    authorName: authorName.trim().slice(0, 60) || "Creator",
    text: text.trim().slice(0, 500),
    createdAt: serverTimestamp()
  });
  batch.update(videoRef, {
    commentsCount: increment(1),
    updatedAt: serverTimestamp()
  });
  await batch.commit();
}

// --- Real-Time Messaging ---

export function observeChats(
  uid: string,
  onData: (chats: ChatThread[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(collection(firestore, "chats"), where("participantIds", "array-contains", uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as ChatThread)
        .sort(
          (a, b) =>
            (toTimestampMillis(b.lastMessageAt) || toTimestampMillis(b.createdAt)) -
            (toTimestampMillis(a.lastMessageAt) || toTimestampMillis(a.createdAt))
        );
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export async function createChatThread(params: {
  uid: string;
  creatorName: string;
  title: string;
  isGroup: boolean;
  participantIds: string[];
  participantNames: string[];
}): Promise<string> {
  const firestore = requireDb();
  const chatRef = doc(collection(firestore, "chats"));
  const distinctIds = Array.from(new Set([params.uid, ...params.participantIds])).slice(0, 20);
  const distinctNames = Array.from(new Set([params.creatorName, ...params.participantNames])).slice(0, 20);
  await setDoc(chatRef, {
    title: params.title.trim().slice(0, 80) || "Studio Thread",
    isGroup: params.isGroup,
    participantIds: distinctIds,
    participantNames: distinctNames,
    createdBy: params.uid,
    lastMessageText: "Thread started",
    lastMessageSenderId: params.uid,
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  return chatRef.id;
}

export function observeMessages(
  chatId: string,
  uid: string,
  onData: (messages: ChatMessage[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "chats", chatId, "messages"),
    where("participantIds", "array-contains", uid)
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as ChatMessage)
      .sort((a, b) => toTimestampMillis(a.createdAt) - toTimestampMillis(b.createdAt));
    onData(list);
  });
}

export async function sendMessage(params: {
  chatId: string;
  uid: string;
  senderName: string;
  participantIds: string[];
  messageType?: "text" | "image" | "voice" | "call_event";
  text: string;
  imageBase64?: string | null;
  voiceDurationSec?: number | null;
  voiceBase64?: string | null;
  voiceMimeType?: string | null;
}): Promise<void> {
  const firestore = requireDb();
  const chatRef = doc(firestore, "chats", params.chatId);
  const msgRef = doc(collection(firestore, "chats", params.chatId, "messages"));
  const participants = Array.from(new Set([...params.participantIds, params.uid])).slice(0, 20);
  const msgType = params.messageType || "text";
  const safeText = params.text.trim().slice(0, 2000);
  const safeImageBase64 =
    typeof params.imageBase64 === "string" && params.imageBase64.trim().length > 0
      ? params.imageBase64.trim()
      : null;
  const safeVoiceBase64 =
    typeof params.voiceBase64 === "string" && params.voiceBase64.trim().length > 0
      ? params.voiceBase64.trim()
      : null;
  const safeVoiceMimeType = (() => {
    const base = (params.voiceMimeType || "").split(";")[0].trim().toLowerCase();
    return /^audio\/[a-z0-9.+-]+$/.test(base) && base.length <= 64 ? base : "audio/webm";
  })();
  const safeVoiceDurationSec =
    typeof params.voiceDurationSec === "number" && Number.isFinite(params.voiceDurationSec)
      ? Math.max(0, Math.min(600, Math.round(params.voiceDurationSec)))
      : null;

  if (safeImageBase64 && safeImageBase64.length > 250000) {
    throw new Error("Photo is too large to send. Please pick a smaller image.");
  }
  if (safeVoiceBase64 && safeVoiceBase64.length > 600000) {
    throw new Error("Voice note is too large to send. Keep voice notes under 2 minutes.");
  }

  const previewText =
    msgType === "image"
      ? safeText
        ? `Photo: ${safeText}`.slice(0, 500)
        : "Shared photo"
      : msgType === "voice"
        ? `Voice note (${safeVoiceDurationSec ?? 0}s)`.slice(0, 500)
        : (safeText || "Message").slice(0, 500);

  const payload: Record<string, unknown> = {
    chatId: params.chatId,
    senderId: params.uid,
    senderName: params.senderName.trim().slice(0, 60) || "Creator",
    messageType: msgType,
    text: safeText,
    participantIds: participants,
    isRead: false,
    createdAt: serverTimestamp()
  };

  if (safeImageBase64) {
    payload.imageBase64 = safeImageBase64;
  }
  if (safeVoiceDurationSec !== null) {
    payload.voiceDurationSec = safeVoiceDurationSec;
  }
  if (safeVoiceBase64) {
    payload.voiceBase64 = safeVoiceBase64;
    payload.voiceMimeType = safeVoiceMimeType;
  }

  const batch = writeBatch(firestore);
  batch.set(msgRef, payload);
  batch.update(chatRef, {
    lastMessageText: previewText,
    lastMessageSenderId: params.uid,
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  await batch.commit();
}

export async function toggleMessageReaction(params: {
  chatId: string;
  messageId: string;
  uid: string;
  emoji: string;
}): Promise<void> {
  const firestore = requireDb();
  const chatId = params.chatId.trim();
  const messageId = params.messageId.trim();
  const uid = params.uid.trim();
  const emoji = params.emoji;
  if (!chatId || !messageId || !uid) {
    throw new Error("Invalid chat message reference.");
  }
  if (!(CHAT_REACTION_EMOJIS as readonly string[]).includes(emoji)) {
    throw new Error("Unsupported reaction emoji.");
  }

  const msgRef = doc(firestore, "chats", chatId, "messages", messageId);
  await runTransaction(firestore, async (tx) => {
    const snap = await tx.get(msgRef);
    if (!snap.exists()) {
      throw new Error("Message no longer exists.");
    }
    const raw = snap.data()?.reactions as Record<string, unknown> | undefined;
    const nextReactions: Record<string, string[]> = {};
    if (raw && typeof raw === "object") {
      for (const allowedEmoji of CHAT_REACTION_EMOJIS) {
        const list = raw[allowedEmoji];
        if (Array.isArray(list)) {
          const clean = Array.from(
            new Set(list.filter((v): v is string => typeof v === "string" && v.trim().length > 0))
          ).slice(0, 20);
          if (clean.length > 0) {
            nextReactions[allowedEmoji] = clean;
          }
        }
      }
    }

    const currentList = nextReactions[emoji] || [];
    const nextList = currentList.includes(uid)
      ? currentList.filter((id) => id !== uid)
      : Array.from(new Set([...currentList, uid])).slice(0, 20);

    if (nextList.length === 0) {
      delete nextReactions[emoji];
    } else {
      nextReactions[emoji] = nextList;
    }

    tx.update(msgRef, { reactions: nextReactions });
  });
}

// --- Audio & Video Calling ---

export function observeCallSessions(
  uid: string,
  onData: (sessions: CallSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "call_sessions"),
    where("participantIds", "array-contains", uid)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as CallSession)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export async function createCallSession(
  uid: string,
  hostName: string,
  callType: "audio" | "video" | "group",
  invitedParticipantIds: string[] = [],
  invitedParticipantNames: string[] = [],
  backgroundTrackId?: string | null,
  backgroundTrackVolume?: number | null
): Promise<CallSession> {
  const firestore = requireDb();
  const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  const code = `PULSE-${suffix}`;
  const cleanName = hostName.trim().slice(0, 60) || "Creator";
  const mergedIds = Array.from(
    new Set([uid, ...invitedParticipantIds.map((id) => id.trim()).filter(Boolean)])
  ).slice(0, 12);
  const mergedNames = Array.from(
    new Set([cleanName, ...invitedParticipantNames.map((n) => n.trim()).filter(Boolean)])
  ).slice(0, 12);
  const cleanTrack = backgroundTrackId?.trim();
  const hasTrack = Boolean(cleanTrack && cleanTrack !== "none");
  const safeVol =
    typeof backgroundTrackVolume === "number" && Number.isFinite(backgroundTrackVolume)
      ? Math.min(100, Math.max(0, Math.round(backgroundTrackVolume)))
      : 35;

  const payload: Record<string, unknown> = {
    hostId: uid,
    hostName: cleanName,
    roomCode: code,
    callType,
    status: "ringing",
    participantIds: mergedIds,
    participantNames: mergedNames,
    durationSec: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  if (hasTrack) {
    payload.backgroundTrackId = cleanTrack!.slice(0, 64);
    payload.backgroundTrackVolume = safeVol;
  }

  await setDoc(doc(firestore, "call_sessions", code), payload);
  return {
    id: code,
    hostId: uid,
    hostName: cleanName,
    roomCode: code,
    callType,
    status: "ringing",
    participantIds: mergedIds,
    participantNames: mergedNames,
    backgroundTrackId: hasTrack ? cleanTrack!.slice(0, 64) : null,
    backgroundTrackVolume: hasTrack ? safeVol : null,
    durationSec: 0
  };
}

export async function updateCallSessionBackgroundMusic(
  callId: string,
  backgroundTrackId: string | null,
  backgroundTrackVolume?: number | null
): Promise<void> {
  const firestore = requireDb();
  const cleanTrack = backgroundTrackId?.trim();
  const hasTrack = Boolean(cleanTrack && cleanTrack !== "none");
  const safeVol =
    typeof backgroundTrackVolume === "number" && Number.isFinite(backgroundTrackVolume)
      ? Math.min(100, Math.max(0, Math.round(backgroundTrackVolume)))
      : 35;
  await updateDoc(doc(firestore, "call_sessions", callId), {
    backgroundTrackId: hasTrack ? cleanTrack!.slice(0, 64) : null,
    backgroundTrackVolume: hasTrack ? safeVol : null,
    updatedAt: serverTimestamp()
  });
}

export async function joinCallSession(
  roomCode: string,
  uid: string,
  userName: string
): Promise<CallSession> {
  const firestore = requireDb();
  const normalized = roomCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (normalized.length < 4 || normalized.length > 32) {
    throw new Error("Room code must be 4-32 characters.");
  }
  const callRef = doc(firestore, "call_sessions", normalized);
  const snap = await getDoc(callRef);
  if (!snap.exists()) {
    throw new Error(`No active call room found for ${normalized}`);
  }
  const session = { id: snap.id, ...snap.data() } as CallSession;
  if (session.status === "ended") {
    throw new Error("This call session has already ended.");
  }
  const existingIds = Array.isArray(session.participantIds) ? session.participantIds : [];
  const updatedIds = existingIds.includes(uid)
    ? Array.from(new Set(existingIds)).slice(0, 12)
    : [...Array.from(new Set(existingIds)).slice(0, 11), uid];
  const safeUserName = (userName.trim() || "Guest").slice(0, 60);
  const updatedNames = Array.from(
    new Set([...(session.participantNames || []), safeUserName])
  ).slice(0, 12);
  await updateDoc(callRef, {
    participantIds: updatedIds,
    participantNames: updatedNames,
    status: "active",
    updatedAt: serverTimestamp()
  });
  return { ...session, participantIds: updatedIds, participantNames: updatedNames, status: "active" };
}

export async function endCallSession(callId: string, durationSec: number): Promise<void> {
  const firestore = requireDb();
  const callRef = doc(firestore, "call_sessions", callId);
  try {
    await updateDoc(callRef, {
      status: "ended",
      durationSec: Math.max(0, Math.min(86400, Math.round(durationSec))),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    try {
      const snap = await getDoc(callRef);
      if (snap.exists() && snap.data()?.status === "ended") {
        return;
      }
    } catch {
      // Fall through to original error if read fails
    }
    throw err;
  }
}

export async function declineCallSession(callId: string): Promise<void> {
  await endCallSession(callId, 0);
}

export function observeCallSignals(
  callId: string,
  recipientUid: string,
  onData: (signals: CallSignal[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "call_sessions", callId, "signals"),
    where("recipientId", "==", recipientUid)
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as CallSignal)
      .sort((a, b) => toTimestampMillis(a.createdAt) - toTimestampMillis(b.createdAt));
    onData(list);
  });
}

export async function sendCallSignal(params: {
  callId: string;
  senderId: string;
  recipientId: string;
  type: "offer" | "answer" | "candidate";
  sdp?: string | null;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  candidate?: string | null;
}): Promise<void> {
  const firestore = requireDb();
  const normalizedCallId = params.callId.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (normalizedCallId.length < 4 || normalizedCallId.length > 32) {
    throw new Error("Invalid callId for signaling.");
  }
  const signalRef = doc(collection(firestore, "call_sessions", normalizedCallId, "signals"));
  const payload: Record<string, unknown> = {
    callId: normalizedCallId,
    senderId: params.senderId,
    recipientId: params.recipientId,
    type: params.type,
    createdAt: serverTimestamp()
  };
  if (params.sdp != null) payload.sdp = params.sdp.slice(0, 32768);
  if (params.sdpMid != null) payload.sdpMid = params.sdpMid.slice(0, 64);
  if (params.sdpMLineIndex != null) {
    payload.sdpMLineIndex = Math.max(0, Math.min(32, Math.round(params.sdpMLineIndex)));
  }
  if (params.candidate != null) payload.candidate = params.candidate.slice(0, 2048);
  await setDoc(signalRef, payload);
}

// --- Admin Panel & RBAC Moderation ---

export function observeIsAdminDoc(
  uid: string,
  onData: (isAdmin: boolean) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    doc(firestore, "admins", uid),
    (snap) => onData(snap.exists()),
    () => onData(false)
  );
}

export function observeAdmins(
  onData: (admins: AdminRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "admins"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as AdminRecord)
        .sort((a, b) =>
          (a.displayName || "").toLowerCase().localeCompare((b.displayName || "").toLowerCase())
        );
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeAllUsersForAdmin(
  onData: (users: UserAccount[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "users"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as UserAccount)
        .sort((a, b) =>
          (a.displayName || "").toLowerCase().localeCompare((b.displayName || "").toLowerCase())
        );
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeAllCreatorsForAdmin(
  onData: (creators: CreatorProfile[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "creators"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as CreatorProfile)
        .sort((a, b) =>
          (a.displayName || "").toLowerCase().localeCompare((b.displayName || "").toLowerCase())
        );
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeAllVideosForAdmin(
  onData: (videos: PublishedVideo[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "videos"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as PublishedVideo)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeAllCallSessionsForAdmin(
  onData: (sessions: CallSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "call_sessions"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as CallSession)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export async function adminUpdateVideoVisibility(
  videoId: string,
  visibility: "public" | "private"
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "videos", videoId), {
    visibility,
    updatedAt: serverTimestamp()
  });
}

export async function adminUpdateCreatorModeration(
  creatorId: string,
  isDiscoverable: boolean,
  status: string
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "creators", creatorId), {
    isDiscoverable,
    status,
    updatedAt: serverTimestamp()
  });
}

export async function adminDeleteCallSession(callId: string): Promise<void> {
  const firestore = requireDb();
  await deleteDoc(doc(firestore, "call_sessions", callId));
}

export async function adminGrantRole(params: {
  targetUid: string;
  displayName: string;
  email: string;
  role: "super_admin" | "moderator";
  grantedByUid: string;
}): Promise<void> {
  const firestore = requireDb();
  const cleanUid = params.targetUid.trim();
  if (!cleanUid) throw new Error("Valid User UID is required.");
  await setDoc(doc(firestore, "admins", cleanUid), {
    userId: cleanUid,
    displayName: params.displayName.trim().slice(0, 60) || "Studio Moderator",
    email: params.email.trim().slice(0, 254),
    role: params.role,
    grantedBy: params.grantedByUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function adminRevokeRole(targetUid: string): Promise<void> {
  const firestore = requireDb();
  await deleteDoc(doc(firestore, "admins", targetUid));
}

// --- Account Device Registry & Admin-Only Remote Camera/Microphone Studio ---

const WEB_DEVICE_ID_STORAGE_KEY = "pulsecast_web_device_install_id";
export const DEVICE_ONLINE_WINDOW_MS = 3 * 60 * 1000;

export function resolveIsDeviceOnline(
  device: Pick<RegisteredDevice, "isOnline" | "lastSeenAt" | "updatedAt">,
  nowMs: number = Date.now()
): boolean {
  return resolveIsUserOnline(
    device.isOnline,
    device.lastSeenAt,
    device.updatedAt,
    nowMs,
    DEVICE_ONLINE_WINDOW_MS
  );
}

export function getOrCreateWebDeviceId(uid: string): string {
  let installId = "";
  try {
    const existing = window.localStorage.getItem(WEB_DEVICE_ID_STORAGE_KEY) || "";
    if (/^[a-zA-Z0-9_-]{6,32}$/.test(existing)) {
      installId = existing;
    } else {
      const randomPart =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
          : Math.random().toString(36).slice(2, 14);
      installId = `web_${randomPart}`;
      window.localStorage.setItem(WEB_DEVICE_ID_STORAGE_KEY, installId);
    }
  } catch {
    installId = "web_session";
  }
  const cleanUid = uid.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return `${cleanUid}_${installId}`;
}

export function getWebDeviceName(): string {
  if (typeof navigator === "undefined") return "Web Browser";
  const ua = navigator.userAgent || "";
  const browser = ua.includes("Edg")
    ? "Edge"
    : ua.includes("Chrome")
      ? "Chrome"
      : ua.includes("Firefox")
        ? "Firefox"
        : ua.includes("Safari")
          ? "Safari"
          : "Browser";
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac/i.test(ua)
          ? "Mac"
          : /Linux/i.test(ua)
            ? "Linux"
            : "Web";
  return `${browser} · ${os}`.slice(0, 80);
}

export async function registerOrHeartbeatWebDevice(params: {
  deviceId: string;
  uid: string;
  ownerName: string;
  ownerEmail: string;
  isOnline: boolean;
  remoteStudioReady?: boolean;
}): Promise<void> {
  const firestore = requireDb();
  const docRef = doc(firestore, "devices", params.deviceId);
  const cleanOwnerName = params.ownerName.trim().slice(0, 60) || "Creator";
  const cleanOwnerEmail = params.ownerEmail.trim().slice(0, 254);
  const cleanDeviceName = getWebDeviceName();
  const snap = await getDoc(docRef);
  if (snap.exists()) {
    const payload: Record<string, unknown> = {
      ownerName: cleanOwnerName,
      ownerEmail: cleanOwnerEmail,
      deviceName: cleanDeviceName,
      isOnline: params.isOnline,
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    if (typeof params.remoteStudioReady === "boolean") {
      payload.remoteStudioReady = params.remoteStudioReady;
    }
    await updateDoc(docRef, payload);
  } else {
    await setDoc(docRef, {
      deviceId: params.deviceId,
      userId: params.uid,
      ownerName: cleanOwnerName,
      ownerEmail: cleanOwnerEmail,
      deviceName: cleanDeviceName,
      platform: "web",
      isOnline: params.isOnline,
      remoteStudioReady: params.remoteStudioReady ?? true,
      lastSeenAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }
}

export async function setDeviceRemoteStudioReady(
  deviceId: string,
  ready: boolean
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "devices", deviceId), {
    remoteStudioReady: ready,
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export function observeMyDevice(
  deviceId: string,
  onData: (device: RegisteredDevice | null) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(doc(firestore, "devices", deviceId), (snap) => {
    onData(snap.exists() ? ({ id: snap.id, ...snap.data() } as RegisteredDevice) : null);
  });
}

export function observeAllDevicesForAdmin(
  onData: (devices: RegisteredDevice[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "devices"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as RegisteredDevice)
        .sort((a, b) => {
          const onlineDiff =
            Number(resolveIsDeviceOnline(b)) - Number(resolveIsDeviceOnline(a));
          if (onlineDiff !== 0) return onlineDiff;
          return toTimestampMillis(b.lastSeenAt) - toTimestampMillis(a.lastSeenAt);
        });
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeRemoteSessionsForTarget(
  uid: string,
  deviceId: string,
  onData: (sessions: RemoteDeviceSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "remote_device_sessions"),
    where("targetUserId", "==", uid)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as RemoteDeviceSession)
        .filter((s) => s.targetDeviceId === deviceId || !s.targetDeviceId)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeRemoteSessionsForAdmin(
  onData: (sessions: RemoteDeviceSession[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    collection(firestore, "remote_device_sessions"),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as RemoteDeviceSession)
        .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (err) => onError?.(err)
  );
}

export function observeRemoteSession(
  sessionId: string,
  onData: (session: RemoteDeviceSession | null) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(doc(firestore, "remote_device_sessions", sessionId), (snap) => {
    onData(snap.exists() ? ({ id: snap.id, ...snap.data() } as RemoteDeviceSession) : null);
  });
}

export async function adminRequestRemoteDeviceSession(params: {
  adminId: string;
  adminName: string;
  targetDevice: RegisteredDevice;
}): Promise<RemoteDeviceSession> {
  const firestore = requireDb();
  const randomCode =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()
      : Math.random().toString(36).substring(2, 10).toUpperCase();
  const sessionId = `REM-${randomCode}`;
  const cleanAdminName = params.adminName.trim().slice(0, 60) || "Administrator";
  const cleanDeviceName = params.targetDevice.deviceName.trim().slice(0, 80) || "Device";

  await setDoc(doc(firestore, "remote_device_sessions", sessionId), {
    sessionId,
    adminId: params.adminId,
    adminName: cleanAdminName,
    targetUserId: params.targetDevice.userId,
    targetDeviceId: params.targetDevice.deviceId,
    targetDeviceName: cleanDeviceName,
    status: "pending_approval",
    consentGranted: false,
    cameraEnabled: true,
    micEnabled: true,
    cameraFacing: "front",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  return {
    id: sessionId,
    sessionId,
    adminId: params.adminId,
    adminName: cleanAdminName,
    targetUserId: params.targetDevice.userId,
    targetDeviceId: params.targetDevice.deviceId,
    targetDeviceName: cleanDeviceName,
    status: "pending_approval",
    consentGranted: false,
    cameraEnabled: true,
    micEnabled: true,
    cameraFacing: "front"
  };
}

export async function respondToRemoteDeviceSession(
  sessionId: string,
  approve: boolean
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "remote_device_sessions", sessionId), {
    status: approve ? "active" : "declined",
    consentGranted: approve,
    updatedAt: serverTimestamp()
  });
}

export async function targetStopRemoteDeviceSession(sessionId: string): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "remote_device_sessions", sessionId), {
    status: "ended",
    consentGranted: false,
    updatedAt: serverTimestamp()
  });
}

export async function adminEndRemoteDeviceSession(sessionId: string): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "remote_device_sessions", sessionId), {
    status: "ended",
    updatedAt: serverTimestamp()
  });
}

export async function adminUpdateRemoteDeviceControls(
  sessionId: string,
  controls: {
    cameraEnabled: boolean;
    micEnabled: boolean;
    cameraFacing: "front" | "back";
  }
): Promise<void> {
  const firestore = requireDb();
  await updateDoc(doc(firestore, "remote_device_sessions", sessionId), {
    status: "active",
    cameraEnabled: controls.cameraEnabled,
    micEnabled: controls.micEnabled,
    cameraFacing: controls.cameraFacing === "back" ? "back" : "front",
    updatedAt: serverTimestamp()
  });
}

export function observeRemoteDeviceSignals(
  sessionId: string,
  recipientRole: "admin" | "device",
  onData: (signals: RemoteDeviceSignal[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, "remote_device_sessions", sessionId, "signals"),
    where("recipientRole", "==", recipientRole)
  );
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as RemoteDeviceSignal)
      .sort((a, b) => toTimestampMillis(a.createdAt) - toTimestampMillis(b.createdAt));
    onData(list);
  });
}

export async function sendRemoteDeviceSignal(params: {
  sessionId: string;
  senderId: string;
  senderRole: "admin" | "device";
  recipientRole: "admin" | "device";
  type: "offer" | "answer" | "candidate";
  sdp?: string | null;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  candidate?: string | null;
}): Promise<void> {
  const firestore = requireDb();
  const signalRef = doc(
    collection(firestore, "remote_device_sessions", params.sessionId, "signals")
  );
  const payload: Record<string, unknown> = {
    sessionId: params.sessionId,
    senderId: params.senderId,
    senderRole: params.senderRole,
    recipientRole: params.recipientRole,
    type: params.type,
    createdAt: serverTimestamp()
  };
  if (params.sdp != null) payload.sdp = params.sdp.slice(0, 32768);
  if (params.sdpMid != null) payload.sdpMid = params.sdpMid.slice(0, 64);
  if (params.sdpMLineIndex != null) {
    payload.sdpMLineIndex = Math.max(0, Math.min(32, Math.round(params.sdpMLineIndex)));
  }
  if (params.candidate != null) payload.candidate = params.candidate.slice(0, 2048);
  await setDoc(signalRef, payload);
}

export function observePublicAppConfig(
  onData: (config: PublicAppConfig | null) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    doc(firestore, "app_config", "public"),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ id: snap.id, ...snap.data() } as PublicAppConfig);
    },
    () => {
      onData(null);
    }
  );
}

export async function adminSavePublicAppConfig(params: {
  webBaseUrl: string;
  turnUrls: string[];
  turnUsername?: string;
  turnCredential?: string;
  updatedBy: string;
}): Promise<void> {
  const firestore = requireDb();
  const baseUrl =
    params.webBaseUrl.trim().startsWith("https://") &&
    params.webBaseUrl.trim().length >= 8 &&
    params.webBaseUrl.trim().length <= 256
      ? params.webBaseUrl.trim()
      : "https://callsync-ten.vercel.app";
  const cleanTurnUrls = params.turnUrls
    .map((u) => u.trim())
    .filter((u) => u.length >= 8 && u.length <= 256 && /^(turn|turns|stun):[^\s]+$/.test(u))
    .slice(0, 8);
  const payload: Record<string, unknown> = {
    webBaseUrl: baseUrl,
    turnUrls: cleanTurnUrls,
    updatedBy: params.updatedBy.trim(),
    updatedAt: serverTimestamp()
  };
  const username = params.turnUsername?.trim().slice(0, 256);
  const credential = params.turnCredential?.trim().slice(0, 512);
  if (username) payload.turnUsername = username;
  if (credential) payload.turnCredential = credential;
  await setDoc(doc(firestore, "app_config", "public"), payload);
}


