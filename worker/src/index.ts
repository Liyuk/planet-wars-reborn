interface KVNamespace {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface Env {
  PLANET_WARS_KV: KVNamespace;
}

interface StrategyConfig {
  aggression: number;
  expansion: number;
  defense: number;
  sniping: number;
  frontline: number;
  sendRatio: number;
}

interface UploadedScript {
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

interface LeaderboardEntry {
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

interface SpireLeaderboardEntry {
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

interface UserRecord {
  userId: string;
  token: string;
  nickname: string;
  createdAt: number;
}

interface CompactReplayRecord {
  id: string;
  version: 1;
  createdAt: number;
  preset: string;
  seed: number;
  maxTurns: number;
  p1Name: string;
  p2Name: string;
  winner: 1 | 2 | 'draw';
  totalTurns: number;
  orders: Array<{
    t: number;
    p1: [number, number, number][];
    p2: [number, number, number][];
  }>;
}

interface CloudProfileRecord {
  userId: string;
  token: string;
  nickname: string;
  progression: Record<string, unknown>;
  updatedAt: number;
}

interface AuthUserRecord {
  username: string;
  userId: string;
  token: string;
  nickname: string;
  salt: string;
  passwordHash: string;
  createdAt: number;
}

const SCRIPTS_KEY = 'scripts_v1';
const LEADERBOARD_KEY = 'leaderboard_v1';
const SPIRE_LEADERBOARD_KEY = 'spire_leaderboard_v1';
const USERS_KEY = 'users_v1';
const REPLAYS_KEY = 'replays_v1';
const MAX_BODY_BYTES = 32768;
const MAX_PROFILE_BODY_BYTES = 16 * 1024;
const MAX_PROGRESSION_BYTES = 12 * 1024;
const MAX_REPLAY_BYTES = 24 * 1024;
const MAX_CODE_CHARS = 12000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_POSTS = 25;
const ROOM_TTL_SECONDS = 600;
const ROOM_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const postRateLimitMap = new Map<string, number[]>();
const VALID_REPLAY_PRESETS = new Set([
  'random',
  'spiral-galaxy',
  'nebula-ring',
  'twin-archipelago',
  'singularity-void',
  'classic-ring',
  'twin-bridges',
  'central-fortress',
  'cluster-clash',
]);

const BLOCKED_IDENTIFIERS = [
  'window',
  'document',
  'globalThis',
  'self',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'cookie',
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'constructor',
  '__proto__',
  'prototype',
  'import',
  'importScripts',
  'require',
  'process',
  'postMessage',
  'Worker',
  'Proxy',
  'Reflect',
  'WebAssembly',
  'SharedArrayBuffer',
  'Atomics',
  'EventSource',
  'SharedWorker',
  'ServiceWorker',
  'navigator',
  'location',
  'history',
  'caches',
  'crypto',
];

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function sanitizeText(str: unknown, maxLen: number): string {
  if (typeof str !== 'string') return '';
  return str
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLen);
}

interface RoomRecord {
  code: string;
  offer: { type: 'offer'; sdp: string };
  mapConfig: { preset: string; seed: number; hazardMode: string };
  hostName: string;
  createdAt: number;
  answer?: { type: 'answer'; sdp: string };
  guestName?: string;
}

function roomKey(code: string): string {
  return `room_v1:${code}`;
}

function randomRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

async function allocateRoomCode(kv: KVNamespace): Promise<string | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = randomRoomCode();
    const existing = await kv.get(roomKey(code), 'json');
    if (!existing) return code;
  }
  return null;
}

function normalizeSdp(raw: unknown, expected: 'offer'): { type: 'offer'; sdp: string } | null;
function normalizeSdp(raw: unknown, expected: 'answer'): { type: 'answer'; sdp: string } | null;
function normalizeSdp(
  raw: unknown,
  expected: 'offer' | 'answer'
): { type: 'offer' | 'answer'; sdp: string } | null {
  const sdp = typeof raw === 'string'
    ? raw
    : raw && typeof raw === 'object' && typeof (raw as { sdp?: unknown }).sdp === 'string'
      ? (raw as { sdp: string }).sdp
      : '';
  if (!sdp.includes('v=0') || sdp.length < 16 || sdp.length > 40_000) return null;
  return { type: expected, sdp };
}

function sanitizeRoomMapConfig(
  raw: unknown
): { preset: string; seed: number; hazardMode: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cfg = raw as { preset?: unknown; seed?: unknown; hazardMode?: unknown };
  const preset = sanitizeText(cfg.preset, 40);
  const hazardMode = sanitizeText(cfg.hazardMode, 16) || 'none';
  const seedNum = Number(cfg.seed);
  if (!preset || !Number.isFinite(seedNum)) return null;
  return {
    preset,
    seed: Math.max(0, Math.min(2_000_000_000, Math.floor(seedNum))),
    hazardMode,
  };
}

function validateScriptCode(code: unknown): { ok: boolean; error?: string } {
  if (typeof code !== 'string' || code.trim().length === 0) {
    return { ok: false, error: 'Script code is required.' };
  }
  if (code.length > MAX_CODE_CHARS) {
    return { ok: false, error: `Script exceeds ${MAX_CODE_CHARS} character limit.` };
  }
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(code)) {
    return { ok: false, error: 'Script contains forbidden control characters.' };
  }
  for (const ident of BLOCKED_IDENTIFIERS) {
    if (new RegExp(`\\b${ident}\\b`).test(code)) {
      return { ok: false, error: `Forbidden identifier "${ident}" detected.` };
    }
  }
  return { ok: true };
}

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const len = Math.floor(hex.length / 2);
  const bytes = new Uint8Array(new ArrayBuffer(len));
  for (let i = 0; i < len; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  return /^[a-z0-9_-]{3,24}$/.test(normalized) ? normalized : null;
}

function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.origin !== origin) return false;
    if (url.protocol === 'https:' && url.hostname === 'liyuk.github.io' && url.port === '') {
      return true;
    }
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
      return true;
    }
    if (
      url.protocol === 'https:' &&
      url.hostname.endsWith('.pages.dev') &&
      url.hostname.length > '.pages.dev'.length &&
      url.port === ''
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function checkPostRateLimit(ip: string, now: number = Date.now()): boolean {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const existing = postRateLimitMap.get(ip) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);

  if (recent.length >= RATE_LIMIT_MAX_POSTS) {
    postRateLimitMap.set(ip, recent);
    return false;
  }

  recent.push(now);
  postRateLimitMap.set(ip, recent);

  if (postRateLimitMap.size > 1000) {
    for (const [key, timestamps] of postRateLimitMap) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        postRateLimitMap.delete(key);
      } else {
        postRateLimitMap.set(key, active);
      }
    }
  }

  return true;
}

async function readJsonBody<T>(
  request: Request,
  maxBytes: number = MAX_BODY_BYTES
): Promise<{ data?: T; error?: string; status?: number }> {
  const lenHeader = request.headers.get('content-length');
  if (lenHeader !== null) {
    const parsedLen = Number(lenHeader);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { error: 'Payload too large.', status: 413 };
    }
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    return { error: 'Payload too large.', status: 413 };
  }
  try {
    return { data: JSON.parse(text) as T };
  } catch {
    return { error: 'Invalid JSON body.', status: 400 };
  }
}

async function getScripts(kv: KVNamespace): Promise<UploadedScript[]> {
  const raw = await kv.get(SCRIPTS_KEY, 'json');
  return Array.isArray(raw) ? (raw as UploadedScript[]) : [];
}

async function getLeaderboard(kv: KVNamespace): Promise<LeaderboardEntry[]> {
  const raw = await kv.get(LEADERBOARD_KEY, 'json');
  return Array.isArray(raw) ? (raw as LeaderboardEntry[]) : [];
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

async function getSpireLeaderboard(kv: KVNamespace): Promise<SpireLeaderboardEntry[]> {
  const raw = await kv.get(SPIRE_LEADERBOARD_KEY, 'json');
  return Array.isArray(raw) ? (raw as SpireLeaderboardEntry[]) : [];
}

function isBetterSpireEntry(candidate: SpireLeaderboardEntry, current: SpireLeaderboardEntry): boolean {
  const cNg = candidate.ngPlus ?? 0;
  const curNg = current.ngPlus ?? 0;
  if (cNg !== curNg) return cNg > curNg;
  if (candidate.floor !== current.floor) return candidate.floor > current.floor;
  if (candidate.turns !== current.turns) return candidate.turns < current.turns;
  return candidate.createdAt > current.createdAt;
}

function deduplicateSpireLeaderboard(entries: SpireLeaderboardEntry[]): SpireLeaderboardEntry[] {
  const byKey = new Map<string, SpireLeaderboardEntry>();
  for (const entry of entries) {
    const key = entry.userId || `nick:${entry.nickname.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing || isBetterSpireEntry(entry, existing)) {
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

async function getUsers(kv: KVNamespace): Promise<Record<string, UserRecord>> {
  const raw = await kv.get(USERS_KEY, 'json');
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, UserRecord>;
  }
  return {};
}

async function getReplays(kv: KVNamespace): Promise<CompactReplayRecord[]> {
  const raw = await kv.get(REPLAYS_KEY, 'json');
  return Array.isArray(raw) ? (raw as CompactReplayRecord[]) : [];
}

function isValidOrderTuple(tuple: unknown): tuple is [number, number, number] {
  if (!Array.isArray(tuple) || tuple.length !== 3) return false;
  const [src, dst, ships] = tuple;
  return (
    typeof src === 'number' &&
    Number.isInteger(src) &&
    src >= 0 &&
    src <= 100 &&
    typeof dst === 'number' &&
    Number.isInteger(dst) &&
    dst >= 0 &&
    dst <= 100 &&
    src !== dst &&
    typeof ships === 'number' &&
    Number.isInteger(ships) &&
    ships > 0 &&
    ships <= 1_000_000
  );
}

async function resolveAndRegisterUser(
  kv: KVNamespace,
  requestedUserId: string,
  token: string,
  nickname: string
): Promise<string> {
  const users = await getUsers(kv);
  const existing = users[requestedUserId];

  if (!existing) {
    users[requestedUserId] = {
      userId: requestedUserId,
      token,
      nickname,
      createdAt: Date.now(),
    };
    await kv.put(USERS_KEY, JSON.stringify(users));
    return requestedUserId;
  }

  if (existing.token === token) {
    if (nickname && existing.nickname !== nickname) {
      existing.nickname = nickname;
      await kv.put(USERS_KEY, JSON.stringify(users));
    }
    return requestedUserId;
  }

  let suffix = 2;
  while (
    users[`${requestedUserId}_${suffix}`] &&
    users[`${requestedUserId}_${suffix}`].token !== token
  ) {
    suffix += 1;
  }
  const assignedUserId = `${requestedUserId}_${suffix}`;
  if (!users[assignedUserId]) {
    users[assignedUserId] = {
      userId: assignedUserId,
      token,
      nickname,
      createdAt: Date.now(),
    };
    await kv.put(USERS_KEY, JSON.stringify(users));
  }
  return assignedUserId;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method === 'POST') {
      const origin = request.headers.get('Origin');
      if (origin !== null && !isAllowedOrigin(origin)) {
        return jsonResponse({ error: 'Forbidden origin.' }, 403);
      }

      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!checkPostRateLimit(clientIp)) {
        return jsonResponse({ error: 'Too many requests, please slow down.' }, 429);
      }
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === 'GET' && path === '/api/health') {
        return jsonResponse({ ok: true, service: 'planet-wars-reborn-api', timestamp: Date.now() });
      }

      if (request.method === 'GET' && path === '/api/scripts') {
        const scripts = await getScripts(env.PLANET_WARS_KV);
        scripts.sort((a, b) => b.elo - a.elo);
        return jsonResponse({ scripts: scripts.slice(0, 100) });
      }

      if (request.method === 'GET' && path === '/api/scripts/random') {
        const excludeUserId = sanitizeText(url.searchParams.get('excludeUserId'), 64);
        const scripts = await getScripts(env.PLANET_WARS_KV);
        const filtered = excludeUserId
          ? scripts.filter((s) => s.userId !== excludeUserId)
          : scripts;
        const pool = filtered.length > 0 ? filtered : scripts;
        const chosen = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : null;
        return jsonResponse({ script: chosen });
      }

      if (request.method === 'POST' && path === '/api/scripts') {
        const { data, error, status } = await readJsonBody<
          Partial<UploadedScript> & { token?: string; nickname?: string }
        >(request);
        if (error || !data) {
          return jsonResponse({ error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const auth = request.headers.get('Authorization') ?? '';
        const headerToken = sanitizeText(auth.replace(/^Bearer\s+/i, ''), 128);
        const bodyToken = sanitizeText(data.token, 128);
        const token = headerToken || bodyToken;
        if (!token || token.length < 6) {
          return jsonResponse({ error: 'Missing or invalid authorization token.' }, 401);
        }

        const userId = sanitizeText(data.userId, 64);
        const authorName = sanitizeText(data.authorName ?? data.nickname, 24) || 'Commander';
        const nickname = sanitizeText(data.nickname ?? data.authorName, 24) || authorName;
        const name = sanitizeText(data.name, 40);
        const description = sanitizeText(data.description, 160);
        const mode = data.mode === 'js' ? 'js' : 'config';
        const isAgent = data.isAgent === true;
        const agentModel = sanitizeText(data.agentModel, 32);
        const isBot = data.isBot === true;

        if (!userId || !name) {
          return jsonResponse({ error: 'userId and name are required.' }, 400);
        }

        let cleanCode: string | undefined;
        let cleanConfig: StrategyConfig | undefined;

        if (mode === 'js') {
          const check = validateScriptCode(data.code);
          if (!check.ok) {
            return jsonResponse({ error: check.error }, 400);
          }
          cleanCode = data.code;
        } else {
          const c = (data.strategyConfig ?? {}) as Partial<StrategyConfig>;
          cleanConfig = {
            aggression: clamp(c.aggression, 0, 1, 0.6),
            expansion: clamp(c.expansion, 0, 1, 0.6),
            defense: clamp(c.defense, 0, 1, 0.5),
            sniping: clamp(c.sniping, 0, 1, 0.5),
            frontline: clamp(c.frontline, 0, 1, 0.6),
            sendRatio: clamp(c.sendRatio, 0.25, 0.95, 0.65),
          };
          const BUDGET = 3.4;
          const weightKeys = ['aggression', 'expansion', 'defense', 'sniping', 'frontline'] as const;
          const total = weightKeys.reduce((acc, k) => acc + cleanConfig![k], 0);
          if (total > BUDGET + 1e-6) {
            const scale = BUDGET / total;
            for (const k of weightKeys) {
              cleanConfig[k] = Math.round(clamp(cleanConfig[k] * scale, 0, 1, 0) * 100) / 100;
            }
          }
        }

        const assignedUserId = await resolveAndRegisterUser(
          env.PLANET_WARS_KV,
          userId,
          token,
          nickname
        );

        const scripts = await getScripts(env.PLANET_WARS_KV);
        const reqId = sanitizeText(data.id, 64);
        const existingIdx = reqId
          ? scripts.findIndex((s) => s.id === reqId && s.userId === assignedUserId)
          : -1;

        const script: UploadedScript = {
          id: existingIdx >= 0 ? scripts[existingIdx].id : `scr_${crypto.randomUUID()}`,
          userId: assignedUserId,
          authorName,
          name,
          description,
          mode,
          strategyConfig: cleanConfig,
          code: cleanCode,
          wins: existingIdx >= 0 ? scripts[existingIdx].wins : 0,
          losses: existingIdx >= 0 ? scripts[existingIdx].losses : 0,
          draws: existingIdx >= 0 ? scripts[existingIdx].draws : 0,
          elo: existingIdx >= 0 ? scripts[existingIdx].elo : 1200,
          updatedAt: Date.now(),
          ...(isBot ? { isBot: true } : {}),
          ...(isAgent ? { isAgent: true } : {}),
          ...(agentModel ? { agentModel } : {}),
        };

        if (existingIdx >= 0) {
          scripts[existingIdx] = script;
        } else {
          scripts.unshift(script);
        }

        await env.PLANET_WARS_KV.put(SCRIPTS_KEY, JSON.stringify(scripts.slice(0, 200)));
        return jsonResponse({ ok: true, assignedUserId, script }, 201);
      }

      if (request.method === 'POST' && path === '/api/matches') {
        const { data, error, status } = await readJsonBody<{ scriptId?: string; outcome?: string }>(
          request
        );
        if (error || !data?.scriptId) {
          return jsonResponse({ error: error ?? 'scriptId is required.' }, status ?? 400);
        }

        const scriptId = sanitizeText(data.scriptId, 64);
        const scripts = await getScripts(env.PLANET_WARS_KV);
        const target = scripts.find((s) => s.id === scriptId);
        if (!target) {
          return jsonResponse({ error: 'Script not found.' }, 404);
        }

        if (data.outcome === 'win') {
          target.wins += 1;
          target.elo += 16;
        } else if (data.outcome === 'loss') {
          target.losses += 1;
          target.elo = Math.max(800, target.elo - 12);
        } else if (data.outcome === 'draw') {
          target.draws += 1;
        } else {
          return jsonResponse({ error: 'Invalid outcome.' }, 400);
        }

        target.updatedAt = Date.now();
        await env.PLANET_WARS_KV.put(SCRIPTS_KEY, JSON.stringify(scripts));
        return jsonResponse({ ok: true, script: target });
      }

      if (request.method === 'GET' && path === '/api/leaderboard') {
        const entries = await getLeaderboard(env.PLANET_WARS_KV);
        return jsonResponse({ entries: deduplicateLeaderboard(entries) });
      }

      if (request.method === 'POST' && path === '/api/scores') {
        const { data, error, status } = await readJsonBody<
          Partial<LeaderboardEntry> & { userId?: string; token?: string }
        >(request);
        if (error || !data) {
          return jsonResponse({ error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const auth = request.headers.get('Authorization') ?? '';
        const headerToken = sanitizeText(auth.replace(/^Bearer\s+/i, ''), 128);
        const bodyToken = sanitizeText(data.token, 128);
        const token = headerToken || bodyToken;
        const userId = sanitizeText(data.userId, 64);
        const nickname = sanitizeText(data.nickname, 24) || 'Commander';

        let assignedUserId: string | undefined;
        if (userId && token) {
          assignedUserId = await resolveAndRegisterUser(
            env.PLANET_WARS_KV,
            userId,
            token,
            nickname
          );
        } else if (userId) {
          assignedUserId = userId;
        }

        const entry: LeaderboardEntry = {
          id: `lb_${crypto.randomUUID()}`,
          ...(assignedUserId ? { userId: assignedUserId } : {}),
          nickname,
          botId: sanitizeText(data.botId, 40) || 'unknown',
          turns: Math.max(1, Math.min(2000, Math.floor(Number(data.turns) || 1))),
          score: Math.max(0, Math.min(1000000, Math.floor(Number(data.score) || 0))),
          createdAt: Date.now(),
          ...(data.isBot === true ? { isBot: true } : {}),
          ...(data.isAgent === true ? { isAgent: true } : {}),
        };

        const entries = await getLeaderboard(env.PLANET_WARS_KV);
        entries.push(entry);
        const top = deduplicateLeaderboard(entries);

        await env.PLANET_WARS_KV.put(LEADERBOARD_KEY, JSON.stringify(top));
        return jsonResponse(
          {
            ok: true,
            ...(assignedUserId ? { assignedUserId } : {}),
            entry,
            entries: top,
          },
          201
        );
      }

      if (request.method === 'GET' && path === '/api/spire-leaderboard') {
        const entries = await getSpireLeaderboard(env.PLANET_WARS_KV);
        return jsonResponse({ entries: deduplicateSpireLeaderboard(entries) });
      }

      if (request.method === 'POST' && path === '/api/spire-leaderboard') {
        const { data, error, status } = await readJsonBody<
          Partial<SpireLeaderboardEntry> & { userId?: string; token?: string }
        >(request);
        if (error || !data) {
          return jsonResponse({ error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const auth = request.headers.get('Authorization') ?? '';
        const headerToken = sanitizeText(auth.replace(/^Bearer\s+/i, ''), 128);
        const bodyToken = sanitizeText(data.token, 128);
        const token = headerToken || bodyToken;
        const userId = sanitizeText(data.userId, 64);
        const nickname = sanitizeText(data.nickname, 24) || 'Commander';

        let assignedUserId: string | undefined;
        if (userId && token) {
          assignedUserId = await resolveAndRegisterUser(
            env.PLANET_WARS_KV,
            userId,
            token,
            nickname
          );
        } else if (userId) {
          assignedUserId = userId;
        }

        const entry: SpireLeaderboardEntry = {
          id: `sp_${crypto.randomUUID()}`,
          ...(assignedUserId ? { userId: assignedUserId } : {}),
          nickname,
          ngPlus: Math.max(0, Math.min(999, Math.floor(Number(data.ngPlus) || 0))),
          floor: Math.max(1, Math.min(35, Math.floor(Number(data.floor) || 1))),
          turns: Math.max(1, Math.min(2000, Math.floor(Number(data.turns) || 1))),
          relicCount: Math.max(0, Math.min(96, Math.floor(Number(data.relicCount) || 0))),
          ...(sanitizeText(data.pilotName, 32) ? { pilotName: sanitizeText(data.pilotName, 32) } : {}),
          ...(data.isBot === true ? { isBot: true } : {}),
          ...(data.isAgent === true ? { isAgent: true } : {}),
          createdAt: Date.now(),
        };

        const entries = await getSpireLeaderboard(env.PLANET_WARS_KV);
        entries.push(entry);
        const top = deduplicateSpireLeaderboard(entries);

        await env.PLANET_WARS_KV.put(SPIRE_LEADERBOARD_KEY, JSON.stringify(top));
        return jsonResponse(
          {
            ok: true,
            ...(assignedUserId ? { assignedUserId } : {}),
            entry,
            entries: top,
          },
          201
        );
      }

      if (request.method === 'GET' && path === '/api/replays') {
        const replays = await getReplays(env.PLANET_WARS_KV);
        return jsonResponse({ replays: replays.slice(0, 50) });
      }

      if (request.method === 'POST' && path === '/api/replays') {
        const { data, error, status } = await readJsonBody<Partial<CompactReplayRecord>>(
          request,
          MAX_REPLAY_BYTES
        );
        if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
          return jsonResponse({ error: error ?? 'Invalid replay body.' }, status ?? 400);
        }

        if (data.version !== 1) {
          return jsonResponse({ error: 'Unsupported replay version.' }, 400);
        }
        if (typeof data.preset !== 'string' || !VALID_REPLAY_PRESETS.has(data.preset)) {
          return jsonResponse({ error: 'Invalid map preset.' }, 400);
        }
        if (typeof data.seed !== 'number' || !Number.isFinite(data.seed)) {
          return jsonResponse({ error: 'Invalid seed.' }, 400);
        }
        if (
          typeof data.maxTurns !== 'number' ||
          !Number.isInteger(data.maxTurns) ||
          data.maxTurns < 1 ||
          data.maxTurns > 2000
        ) {
          return jsonResponse({ error: 'Invalid maxTurns.' }, 400);
        }
        if (data.winner !== 1 && data.winner !== 2 && data.winner !== 'draw') {
          return jsonResponse({ error: 'Invalid winner.' }, 400);
        }
        if (
          typeof data.totalTurns !== 'number' ||
          !Number.isInteger(data.totalTurns) ||
          data.totalTurns < 0 ||
          data.totalTurns > data.maxTurns
        ) {
          return jsonResponse({ error: 'Invalid totalTurns.' }, 400);
        }
        if (!Array.isArray(data.orders) || data.orders.length > 2000) {
          return jsonResponse({ error: 'Invalid orders array.' }, 400);
        }

        const cleanOrders: CompactReplayRecord['orders'] = [];
        for (const entry of data.orders) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            return jsonResponse({ error: 'Invalid order turn entry.' }, 400);
          }
          if (
            typeof entry.t !== 'number' ||
            !Number.isInteger(entry.t) ||
            entry.t < 0 ||
            entry.t > data.maxTurns
          ) {
            return jsonResponse({ error: 'Invalid order turn index.' }, 400);
          }
          if (
            !Array.isArray(entry.p1) ||
            entry.p1.length > 200 ||
            !Array.isArray(entry.p2) ||
            entry.p2.length > 200
          ) {
            return jsonResponse({ error: 'Invalid turn orders.' }, 400);
          }
          const p1: [number, number, number][] = [];
          const p2: [number, number, number][] = [];
          for (const tuple of entry.p1) {
            if (!isValidOrderTuple(tuple)) {
              return jsonResponse({ error: 'Invalid p1 order tuple.' }, 400);
            }
            p1.push([tuple[0], tuple[1], tuple[2]]);
          }
          for (const tuple of entry.p2) {
            if (!isValidOrderTuple(tuple)) {
              return jsonResponse({ error: 'Invalid p2 order tuple.' }, 400);
            }
            p2.push([tuple[0], tuple[1], tuple[2]]);
          }
          cleanOrders.push({ t: entry.t, p1, p2 });
        }

        const replay: CompactReplayRecord = {
          id: sanitizeText(data.id, 64) || `rep_${crypto.randomUUID()}`,
          version: 1,
          createdAt:
            typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) && data.createdAt >= 0
              ? data.createdAt
              : Date.now(),
          preset: data.preset,
          seed: data.seed,
          maxTurns: data.maxTurns,
          p1Name: sanitizeText(data.p1Name, 32) || 'Player 1',
          p2Name: sanitizeText(data.p2Name, 32) || 'Player 2',
          winner: data.winner,
          totalTurns: data.totalTurns,
          orders: cleanOrders,
        };

        if (new TextEncoder().encode(JSON.stringify(replay)).length > MAX_REPLAY_BYTES) {
          return jsonResponse({ error: 'Replay exceeds 24KB limit.' }, 400);
        }

        const replays = await getReplays(env.PLANET_WARS_KV);
        const next = [replay, ...replays.filter((r) => r.id !== replay.id)].slice(0, 50);
        await env.PLANET_WARS_KV.put(REPLAYS_KEY, JSON.stringify(next));
        return jsonResponse({ ok: true, replay }, 201);
      }

      if (request.method === 'POST' && path === '/api/auth/register') {
        const { data, error, status } = await readJsonBody<{
          username?: unknown;
          password?: unknown;
          nickname?: unknown;
          userId?: unknown;
          token?: unknown;
          progression?: unknown;
        }>(request, MAX_PROFILE_BODY_BYTES);
        if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
          return jsonResponse({ ok: false, error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const username = normalizeUsername(data.username);
        if (!username) {
          return jsonResponse(
            { ok: false, error: 'Username must be 3–24 characters (a-z, 0-9, _, -).' },
            400
          );
        }
        if (typeof data.password !== 'string' || data.password.length < 6 || data.password.length > 72) {
          return jsonResponse({ ok: false, error: 'Password must be 6–72 characters.' }, 400);
        }

        const hasProgression =
          data.progression !== undefined &&
          data.progression !== null &&
          typeof data.progression === 'object' &&
          !Array.isArray(data.progression);
        if (hasProgression) {
          const progressionJson = JSON.stringify(data.progression);
          if (new TextEncoder().encode(progressionJson).length > MAX_PROGRESSION_BYTES) {
            return jsonResponse({ ok: false, error: 'Progression exceeds 12KB limit.' }, 413);
          }
        }

        const authKey = `auth_user_v1:${username}`;
        const existingAuth = (await env.PLANET_WARS_KV.get(authKey, 'json')) as AuthUserRecord | null;
        if (existingAuth && typeof existingAuth === 'object') {
          return jsonResponse({ ok: false, error: 'Username is already taken.' }, 409);
        }

        const reqUserId = sanitizeText(data.userId, 64);
        const reqToken = sanitizeText(data.token, 128);
        let userId: string;
        let token: string;

        if (reqUserId && reqToken) {
          const profileKey = `profile_v1:${reqUserId}`;
          const existingProfile = (await env.PLANET_WARS_KV.get(
            profileKey,
            'json'
          )) as CloudProfileRecord | null;
          if (
            existingProfile &&
            typeof existingProfile === 'object' &&
            existingProfile.token !== reqToken
          ) {
            return jsonResponse({ ok: false, error: 'Token mismatch.' }, 403);
          }
          userId = reqUserId;
          token = reqToken;
        } else {
          userId = `usr_${crypto.randomUUID()}`;
          token = `tok_${crypto.randomUUID()}`;
        }

        const nickname = sanitizeText(data.nickname, 24) || username;
        const saltBytes = new Uint8Array(16);
        crypto.getRandomValues(saltBytes);
        const salt = bytesToHex(saltBytes);
        const passwordHash = await hashPassword(data.password, salt);
        const now = Date.now();

        const authRecord: AuthUserRecord = {
          username,
          userId,
          token,
          nickname,
          salt,
          passwordHash,
          createdAt: now,
        };
        await env.PLANET_WARS_KV.put(authKey, JSON.stringify(authRecord));

        if (hasProgression) {
          const profileRecord: CloudProfileRecord = {
            userId,
            token,
            nickname,
            progression: data.progression as Record<string, unknown>,
            updatedAt: now,
          };
          await env.PLANET_WARS_KV.put(`profile_v1:${userId}`, JSON.stringify(profileRecord));
        }

        return jsonResponse({ ok: true, userId, token, username, nickname }, 201);
      }

      if (request.method === 'POST' && path === '/api/auth/login') {
        const { data, error, status } = await readJsonBody<{
          username?: unknown;
          password?: unknown;
        }>(request, MAX_PROFILE_BODY_BYTES);
        if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
          return jsonResponse({ ok: false, error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const username = normalizeUsername(data.username);
        if (
          !username ||
          typeof data.password !== 'string' ||
          data.password.length < 6 ||
          data.password.length > 72
        ) {
          return jsonResponse({ ok: false, error: 'Invalid username or password.' }, 401);
        }

        const authKey = `auth_user_v1:${username}`;
        const record = (await env.PLANET_WARS_KV.get(authKey, 'json')) as AuthUserRecord | null;
        if (!record || typeof record !== 'object' || !record.salt || !record.passwordHash) {
          return jsonResponse({ ok: false, error: 'Invalid username or password.' }, 401);
        }

        const candidateHash = await hashPassword(data.password, record.salt);
        if (!timingSafeEqual(candidateHash, record.passwordHash)) {
          return jsonResponse({ ok: false, error: 'Invalid username or password.' }, 401);
        }

        const profile = (await env.PLANET_WARS_KV.get(
          `profile_v1:${record.userId}`,
          'json'
        )) as CloudProfileRecord | null;

        return jsonResponse(
          {
            ok: true,
            userId: record.userId,
            token: record.token,
            username: record.username,
            nickname: profile?.nickname || record.nickname,
            progression: profile?.progression ?? null,
            updatedAt: profile?.updatedAt ?? null,
          },
          200
        );
      }

      if (request.method === 'POST' && path === '/api/profile') {
        const { data, error, status } = await readJsonBody<{
          userId?: unknown;
          token?: unknown;
          nickname?: unknown;
          progression?: unknown;
        }>(request, MAX_PROFILE_BODY_BYTES);
        if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
          return jsonResponse({ ok: false, error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const userId = sanitizeText(data.userId, 64);
        const token = sanitizeText(data.token, 128);
        const nickname = sanitizeText(data.nickname, 24);
        if (!userId || !token) {
          return jsonResponse({ ok: false, error: 'userId and token are required.' }, 400);
        }

        if (
          !data.progression ||
          typeof data.progression !== 'object' ||
          Array.isArray(data.progression)
        ) {
          return jsonResponse({ ok: false, error: 'progression must be a plain object.' }, 400);
        }
        const progressionJson = JSON.stringify(data.progression);
        if (new TextEncoder().encode(progressionJson).length > MAX_PROGRESSION_BYTES) {
          return jsonResponse({ ok: false, error: 'Progression exceeds 12KB limit.' }, 413);
        }

        const key = `profile_v1:${userId}`;
        const existing = (await env.PLANET_WARS_KV.get(key, 'json')) as CloudProfileRecord | null;
        if (existing && typeof existing === 'object' && existing.token !== token) {
          return jsonResponse({ ok: false, error: 'Token mismatch.' }, 403);
        }

        const updatedAt = Date.now();
        const record: CloudProfileRecord = {
          userId,
          token,
          nickname: nickname || existing?.nickname || 'Commander',
          progression: data.progression as Record<string, unknown>,
          updatedAt,
        };
        await env.PLANET_WARS_KV.put(key, JSON.stringify(record));
        return jsonResponse({ ok: true, updatedAt }, 200);
      }

      if (request.method === 'POST' && path === '/api/profile/restore') {
        const { data, error, status } = await readJsonBody<{
          userId?: unknown;
          token?: unknown;
        }>(request, MAX_PROFILE_BODY_BYTES);
        if (error || !data || typeof data !== 'object' || Array.isArray(data)) {
          return jsonResponse({ ok: false, error: error ?? 'Invalid body.' }, status ?? 400);
        }

        const userId = sanitizeText(data.userId, 64);
        const token = sanitizeText(data.token, 128);
        if (!userId || !token) {
          return jsonResponse({ ok: false, error: 'userId and token are required.' }, 400);
        }

        const key = `profile_v1:${userId}`;
        const existing = (await env.PLANET_WARS_KV.get(key, 'json')) as CloudProfileRecord | null;
        if (!existing || typeof existing !== 'object') {
          return jsonResponse({ ok: false, notFound: true, error: 'Profile not found.' }, 404);
        }
        if (existing.token !== token) {
          return jsonResponse({ ok: false, error: 'Invalid token.' }, 403);
        }

        return jsonResponse(
          {
            ok: true,
            nickname: existing.nickname,
            progression: existing.progression,
            updatedAt: existing.updatedAt,
          },
          200
        );
      }

      if (request.method === 'POST' && path === '/api/room') {
        const { data, error, status } = await readJsonBody<{
          offer?: unknown;
          mapConfig?: unknown;
          hostName?: unknown;
        }>(request, 48 * 1024);
        if (error || !data) {
          return jsonResponse({ error: error ?? 'Invalid body.' }, status ?? 400);
        }
        const offer = normalizeSdp(data.offer, 'offer');
        const mapConfig = sanitizeRoomMapConfig(data.mapConfig);
        if (!offer || !mapConfig) {
          return jsonResponse({ error: 'offer and mapConfig are required.' }, 400);
        }
        const hostName = sanitizeText(data.hostName, 24) || 'Host';
        const code = await allocateRoomCode(env.PLANET_WARS_KV);
        if (!code) {
          return jsonResponse({ error: 'Could not allocate a room code.' }, 503);
        }
        const record: RoomRecord = {
          code,
          offer,
          mapConfig,
          hostName,
          createdAt: Date.now(),
        };
        await env.PLANET_WARS_KV.put(roomKey(code), JSON.stringify(record), {
          expirationTtl: ROOM_TTL_SECONDS,
        });
        return jsonResponse({ code }, 201, { 'Cache-Control': 'no-store' });
      }

      const roomMatch = path.match(/^\/api\/room\/([A-Za-z0-9]{6})(?:\/answer)?$/);
      if (roomMatch) {
        const code = roomMatch[1].toUpperCase();
        const key = roomKey(code);
        if (request.method === 'GET' && path === `/api/room/${roomMatch[1]}`) {
          const room = (await env.PLANET_WARS_KV.get(key, 'json')) as RoomRecord | null;
          if (!room || typeof room !== 'object') {
            return jsonResponse({ error: 'Room not found.' }, 404, { 'Cache-Control': 'no-store' });
          }
          return jsonResponse(room, 200, { 'Cache-Control': 'no-store' });
        }
        if (request.method === 'POST' && path.toLowerCase() === `/api/room/${roomMatch[1].toLowerCase()}/answer`) {
          const { data, error, status } = await readJsonBody<{
            answer?: unknown;
            guestName?: unknown;
          }>(request, 48 * 1024);
          if (error || !data) {
            return jsonResponse({ error: error ?? 'Invalid body.' }, status ?? 400);
          }
          const answer = normalizeSdp(data.answer, 'answer');
          if (!answer) {
            return jsonResponse({ error: 'answer SDP is required.' }, 400);
          }
          const existing = (await env.PLANET_WARS_KV.get(key, 'json')) as RoomRecord | null;
          if (!existing || typeof existing !== 'object' || !existing.offer) {
            return jsonResponse({ error: 'Room not found.' }, 404, { 'Cache-Control': 'no-store' });
          }
          if (existing.answer) {
            return jsonResponse({ error: 'Room already answered.' }, 409, { 'Cache-Control': 'no-store' });
          }
          const next: RoomRecord = {
            ...existing,
            code,
            answer,
            guestName: sanitizeText(data.guestName, 24) || 'Guest',
          };
          await env.PLANET_WARS_KV.put(key, JSON.stringify(next), { expirationTtl: ROOM_TTL_SECONDS });
          return jsonResponse({ ok: true }, 200, { 'Cache-Control': 'no-store' });
        }
      }

      return jsonResponse({ error: 'Not Found' }, 404);
    } catch {
      return jsonResponse({ error: 'Internal Server Error' }, 500);
    }
  },
};
