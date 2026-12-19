import { loadUserProfile, sanitizeText, updateUserId, type UserProfile } from '../core/auth';
import type { ProgressionState } from '../core/progression';
import {
  COMMUNITY_DEMO_SCRIPTS,
  normalizeStrategyConfig,
  validateCustomScript,
  type StrategyConfig,
} from '../core/customBot';

export interface UploadedScript {
  id: string;
  userId: string;
  authorName: string;
  name: string;
  description: string;
  mode: 'config' | 'js';
  strategyConfig?: StrategyConfig;
  code?: string;
  wins: number;
  losses: number;
  draws: number;
  elo: number;
  updatedAt: number;
  isBot?: boolean;
  isAgent?: boolean;
  agentModel?: string;
}

export interface LeaderboardEntry {
  id: string;
  userId?: string;
  nickname: string;
  botId: string;
  turns: number;
  score: number;
  createdAt: number;
  isBot?: boolean;
  isAgent?: boolean;
}

export interface UploadScriptInput {
  id?: string;
  userId: string;
  token?: string;
  authorName: string;
  name: string;
  description: string;
  mode: 'config' | 'js';
  strategyConfig?: StrategyConfig;
  code?: string;
  isBot?: boolean;
  isAgent?: boolean;
  agentModel?: string;
}

export interface SubmitScoreInput {
  userId?: string;
  token?: string;
  nickname: string;
  botId: string;
  turns: number;
  score: number;
  isBot?: boolean;
  isAgent?: boolean;
}

export interface SpireLeaderboardEntry {
  id: string;
  userId?: string;
  nickname: string;
  ngPlus?: number;
  floor: number;
  turns: number;
  relicCount: number;
  pilotName?: string;
  isBot?: boolean;
  isAgent?: boolean;
  createdAt: number;
}

export interface SubmitSpireInput {
  userId?: string;
  token?: string;
  nickname: string;
  ngPlus?: number;
  floor: number;
  turns: number;
  relicCount: number;
  pilotName?: string;
  isBot?: boolean;
  isAgent?: boolean;
}

interface LocalUserRecord {
  userId: string;
  token: string;
  nickname: string;
  createdAt: number;
}

const LOCAL_SCRIPTS_KEY = 'planet_wars_local_scripts_v1';
const LOCAL_LEADERBOARD_KEY = 'planet_wars_local_leaderboard_v1';
const LOCAL_SPIRE_LEADERBOARD_KEY = 'pw_local_spire_lb_v1';
const LOCAL_USERS_KEY = 'pw_local_users_v1';

export const DEFAULT_PVE_LEADERBOARD: LeaderboardEntry[] = [
  {
    id: 'bench-lv9-archon',
    userId: 'bot_bench_archon_prime',
    isBot: true,
    nickname: 'Archon_Prime',
    botId: 'hydrogen-minimax',
    turns: 140,
    score: 2480,
    createdAt: 1735000000000,
  },
  {
    id: 'bench-lv9-vortex',
    userId: 'bot_bench_vortex_ai',
    isBot: true,
    nickname: 'Vortex_AI',
    botId: 'sol-voronoi',
    turns: 118,
    score: 2310,
    createdAt: 1735010000000,
  },
  {
    id: 'bench-lv8-blitz',
    userId: 'bot_bench_nova_tactician',
    isBot: true,
    nickname: 'Nova_Tactician',
    botId: 'deepseek-blitz',
    turns: 96,
    score: 2120,
    createdAt: 1735020000000,
  },
  {
    id: 'bench-lv7-hawk',
    userId: 'bot_bench_cyberhawk',
    isBot: true,
    nickname: 'CyberHawk',
    botId: 'hydrogen-champion',
    turns: 84,
    score: 1890,
    createdAt: 1735030000000,
  },
  {
    id: 'bench-lv6-bastion',
    userId: 'bot_bench_ironbastion',
    isBot: true,
    nickname: 'IronBastion',
    botId: 'overlord',
    turns: 68,
    score: 1640,
    createdAt: 1735040000000,
  },
  {
    id: 'bench-lv5-weaver',
    userId: 'bot_bench_starweaver',
    isBot: true,
    nickname: 'StarWeaver',
    botId: 'strategist',
    turns: 52,
    score: 1380,
    createdAt: 1735050000000,
  },
  {
    id: 'bench-lv3-scout',
    userId: 'bot_bench_nebulascout',
    isBot: true,
    nickname: 'NebulaScout',
    botId: 'prospector',
    turns: 41,
    score: 1120,
    createdAt: 1735060000000,
  },
  {
    id: 'bench-lv1-cadet',
    userId: 'bot_bench_cadet_zero',
    isBot: true,
    nickname: 'Cadet_Zero',
    botId: 'random',
    turns: 34,
    score: 880,
    createdAt: 1735070000000,
  },
];

function getWorkerBaseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const raw = env?.VITE_WORKER_API_URL ?? '';
    return raw.trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isWorkerConfigured(): boolean {
  return getWorkerBaseUrl().length > 0;
}

function hasStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function loadLocalScripts(): UploadedScript[] {
  const demoIds = new Set(COMMUNITY_DEMO_SCRIPTS.map((s) => s.id));
  const cloneDemos = () => COMMUNITY_DEMO_SCRIPTS.map((s) => ({ ...s }));
  if (!hasStorage()) return cloneDemos();
  try {
    const raw = localStorage.getItem(LOCAL_SCRIPTS_KEY);
    if (!raw) {
      return cloneDemos();
    }
    const parsed = JSON.parse(raw) as UploadedScript[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return cloneDemos();
    }
    const existingIds = new Set(parsed.map((s) => s.id));
    const missingDemos = COMMUNITY_DEMO_SCRIPTS.filter((d) => !existingIds.has(d.id)).map((s) => ({ ...s }));
    return [...parsed, ...missingDemos].filter((s) => s && typeof s.id === 'string' && (demoIds.has(s.id) || s.userId));
  } catch {
    return cloneDemos();
  }
}

function saveLocalScripts(scripts: UploadedScript[]): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(LOCAL_SCRIPTS_KEY, JSON.stringify(scripts.slice(0, 100)));
  } catch {
    // Ignore storage errors
  }
}

function deduplicateLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  const byUser = new Map<string, LeaderboardEntry>();
  const anonymous: LeaderboardEntry[] = [];

  for (const entry of entries) {
    if (entry.userId) {
      const existing = byUser.get(entry.userId);
      if (!existing || entry.score > existing.score) {
        byUser.set(entry.userId, entry);
      }
    } else {
      anonymous.push(entry);
    }
  }

  return [...byUser.values(), ...anonymous]
    .sort((a, b) => b.score - a.score)
    .slice(0, 100);
}

function loadLocalLeaderboard(): LeaderboardEntry[] {
  if (!hasStorage()) return deduplicateLeaderboard([...DEFAULT_PVE_LEADERBOARD]);
  try {
    const raw = localStorage.getItem(LOCAL_LEADERBOARD_KEY);
    if (!raw) return deduplicateLeaderboard([...DEFAULT_PVE_LEADERBOARD]);
    const parsed = JSON.parse(raw) as LeaderboardEntry[];
    return Array.isArray(parsed) && parsed.length > 0
      ? deduplicateLeaderboard(parsed)
      : deduplicateLeaderboard([...DEFAULT_PVE_LEADERBOARD]);
  } catch {
    return deduplicateLeaderboard([...DEFAULT_PVE_LEADERBOARD]);
  }
}

function saveLocalLeaderboard(entries: LeaderboardEntry[]): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(LOCAL_LEADERBOARD_KEY, JSON.stringify(deduplicateLeaderboard(entries)));
  } catch {
    // Ignore storage errors
  }
}

function loadLocalUsers(): Record<string, LocalUserRecord> {
  if (!hasStorage()) return {};
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, LocalUserRecord>;
    }
    return {};
  } catch {
    return {};
  }
}

function saveLocalUsers(users: Record<string, LocalUserRecord>): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
  } catch {
    // Ignore storage errors
  }
}

function resolveLocalUserId(
  requestedUserId: string,
  token: string | undefined,
  nickname: string
): string {
  const cleanToken = token ? sanitizeText(token, 128) : '';
  if (!cleanToken) {
    return requestedUserId;
  }

  const users = loadLocalUsers();
  const existing = users[requestedUserId];

  if (!existing) {
    users[requestedUserId] = {
      userId: requestedUserId,
      token: cleanToken,
      nickname,
      createdAt: Date.now(),
    };
    saveLocalUsers(users);
    return requestedUserId;
  }

  if (existing.token === cleanToken) {
    if (nickname && existing.nickname !== nickname) {
      existing.nickname = nickname;
      saveLocalUsers(users);
    }
    return requestedUserId;
  }

  let suffix = 2;
  while (
    users[`${requestedUserId}_${suffix}`] &&
    users[`${requestedUserId}_${suffix}`].token !== cleanToken
  ) {
    suffix += 1;
  }
  const assignedUserId = `${requestedUserId}_${suffix}`;
  if (!users[assignedUserId]) {
    users[assignedUserId] = {
      userId: assignedUserId,
      token: cleanToken,
      nickname,
      createdAt: Date.now(),
    };
    saveLocalUsers(users);
  }
  return assignedUserId;
}

function syncAssignedUserId(assignedUserId: string | undefined): void {
  if (!assignedUserId) return;
  const user = loadUserProfile();
  if (user && assignedUserId !== user.userId) {
    updateUserId(assignedUserId);
  }
}

export async function fetchScripts(): Promise<UploadedScript[]> {
  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/api/scripts`);
      if (res.ok) {
        const data = (await res.json()) as { scripts?: UploadedScript[] };
        if (Array.isArray(data.scripts)) {
          return data.scripts.length > 0
            ? data.scripts.slice(0, 100)
            : [...COMMUNITY_DEMO_SCRIPTS].sort((a, b) => b.elo - a.elo).slice(0, 100);
        }
      }
    } catch {
      // Fallback to local
    }
  }
  return loadLocalScripts()
    .sort((a, b) => b.elo - a.elo)
    .slice(0, 100);
}

export async function uploadScript(input: UploadScriptInput): Promise<UploadedScript> {
  const cleanName = sanitizeText(input.name, 40) || '未命名策略';
  const cleanAuthor = sanitizeText(input.authorName, 24) || '匿名指挥官';
  const cleanDesc = sanitizeText(input.description, 160) || '自定义星际战术';
  const cleanUserId = sanitizeText(input.userId, 64) || 'local_user';

  if (input.mode === 'js') {
    const check = validateCustomScript(input.code ?? '');
    if (!check.ok) {
      throw new Error(check.error ?? '脚本安全校验失败');
    }
  }

  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/api/scripts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(input.token ? { Authorization: `Bearer ${input.token}` } : {}),
        },
        body: JSON.stringify({
          id: input.id,
          userId: cleanUserId,
          token: input.token,
          nickname: cleanAuthor,
          authorName: cleanAuthor,
          name: cleanName,
          description: cleanDesc,
          mode: input.mode,
          strategyConfig:
            input.mode === 'config'
              ? normalizeStrategyConfig(input.strategyConfig ?? {})
              : undefined,
          code: input.mode === 'js' ? input.code : undefined,
          ...(input.isBot ? { isBot: true } : {}),
          ...(input.isAgent ? { isAgent: true } : {}),
          ...(input.agentModel ? { agentModel: sanitizeText(input.agentModel, 32) } : {}),
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `上传失败 (${res.status})`);
      }
      const data = (await res.json()) as { script: UploadedScript; assignedUserId?: string };
      syncAssignedUserId(data.assignedUserId);
      return data.script;
    } catch (err) {
      if (err instanceof Error && err.message.includes('脚本')) {
        throw err;
      }
      // Network fallback to local
    }
  }

  const assignedUserId = resolveLocalUserId(cleanUserId, input.token, cleanAuthor);
  syncAssignedUserId(assignedUserId);

  const scripts = loadLocalScripts();
  const id = input.id && input.id.trim() ? sanitizeText(input.id, 64) : `scr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const existingIdx = scripts.findIndex((s) => s.id === id);

  const nextScript: UploadedScript = {
    id,
    userId: assignedUserId,
    authorName: cleanAuthor,
    name: cleanName,
    description: cleanDesc,
    mode: input.mode,
    strategyConfig:
      input.mode === 'config'
        ? normalizeStrategyConfig(input.strategyConfig ?? {})
        : undefined,
    code: input.mode === 'js' ? input.code : undefined,
    wins: existingIdx >= 0 ? scripts[existingIdx].wins : 0,
    losses: existingIdx >= 0 ? scripts[existingIdx].losses : 0,
    draws: existingIdx >= 0 ? scripts[existingIdx].draws : 0,
    elo: existingIdx >= 0 ? scripts[existingIdx].elo : 1200,
    updatedAt: Date.now(),
    ...(input.isBot ? { isBot: true } : {}),
    ...(input.isAgent ? { isAgent: true } : {}),
    ...(input.agentModel ? { agentModel: sanitizeText(input.agentModel, 32) } : {}),
  };

  if (existingIdx >= 0) {
    scripts[existingIdx] = nextScript;
  } else {
    scripts.unshift(nextScript);
  }
  saveLocalScripts(scripts);
  return nextScript;
}

export async function rollRandomOpponentScript(
  excludeUserId?: string
): Promise<UploadedScript | null> {
  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const qs = excludeUserId ? `?excludeUserId=${encodeURIComponent(excludeUserId)}` : '';
      const res = await fetch(`${baseUrl}/api/scripts/random${qs}`);
      if (res.ok) {
        const data = (await res.json()) as { script?: UploadedScript | null };
        if (data.script) return data.script;
      }
    } catch {
      // Fallback to local
    }
  }

  const scripts = loadLocalScripts();
  const candidates = excludeUserId
    ? scripts.filter((s) => s.userId !== excludeUserId)
    : scripts;
  const pool = candidates.length > 0 ? candidates : scripts;
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}

export async function reportScriptMatch(
  scriptId: string,
  outcome: 'win' | 'loss' | 'draw'
): Promise<void> {
  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      await fetch(`${baseUrl}/api/matches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scriptId, outcome }),
      });
      return;
    } catch {
      // Fallback to local
    }
  }

  const scripts = loadLocalScripts();
  const target = scripts.find((s) => s.id === scriptId);
  if (!target) return;

  if (outcome === 'win') {
    target.wins += 1;
    target.elo += 16;
  } else if (outcome === 'loss') {
    target.losses += 1;
    target.elo = Math.max(800, target.elo - 12);
  } else {
    target.draws += 1;
  }
  target.updatedAt = Date.now();
  saveLocalScripts(scripts);
}

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/api/leaderboard`);
      if (res.ok) {
        const data = (await res.json()) as { entries?: LeaderboardEntry[] };
        if (Array.isArray(data.entries)) {
          return data.entries.length > 0
            ? deduplicateLeaderboard(data.entries)
            : deduplicateLeaderboard([...DEFAULT_PVE_LEADERBOARD]);
        }
      }
    } catch {
      // Fallback to local
    }
  }
  return loadLocalLeaderboard();
}

export async function submitPvEScore(input: SubmitScoreInput): Promise<LeaderboardEntry[]> {
  const user = loadUserProfile();
  const rawUserId = input.userId ?? user?.userId;
  const rawToken = input.token ?? user?.token;
  const cleanUserId = rawUserId ? sanitizeText(rawUserId, 64) : undefined;
  const cleanEntry: LeaderboardEntry = {
    id: `scr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ...(cleanUserId ? { userId: cleanUserId } : {}),
    nickname: sanitizeText(input.nickname, 24) || '星际指挥官',
    botId: sanitizeText(input.botId, 40) || 'unknown',
    turns: Math.max(1, Math.floor(input.turns)),
    score: Math.max(0, Math.floor(input.score)),
    createdAt: Date.now(),
    ...(input.isBot ? { isBot: true } : {}),
    ...(input.isAgent ? { isAgent: true } : {}),
  };

  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/api/scores`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(rawToken ? { Authorization: `Bearer ${rawToken}` } : {}),
        },
        body: JSON.stringify({
          ...cleanEntry,
          ...(rawToken ? { token: rawToken } : {}),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          entries?: LeaderboardEntry[];
          assignedUserId?: string;
        };
        syncAssignedUserId(data.assignedUserId);
        if (Array.isArray(data.entries)) {
          return deduplicateLeaderboard(data.entries);
        }
      }
    } catch {
      // Fallback to local
    }
  }

  if (cleanUserId) {
    const assignedUserId = resolveLocalUserId(cleanUserId, rawToken, cleanEntry.nickname);
    syncAssignedUserId(assignedUserId);
    cleanEntry.userId = assignedUserId;
  }

  const entries = loadLocalLeaderboard();
  entries.push(cleanEntry);
  const top = deduplicateLeaderboard(entries);
  saveLocalLeaderboard(top);
  return top;
}

export function deduplicateSpireLeaderboard(entries: SpireLeaderboardEntry[]): SpireLeaderboardEntry[] {
  const byKey = new Map<string, SpireLeaderboardEntry>();
  for (const entry of entries) {
    const key = entry.userId || `nick:${entry.nickname.toLowerCase()}`;
    const existing = byKey.get(key);
    const ng = entry.ngPlus ?? 0;
    const exNg = existing?.ngPlus ?? 0;
    const better =
      !existing ||
      ng > exNg ||
      (ng === exNg && entry.floor > existing.floor) ||
      (ng === exNg && entry.floor === existing.floor && entry.turns < existing.turns) ||
      (ng === exNg && entry.floor === existing.floor && entry.turns === existing.turns && entry.createdAt > existing.createdAt);
    if (better) {
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .sort((a, b) => {
      const ngDiff = (b.ngPlus ?? 0) - (a.ngPlus ?? 0);
      if (ngDiff !== 0) return ngDiff;
      if (b.floor !== a.floor) return b.floor - a.floor;
      if (a.turns !== b.turns) return a.turns - b.turns;
      return b.createdAt - a.createdAt;
    })
    .slice(0, 100);
}

function loadLocalSpireLeaderboard(): SpireLeaderboardEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_SPIRE_LEADERBOARD_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? deduplicateSpireLeaderboard(parsed as SpireLeaderboardEntry[]) : [];
  } catch {
    return [];
  }
}

function saveLocalSpireLeaderboard(entries: SpireLeaderboardEntry[]): void {
  try {
    localStorage.setItem(LOCAL_SPIRE_LEADERBOARD_KEY, JSON.stringify(deduplicateSpireLeaderboard(entries)));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchSpireLeaderboard(): Promise<SpireLeaderboardEntry[]> {
  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/api/spire-leaderboard`);
      if (res.ok) {
        const data = (await res.json()) as { entries?: SpireLeaderboardEntry[] };
        if (Array.isArray(data.entries)) {
          return deduplicateSpireLeaderboard(data.entries);
        }
      }
    } catch {
      // Fallback to local
    }
  }
  return loadLocalSpireLeaderboard();
}

export async function submitSpireScore(input: SubmitSpireInput): Promise<SpireLeaderboardEntry[]> {
  const user = loadUserProfile();
  const rawUserId = input.userId ?? user?.userId;
  const rawToken = input.token ?? user?.token;
  const cleanUserId = rawUserId ? sanitizeText(rawUserId, 64) : undefined;
  const cleanPilot = input.pilotName ? sanitizeText(input.pilotName, 32) : undefined;
  const cleanEntry: SpireLeaderboardEntry = {
    id: `sp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ...(cleanUserId ? { userId: cleanUserId } : {}),
    nickname: sanitizeText(input.nickname, 24) || '星际指挥官',
    ngPlus: Math.max(0, Math.min(999, Math.floor(input.ngPlus ?? 0))),
    floor: Math.max(1, Math.min(35, Math.floor(input.floor))),
    turns: Math.max(1, Math.min(2000, Math.floor(input.turns))),
    relicCount: Math.max(0, Math.min(96, Math.floor(input.relicCount))),
    ...(cleanPilot ? { pilotName: cleanPilot } : {}),
    ...(input.isBot ? { isBot: true } : {}),
    ...(input.isAgent ? { isAgent: true } : {}),
    createdAt: Date.now(),
  };

  const baseUrl = getWorkerBaseUrl();
  if (baseUrl) {
    try {
      const res = await fetch(`${baseUrl}/api/spire-leaderboard`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(rawToken ? { Authorization: `Bearer ${rawToken}` } : {}),
        },
        body: JSON.stringify({
          ...cleanEntry,
          ...(rawToken ? { token: rawToken } : {}),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          entries?: SpireLeaderboardEntry[];
          assignedUserId?: string;
        };
        syncAssignedUserId(data.assignedUserId);
        if (Array.isArray(data.entries)) {
          return deduplicateSpireLeaderboard(data.entries);
        }
      }
    } catch {
      // Fallback to local
    }
  }

  if (cleanUserId) {
    const assignedUserId = resolveLocalUserId(cleanUserId, rawToken, cleanEntry.nickname);
    syncAssignedUserId(assignedUserId);
    cleanEntry.userId = assignedUserId;
  }

  const entries = loadLocalSpireLeaderboard();
  entries.push(cleanEntry);
  const top = deduplicateSpireLeaderboard(entries);
  saveLocalSpireLeaderboard(top);
  return top;
}

export async function saveCloudProfile(
  profile: UserProfile,
  progression: ProgressionState
): Promise<{ ok: boolean; updatedAt?: number; error?: string }> {
  const baseUrl = getWorkerBaseUrl();
  if (!baseUrl) {
    return { ok: false, error: 'Cloud worker not configured.' };
  }
  try {
    const res = await fetch(`${baseUrl}/api/profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId: profile.userId,
        token: profile.token,
        nickname: profile.nickname,
        progression,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      updatedAt?: number;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? `Save failed (${res.status})` };
    }
    return { ok: true, updatedAt: data.updatedAt };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function restoreCloudProfile(profile: UserProfile): Promise<{
  ok: boolean;
  progression?: Partial<ProgressionState>;
  nickname?: string;
  updatedAt?: number;
  notFound?: boolean;
  error?: string;
}> {
  const baseUrl = getWorkerBaseUrl();
  if (!baseUrl) {
    return { ok: false, error: 'Cloud worker not configured.' };
  }
  try {
    const res = await fetch(`${baseUrl}/api/profile/restore`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        userId: profile.userId,
        token: profile.token,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      progression?: Partial<ProgressionState>;
      nickname?: string;
      updatedAt?: number;
      notFound?: boolean;
      error?: string;
    };
    if (res.status === 404 || data.notFound) {
      return {
        ok: false,
        notFound: true,
        error: data.error ?? 'Profile not found.',
      };
    }
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? `Restore failed (${res.status})` };
    }
    return {
      ok: true,
      nickname: data.nickname,
      progression: data.progression,
      updatedAt: data.updatedAt,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function registerAccount(input: {
  username: string;
  password: string;
  nickname?: string;
  userId?: string;
  token?: string;
  progression?: ProgressionState;
}): Promise<{
  ok: boolean;
  userId?: string;
  token?: string;
  username?: string;
  nickname?: string;
  error?: string;
}> {
  const baseUrl = getWorkerBaseUrl();
  if (!baseUrl) {
    return { ok: false, error: 'Cloud worker not configured.' };
  }
  try {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      userId?: string;
      token?: string;
      username?: string;
      nickname?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? `Registration failed (${res.status})` };
    }
    return {
      ok: true,
      userId: data.userId,
      token: data.token,
      username: data.username,
      nickname: data.nickname,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}

export async function loginAccount(
  username: string,
  password: string
): Promise<{
  ok: boolean;
  userId?: string;
  token?: string;
  username?: string;
  nickname?: string;
  progression?: Partial<ProgressionState> | null;
  updatedAt?: number | null;
  error?: string;
}> {
  const baseUrl = getWorkerBaseUrl();
  if (!baseUrl) {
    return { ok: false, error: 'Cloud worker not configured.' };
  }
  try {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ username, password }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      userId?: string;
      token?: string;
      username?: string;
      nickname?: string;
      progression?: Partial<ProgressionState> | null;
      updatedAt?: number | null;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error ?? `Login failed (${res.status})` };
    }
    return {
      ok: true,
      userId: data.userId,
      token: data.token,
      username: data.username,
      nickname: data.nickname,
      progression: data.progression ?? null,
      updatedAt: data.updatedAt ?? null,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error.' };
  }
}
