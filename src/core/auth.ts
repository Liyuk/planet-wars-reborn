export interface UserProfile {
  userId: string;
  nickname: string;
  token: string;
  createdAt: number;
  username?: string;
}

const STORAGE_KEY = 'planet_wars_user_profile_v1';

function hasStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

/**
 * Strips HTML tags, angle brackets, and ASCII control characters, then trims and truncates.
 */
export function sanitizeText(str: string, maxLen: number): string {
  if (typeof str !== 'string') return '';
  const cleaned = str
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim();
  if (maxLen <= 0) return '';
  return cleaned.slice(0, maxLen);
}

function sanitizeUsername(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = sanitizeText(raw, 24).toLowerCase();
  return clean ? clean : undefined;
}

function saveProfile(profile: UserProfile): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore quota or storage errors
  }
}

export function saveAuthProfile(profile: UserProfile): UserProfile {
  const username = sanitizeUsername(profile.username);
  const clean: UserProfile = {
    userId: sanitizeText(profile.userId, 64) || generateId('usr'),
    nickname: sanitizeText(profile.nickname, 24) || username || 'Commander',
    token: sanitizeText(profile.token, 128) || generateId('tok'),
    createdAt: Number.isFinite(profile.createdAt) ? profile.createdAt : Date.now(),
    ...(username ? { username } : {}),
  };
  saveProfile(clean);
  return clean;
}

export function loadUserProfile(): UserProfile | null {
  if (!hasStorage()) return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UserProfile>;
    if (
      typeof parsed.userId !== 'string' ||
      typeof parsed.nickname !== 'string' ||
      typeof parsed.token !== 'string' ||
      typeof parsed.createdAt !== 'number'
    ) {
      return null;
    }
    const username = sanitizeUsername(parsed.username);
    return {
      userId: sanitizeText(parsed.userId, 64),
      nickname: sanitizeText(parsed.nickname, 24) || 'Commander',
      token: sanitizeText(parsed.token, 128),
      createdAt: parsed.createdAt,
      ...(username ? { username } : {}),
    };
  } catch {
    return null;
  }
}

export function loginOrRegister(nickname: string): UserProfile {
  const existing = loadUserProfile();
  const cleanName = sanitizeText(nickname, 24) || '星际指挥官';
  if (existing) {
    const updated: UserProfile = {
      ...existing,
      nickname: cleanName,
    };
    saveProfile(updated);
    return updated;
  }
  const profile: UserProfile = {
    userId: generateId('usr'),
    nickname: cleanName,
    token: generateId('tok'),
    createdAt: Date.now(),
  };
  saveProfile(profile);
  return profile;
}

export function updateNickname(nickname: string): UserProfile {
  const cleanName = sanitizeText(nickname, 24) || '星际指挥官';
  const existing = loadUserProfile();
  if (!existing) {
    return loginOrRegister(cleanName);
  }
  const updated: UserProfile = {
    ...existing,
    nickname: cleanName,
  };
  saveProfile(updated);
  return updated;
}

export function updateUserId(newUserId: string): UserProfile | null {
  const cleanId = sanitizeText(newUserId, 64);
  const existing = loadUserProfile();
  if (!existing || !cleanId) {
    return existing;
  }
  if (existing.userId === cleanId) {
    return existing;
  }
  const updated: UserProfile = {
    ...existing,
    userId: cleanId,
  };
  saveProfile(updated);
  return updated;
}

export function logoutUser(): void {
  if (!hasStorage()) return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function exportUserToken(profile: UserProfile): string {
  return JSON.stringify(
    {
      userId: profile.userId,
      nickname: profile.nickname,
      token: profile.token,
      createdAt: profile.createdAt,
      ...(profile.username ? { username: profile.username } : {}),
    },
    null,
    2
  );
}

export function importUserToken(json: string): UserProfile | null {
  try {
    const parsed = JSON.parse(json) as Partial<UserProfile>;
    if (
      typeof parsed.userId !== 'string' ||
      typeof parsed.nickname !== 'string' ||
      typeof parsed.token !== 'string' ||
      typeof parsed.createdAt !== 'number' ||
      !Number.isFinite(parsed.createdAt)
    ) {
      return null;
    }
    const userId = sanitizeText(parsed.userId, 64);
    const nickname = sanitizeText(parsed.nickname, 24);
    const token = sanitizeText(parsed.token, 128);
    if (!userId || !nickname || !token) {
      return null;
    }
    const username = sanitizeUsername(parsed.username);
    const profile: UserProfile = {
      userId,
      nickname,
      token,
      createdAt: parsed.createdAt,
      ...(username ? { username } : {}),
    };
    saveProfile(profile);
    return profile;
  } catch {
    return null;
  }
}
