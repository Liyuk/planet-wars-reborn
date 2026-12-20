import { ALL_BOTS } from './bots';
import { createInitialState } from './engine';
import { assign3DElevation, getMapByPreset, MAP_PRESETS } from './mapGenerator';
import {
  createTopologyForMode,
  INITIAL_ENERGY,
  type HazardMode,
  type RoguelikeBattleState,
} from './roguelike';
import type { MapPresetId, Planet } from './types';

export const CHALLENGE_LIMITS = {
  title: 40,
  note: 80,
  shipsMin: 20,
  shipsMax: 800,
  coloniesMax: 8,
  turnsMin: 30,
  turnsMax: 500,
  bountyMax: 6,
  ordersMin: 3,
  ordersMax: 12,
  capMin: 40,
  capMax: 500,
  flareMin: 8,
  flareMax: 48,
  awakenMin: 5,
  awakenMax: 40,
  seedMax: 2_000_000_000,
} as const;

const HAZARDS: readonly HazardMode[] = ['none', 'asteroid', 'blackhole', 'fog'];
const PRESET_IDS = new Set<string>(MAP_PRESETS.map((preset) => preset.id));
const BOT_IDS = new Set<string>(ALL_BOTS.map((bot) => bot.info.id));

export interface CustomChallengeConfig {
  v: 1;
  title: string;
  note: string;
  preset: MapPresetId;
  seed: number;
  hazardMode: HazardMode;
  botId: string;
  enemyStartingShips: number;
  enemyExtraColonies: number;
  maxTurns: number;
  bountyPlanets?: number;
  maxOrdersPerTurn?: number;
  planetShipCap?: number;
  solarFlarePeriod?: number;
  neutralAwakenPeriod?: number;
  fleetIntercept?: boolean;
  space3d?: boolean;
}

function cleanText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function asInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) return null;
  return value;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = asInt(value);
  if (n === null) return fallback;
  return Math.max(min, Math.min(max, n));
}

function readLaw(
  value: unknown,
  min: number,
  max: number,
  mode: 'strict' | 'clamp'
): number | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  const n = asInt(value);
  if (n === null) return mode === 'strict' ? null : undefined;
  if (n === 0) return undefined;
  if (n < min || n > max) {
    if (mode === 'strict') return null;
    return Math.max(min, Math.min(max, n));
  }
  return n;
}

function buildConfig(raw: unknown, mode: 'strict' | 'clamp'): CustomChallengeConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return mode === 'strict' ? null : fallbackConfig();
  }
  const src = raw as Record<string, unknown>;
  if (mode === 'strict' && src.v !== 1) return null;

  const title = cleanText(src.title, CHALLENGE_LIMITS.title);
  const note = cleanText(src.note, CHALLENGE_LIMITS.note);
  if (mode === 'strict' && (!title || typeof src.title !== 'string' || typeof src.note !== 'string')) return null;

  const presetRaw = typeof src.preset === 'string' ? src.preset : '';
  if (mode === 'strict' && !PRESET_IDS.has(presetRaw)) return null;
  const preset = (PRESET_IDS.has(presetRaw) ? presetRaw : 'random') as MapPresetId;

  const seedRaw = asInt(src.seed);
  if (mode === 'strict' && (seedRaw === null || seedRaw < 0 || seedRaw > CHALLENGE_LIMITS.seedMax)) return null;
  const seed = seedRaw === null ? 2010 : Math.max(0, Math.min(CHALLENGE_LIMITS.seedMax, seedRaw));

  const hazardRaw = typeof src.hazardMode === 'string' ? src.hazardMode : '';
  if (mode === 'strict' && !HAZARDS.includes(hazardRaw as HazardMode)) return null;
  const hazardMode: HazardMode = HAZARDS.includes(hazardRaw as HazardMode) ? (hazardRaw as HazardMode) : 'none';

  const botRaw = typeof src.botId === 'string' ? src.botId : '';
  if (mode === 'strict' && !BOT_IDS.has(botRaw)) return null;
  const botId = BOT_IDS.has(botRaw) ? botRaw : ALL_BOTS[0].info.id;

  const ships = asInt(src.enemyStartingShips);
  if (
    mode === 'strict' &&
    (ships === null || ships < CHALLENGE_LIMITS.shipsMin || ships > CHALLENGE_LIMITS.shipsMax)
  ) {
    return null;
  }
  const enemyStartingShips = clampInt(
    src.enemyStartingShips,
    CHALLENGE_LIMITS.shipsMin,
    CHALLENGE_LIMITS.shipsMax,
    100
  );

  const colonies = asInt(src.enemyExtraColonies);
  if (
    mode === 'strict' &&
    (colonies === null || colonies < 0 || colonies > CHALLENGE_LIMITS.coloniesMax)
  ) {
    return null;
  }
  const enemyExtraColonies = clampInt(src.enemyExtraColonies, 0, CHALLENGE_LIMITS.coloniesMax, 0);

  const turns = asInt(src.maxTurns);
  if (mode === 'strict' && (turns === null || turns < CHALLENGE_LIMITS.turnsMin || turns > CHALLENGE_LIMITS.turnsMax)) {
    return null;
  }
  const maxTurns = clampInt(src.maxTurns, CHALLENGE_LIMITS.turnsMin, CHALLENGE_LIMITS.turnsMax, 200);

  const bountyPlanets = readLaw(src.bountyPlanets, 1, CHALLENGE_LIMITS.bountyMax, mode);
  const maxOrdersPerTurn = readLaw(src.maxOrdersPerTurn, CHALLENGE_LIMITS.ordersMin, CHALLENGE_LIMITS.ordersMax, mode);
  const planetShipCap = readLaw(src.planetShipCap, CHALLENGE_LIMITS.capMin, CHALLENGE_LIMITS.capMax, mode);
  const solarFlarePeriod = readLaw(src.solarFlarePeriod, CHALLENGE_LIMITS.flareMin, CHALLENGE_LIMITS.flareMax, mode);
  const neutralAwakenPeriod = readLaw(
    src.neutralAwakenPeriod,
    CHALLENGE_LIMITS.awakenMin,
    CHALLENGE_LIMITS.awakenMax,
    mode
  );
  if (
    bountyPlanets === null ||
    maxOrdersPerTurn === null ||
    planetShipCap === null ||
    solarFlarePeriod === null ||
    neutralAwakenPeriod === null
  ) {
    return null;
  }

  if (
    mode === 'strict' &&
    ((src.fleetIntercept !== undefined && typeof src.fleetIntercept !== 'boolean') ||
      (src.space3d !== undefined && typeof src.space3d !== 'boolean'))
  ) {
    return null;
  }

  const cfg: CustomChallengeConfig = {
    v: 1,
    title: title || '自定义挑战',
    note,
    preset,
    seed,
    hazardMode,
    botId,
    enemyStartingShips,
    enemyExtraColonies,
    maxTurns,
  };
  if (bountyPlanets) cfg.bountyPlanets = bountyPlanets;
  if (maxOrdersPerTurn) cfg.maxOrdersPerTurn = maxOrdersPerTurn;
  if (planetShipCap) cfg.planetShipCap = planetShipCap;
  if (solarFlarePeriod) cfg.solarFlarePeriod = solarFlarePeriod;
  if (neutralAwakenPeriod) cfg.neutralAwakenPeriod = neutralAwakenPeriod;
  if (src.fleetIntercept === true) cfg.fleetIntercept = true;
  if (src.space3d === true) cfg.space3d = true;
  return cfg;
}

function fallbackConfig(): CustomChallengeConfig {
  return {
    v: 1,
    title: '自定义挑战',
    note: '',
    preset: 'random',
    seed: 2010,
    hazardMode: 'none',
    botId: ALL_BOTS[0].info.id,
    enemyStartingShips: 100,
    enemyExtraColonies: 0,
    maxTurns: 200,
  };
}

export function normalizeChallengeConfig(raw: unknown): CustomChallengeConfig {
  return buildConfig(raw, 'clamp') ?? fallbackConfig();
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(token: string): string {
  const pad = token.length % 4 === 0 ? '' : '='.repeat(4 - (token.length % 4));
  const binary = atob(token.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeChallengeHash(cfg: CustomChallengeConfig): string {
  const canonical = normalizeChallengeConfig(cfg);
  return `#challenge=${toBase64Url(JSON.stringify(canonical))}`;
}

export function decodeChallengeHash(input: string): CustomChallengeConfig | null {
  if (typeof input !== 'string' || !input) return null;
  const match = input.match(/#challenge=([A-Za-z0-9_-]+)/);
  if (!match || match[1].length > 12000) return null;
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(match[1]));
    return buildConfig(parsed, 'strict');
  } catch {
    return null;
  }
}

function mapCenter(planets: readonly Planet[]): { x: number; y: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const planet of planets) {
    if (planet.x < minX) minX = planet.x;
    if (planet.x > maxX) maxX = planet.x;
    if (planet.y < minY) minY = planet.y;
    if (planet.y > maxY) maxY = planet.y;
  }
  if (!Number.isFinite(minX)) return { x: 15, y: 15 };
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

export function buildChallengeBattleState(cfg: CustomChallengeConfig): RoguelikeBattleState {
  const config = normalizeChallengeConfig(cfg);
  const rawPlanets = getMapByPreset(config.preset, config.seed).map((planet) => ({ ...planet }));
  const planets = config.space3d ? assign3DElevation(rawPlanets, config.seed) : rawPlanets;
  const home = planets.find((planet) => planet.owner === 2) ?? planets.find((planet) => planet.owner === 0);
  if (home) {
    if (home.owner !== 2) home.owner = 2;
    home.ships = config.enemyStartingShips;
    const neutrals = planets
      .filter((planet) => planet.owner === 0)
      .sort(
        (a, b) =>
          Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y)
      );
    for (const colony of neutrals.slice(0, config.enemyExtraColonies)) {
      colony.owner = 2;
      colony.ships = Math.max(15, Math.round(config.enemyStartingShips * 0.28));
      colony.growthRate = Math.max(2, colony.growthRate);
    }
  }

  let bountyPlanetIds: number[] | undefined;
  if (config.bountyPlanets && config.bountyPlanets > 0) {
    const center = mapCenter(planets);
    const neutrals = planets.filter((planet) => planet.owner === 0);
    const picked = neutrals
      .sort(
        (a, b) =>
          Math.hypot(a.x - center.x, a.y - center.y) - Math.hypot(b.x - center.x, b.y - center.y)
      )
      .slice(0, config.bountyPlanets)
      .map((planet) => planet.id);
    if (picked.length > 0) bountyPlanetIds = picked;
  }

  return {
    game: createInitialState(planets, config.maxTurns, {
      fleetIntercept: Boolean(config.fleetIntercept),
      space3d: Boolean(config.space3d),
    }),
    stage: 0,
    botId: config.botId,
    relicIds: [],
    wonders: [],
    topology: createTopologyForMode(planets, config.hazardMode, config.seed),
    energy: INITIAL_ENERGY,
    skillCooldowns: {
      'warp-surge': 0,
      'emp-freeze': 0,
      mobilize: 0,
    },
    events: [],
    mercyStreak: 0,
    ...(bountyPlanetIds ? { bountyPlanetIds } : {}),
    ...(config.maxOrdersPerTurn !== undefined ? { maxOrdersPerTurn: config.maxOrdersPerTurn } : {}),
    ...(config.planetShipCap !== undefined ? { planetShipCap: config.planetShipCap } : {}),
    ...(config.solarFlarePeriod !== undefined ? { solarFlarePeriod: config.solarFlarePeriod } : {}),
    ...(config.neutralAwakenPeriod !== undefined ? { neutralAwakenPeriod: config.neutralAwakenPeriod } : {}),
  };
}
