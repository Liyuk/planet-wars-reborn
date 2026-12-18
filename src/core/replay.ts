import {
  DEFAULT_MAX_TURNS,
  createInitialState,
  createSnapshot,
  stepTurn,
} from './engine';
import { getMapByPreset } from './mapGenerator';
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

const VALID_PRESETS: ReadonlySet<MapPresetId> = new Set<MapPresetId>([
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
