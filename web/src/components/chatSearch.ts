import type { ChatThread, CreatorProfile } from "../types";

export function buildCreatorLookup(creators: CreatorProfile[]): Map<string, CreatorProfile> {
  const map = new Map<string, CreatorProfile>();
  for (const creator of creators) {
    if (creator.userId) {
      map.set(creator.userId, creator);
    }
  }
  return map;
}

export function resolveThreadParticipants(
  chat: ChatThread,
  currentUid: string,
  creatorsById?: Map<string, CreatorProfile>
): string[] {
  const names: string[] = [];
  const seenLower = new Set<string>();

  const pushName = (raw?: string | null) => {
    const clean = (raw || "").trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seenLower.has(key)) {
      seenLower.add(key);
      names.push(clean);
    }
  };

  if (Array.isArray(chat.participantNames)) {
    for (const name of chat.participantNames) {
      pushName(name);
    }
  }

  if (creatorsById && Array.isArray(chat.participantIds)) {
    for (const pid of chat.participantIds) {
      if (pid === currentUid) continue;
      const profile = creatorsById.get(pid);
      if (profile) {
        pushName(profile.displayName);
      }
    }
  }

  return names;
}

export function matchesChatThreadQuery(
  chat: ChatThread,
  rawQuery: string,
  creatorsById?: Map<string, CreatorProfile>
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  if ((chat.title || "").toLowerCase().includes(q)) {
    return true;
  }

  if ((chat.lastMessageText || "").toLowerCase().includes(q)) {
    return true;
  }

  if (
    Array.isArray(chat.participantNames) &&
    chat.participantNames.some((name) => (name || "").toLowerCase().includes(q))
  ) {
    return true;
  }

  if (creatorsById && Array.isArray(chat.participantIds)) {
    for (const pid of chat.participantIds) {
      const profile = creatorsById.get(pid);
      if (!profile) continue;
      const cleanHandle = (profile.handle || "").trim().toLowerCase();
      if (
        (profile.displayName || "").toLowerCase().includes(q) ||
        (cleanHandle.length > 0 && (cleanHandle.includes(q) || `@${cleanHandle}`.includes(q)))
      ) {
        return true;
      }
    }
  }

  return false;
}
