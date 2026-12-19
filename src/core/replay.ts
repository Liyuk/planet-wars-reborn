import {
  DEFAULT_MAX_TURNS,
  createInitialState,
  createSnapshot,
  stepTurn,
} from './engine';
import { getMapByPreset, MAP_PRESETS } from './mapGenerator';
import {
  createTopologyForMode,
  stepTurnWithTopology,
  type HazardMode,
  type SpireTopology,
} from './roguelike';
import type { MapPresetId, MatchWinner, Order, TurnSnapshot } from './types';

export interface CompactReplay {
  id: string;
  version: 1;
  createdAt: number;
  preset: MapPresetId;
  seed: number;
  maxTurns: number;
  p1Name: string;
  p2Name: string;
  winner: Exclude<MatchWinner, null>;
  totalTurns: number;
  orders: Array<{
    t: number;
    p1: [number, number, number][];
    p2: [number, number, number][];
  }>;
}

const REPLAY_STORAGE_KEY = 'pw_replays_v1';
const MAX_LOCAL_REPLAYS = 30;
const MAX_IMPORT_BYTES = 512 * 1024;
const MAX_TURNS_BOUND = 2000;
const MAX_ORDERS_PER_TURN = 200;
const MAX_PLANET_ID = 100;
const MAX_SHIPS_PER_ORDER = 1_000_000;

const VALID_PRESETS: ReadonlySet<MapPresetId> = new Set<MapPresetId>(
  MAP_PRESETS.map((p) => p.id)
);

function generateReplayId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rep_${crypto.randomUUID()}`;
  }
  return `rep_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createCompactReplay(params: {
  preset: MapPresetId;
  seed: number;
  maxTurns?: number;
  p1Name: string;
  p2Name: string;
  winner: Exclude<MatchWinner, null>;
  totalTurns: number;
  orders: CompactReplay['orders'];
}): CompactReplay {
  return {
    id: generateReplayId(),
    version: 1,
    createdAt: Date.now(),
    preset: params.preset,
    seed: params.seed,
    maxTurns: params.maxTurns ?? DEFAULT_MAX_TURNS,
    p1Name: params.p1Name,
    p2Name: params.p2Name,
    winner: params.winner,
    totalTurns: params.totalTurns,
    orders: params.orders.map((entry) => ({
      t: entry.t,
      p1: entry.p1.map(([src, dst, ships]) => [src, dst, ships]),
      p2: entry.p2.map(([src, dst, ships]) => [src, dst, ships]),
    })),
  };
}

export function reconstructReplaySnapshots(replay: CompactReplay): TurnSnapshot[] {
  const planets = getMapByPreset(replay.preset, replay.seed);
  let state = createInitialState(planets, replay.maxTurns);
  const snapshots: TurnSnapshot[] = [createSnapshot(state)];

  const ordersByTurn = new Map<
    number,
    { p1: [number, number, number][]; p2: [number, number, number][] }
  >();
  for (const entry of replay.orders) {
    ordersByTurn.set(entry.t, { p1: entry.p1, p2: entry.p2 });
  }

  while (state.winner === null && state.turn < replay.totalTurns) {
    const turnOrders = ordersByTurn.get(state.turn);
    const p1Orders: Order[] = turnOrders
      ? turnOrders.p1.map(([sourceId, destinationId, ships]) => ({
          sourceId,
          destinationId,
          ships,
        }))
      : [];
    const p2Orders: Order[] = turnOrders
      ? turnOrders.p2.map(([sourceId, destinationId, ships]) => ({
          sourceId,
          destinationId,
          ships,
        }))
      : [];

    state = stepTurn(state, p1Orders, p2Orders);
    snapshots.push(createSnapshot(state));
  }

  return snapshots;
}

export function estimateReplayBytes(replay: CompactReplay): number {
  return new TextEncoder().encode(JSON.stringify(replay)).length;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isValidOrderTuple(tuple: unknown): tuple is [number, number, number] {
  if (!Array.isArray(tuple) || tuple.length !== 3) return false;
  const [src, dst, ships] = tuple;
  return (
    typeof src === 'number' &&
    Number.isInteger(src) &&
    src >= 0 &&
    src <= MAX_PLANET_ID &&
    typeof dst === 'number' &&
    Number.isInteger(dst) &&
    dst >= 0 &&
    dst <= MAX_PLANET_ID &&
    src !== dst &&
    typeof ships === 'number' &&
    Number.isInteger(ships) &&
    ships > 0 &&
    ships <= MAX_SHIPS_PER_ORDER
  );
}

function isValidCompactReplay(data: unknown): data is CompactReplay {
  if (!isPlainObject(data)) return false;

  if (typeof data.id !== 'string' || data.id.trim().length === 0 || data.id.length > 128) {
    return false;
  }
  if (data.version !== 1) return false;
  if (typeof data.createdAt !== 'number' || !Number.isFinite(data.createdAt) || data.createdAt < 0) {
    return false;
  }
  if (typeof data.preset !== 'string' || !VALID_PRESETS.has(data.preset as MapPresetId)) {
    return false;
  }
  if (typeof data.seed !== 'number' || !Number.isFinite(data.seed)) {
    return false;
  }
  if (
    typeof data.maxTurns !== 'number' ||
    !Number.isInteger(data.maxTurns) ||
    data.maxTurns < 1 ||
    data.maxTurns > MAX_TURNS_BOUND
  ) {
    return false;
  }
  if (typeof data.p1Name !== 'string' || data.p1Name.trim().length === 0 || data.p1Name.length > 64) {
    return false;
  }
  if (typeof data.p2Name !== 'string' || data.p2Name.trim().length === 0 || data.p2Name.length > 64) {
    return false;
  }
  if (data.winner !== 1 && data.winner !== 2 && data.winner !== 'draw') {
    return false;
  }
  if (
    typeof data.totalTurns !== 'number' ||
    !Number.isInteger(data.totalTurns) ||
    data.totalTurns < 0 ||
    data.totalTurns > data.maxTurns
  ) {
    return false;
  }
  if (!Array.isArray(data.orders) || data.orders.length > MAX_TURNS_BOUND) {
    return false;
  }

  for (const entry of data.orders) {
    if (!isPlainObject(entry)) return false;
    if (
      typeof entry.t !== 'number' ||
      !Number.isInteger(entry.t) ||
      entry.t < 0 ||
      entry.t > data.maxTurns
    ) {
      return false;
    }
    if (!Array.isArray(entry.p1) || entry.p1.length > MAX_ORDERS_PER_TURN) {
      return false;
    }
    if (!Array.isArray(entry.p2) || entry.p2.length > MAX_ORDERS_PER_TURN) {
      return false;
    }
    for (const tuple of entry.p1) {
      if (!isValidOrderTuple(tuple)) return false;
    }
    for (const tuple of entry.p2) {
      if (!isValidOrderTuple(tuple)) return false;
    }
  }

  return true;
}

export function loadLocalReplays(): CompactReplay[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(REPLAY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidCompactReplay).slice(0, MAX_LOCAL_REPLAYS);
  } catch {
    return [];
  }
}

export function saveLocalReplay(replay: CompactReplay): CompactReplay[] {
  const existing = loadLocalReplays();
  const next = [replay, ...existing.filter((r) => r.id !== replay.id)].slice(
    0,
    MAX_LOCAL_REPLAYS
  );
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function deleteLocalReplay(id: string): CompactReplay[] {
  const existing = loadLocalReplays();
  const next = existing.filter((r) => r.id !== id);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(REPLAY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function exportReplayJson(replay: CompactReplay): string {
  return JSON.stringify(replay);
}

export function importReplayJson(json: string): CompactReplay | null {
  if (typeof json !== 'string' || json.trim().length === 0) return null;
  if (new TextEncoder().encode(json).length > MAX_IMPORT_BYTES) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!isValidCompactReplay(parsed)) return null;
    return {
      id: parsed.id,
      version: 1,
      createdAt: parsed.createdAt,
      preset: parsed.preset,
      seed: parsed.seed,
      maxTurns: parsed.maxTurns,
      p1Name: parsed.p1Name,
      p2Name: parsed.p2Name,
      winner: parsed.winner,
      totalTurns: parsed.totalTurns,
      orders: parsed.orders.map((entry) => ({
        t: entry.t,
        p1: entry.p1.map(([src, dst, ships]) => [src, dst, ships]),
        p2: entry.p2.map(([src, dst, ships]) => [src, dst, ships]),
      })),
    };
  } catch {
    return null;
  }
}

export interface ShareReplayPayload {
  v: 1;
  blue: string;
  red: string;
  preset: MapPresetId;
  seed: number;
  hazardMode?: HazardMode;
  maxTurns?: number;
  winner?: Exclude<MatchWinner, null>;
  totalTurns?: number;
  orders?: CompactReplay['orders'];
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64: string): string {
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeShareReplayHash(payload: ShareReplayPayload): string {
  const full = `#replay=${toBase64Url(JSON.stringify(payload))}`;
  if (full.length <= 6000 || !payload.orders) return full;
  const slim: ShareReplayPayload = { ...payload, orders: undefined };
  return `#replay=${toBase64Url(JSON.stringify(slim))}`;
}

export function decodeShareReplayHash(hash: string): ShareReplayPayload | null {
  if (typeof hash !== 'string' || !hash.startsWith('#replay=')) return null;
  const raw = hash.slice('#replay='.length).trim();
  if (!raw || raw.length > 16000) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(raw)) as Partial<ShareReplayPayload>;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.blue !== 'string' ||
      typeof parsed.red !== 'string' ||
      typeof parsed.preset !== 'string' ||
      !VALID_PRESETS.has(parsed.preset as MapPresetId) ||
      typeof parsed.seed !== 'number' ||
      !Number.isFinite(parsed.seed)
    ) {
      return null;
    }
    const hazard: HazardMode =
      parsed.hazardMode === 'asteroid' ||
      parsed.hazardMode === 'blackhole' ||
      parsed.hazardMode === 'fog' ||
      parsed.hazardMode === 'koth'
        ? parsed.hazardMode
        : 'none';
    return {
      v: 1,
      blue: parsed.blue.slice(0, 48),
      red: parsed.red.slice(0, 48),
      preset: parsed.preset as MapPresetId,
      seed: parsed.seed,
      hazardMode: hazard,
      maxTurns: typeof parsed.maxTurns === 'number' && parsed.maxTurns > 0 ? Math.min(MAX_TURNS_BOUND, parsed.maxTurns) : DEFAULT_MAX_TURNS,
      winner: parsed.winner === 1 || parsed.winner === 2 || parsed.winner === 'draw' ? parsed.winner : undefined,
      totalTurns: typeof parsed.totalTurns === 'number' && parsed.totalTurns >= 0 ? Math.min(MAX_TURNS_BOUND, parsed.totalTurns) : undefined,
      orders: Array.isArray(parsed.orders) ? parsed.orders : undefined,
    };
  } catch {
    return null;
  }
}

export function reconstructShareReplaySnapshots(payload: ShareReplayPayload): {
  snapshots: TurnSnapshot[];
  topology?: SpireTopology;
} {
  const planets = getMapByPreset(payload.preset, payload.seed);
  const topology = createTopologyForMode(planets, payload.hazardMode ?? 'none', payload.seed);
  let state = createInitialState(planets, payload.maxTurns ?? DEFAULT_MAX_TURNS);
  const snapshots: TurnSnapshot[] = [createSnapshot(state)];
  if (!payload.orders || payload.orders.length === 0) {
    return { snapshots, topology };
  }

  const ordersByTurn = new Map<
    number,
    { p1: [number, number, number][]; p2: [number, number, number][] }
  >();
  for (const entry of payload.orders) {
    ordersByTurn.set(entry.t, { p1: entry.p1, p2: entry.p2 });
  }
  const limit = payload.totalTurns ?? state.maxTurns;
  while (state.winner === null && state.turn < limit) {
    const turnOrders = ordersByTurn.get(state.turn);
    const p1Orders: Order[] = turnOrders
      ? turnOrders.p1.map(([sourceId, destinationId, ships]) => ({ sourceId, destinationId, ships }))
      : [];
    const p2Orders: Order[] = turnOrders
      ? turnOrders.p2.map(([sourceId, destinationId, ships]) => ({ sourceId, destinationId, ships }))
      : [];
    state = stepTurnWithTopology(state, p1Orders, p2Orders, topology);
    snapshots.push(createSnapshot(state));
  }
  return { snapshots, topology };
}
