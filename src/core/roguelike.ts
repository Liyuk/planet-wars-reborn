import {
  cloneFleets,
  clonePlanets,
  computeStats,
  createInitialState,
  DEFAULT_MAX_TURNS,
  planetDistance,
} from './engine';
import { createRng, getMapByPreset, MAP_PRESETS } from './mapGenerator';
import type {
  Fleet,
  GameState,
  MatchWinner,
  Order,
  Owner,
  Planet,
  PlayerId,
  MapPresetId,
} from './types';

// ============================================================================
// Relics
// ============================================================================

export type RelicArchetype = 'warp' | 'economy' | 'fortress' | 'sniper';

export interface RelicDef {
  id: string;
  name: string;
  archetype: RelicArchetype;
  archetypeLabel: string;
  description: string;
  color: string;
}

export const RELICS: RelicDef[] = [
  {
    id: 'warp-core',
    name: '曲速引擎核心',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '我方舰队飞行时间 -1 回合（最短 1 回合）',
    color: '#38bdf8',
  },
  {
    id: 'warp-impact',
    name: '跃迁冲击波',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '我方舰队抵达敌方或中立星球时，造成 +15% 有效冲击力',
    color: '#0ea5e9',
  },
  {
    id: 'slipstream-drive',
    name: '滑流推进器',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '我方航程 ≥ 5 回合的舰队飞行时间额外 -1 回合（最短 1 回合）',
    color: '#0284c7',
  },
  {
    id: 'phase-disruptor',
    name: '相位干扰器',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '敌方派往我方星球的舰队飞行时间 +1 回合',
    color: '#7dd3fc',
  },
  {
    id: 'colony-refund',
    name: '殖民返还协议',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '每次成功占领中立星球时，立即返还 +12 艘战舰',
    color: '#facc15',
  },
  {
    id: 'overclock-forge',
    name: '超频产线',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '我方产能 ≥ 4 的星球每回合额外产出 +1 艘战舰',
    color: '#eab308',
  },
  {
    id: 'stellar-bank',
    name: '星际银行',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '每回合额外获得 +10 点指挥官能量',
    color: '#fde047',
  },
  {
    id: 'mineral-extractors',
    name: '深度采矿机',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '每次成功占领中立星球时，该星球永久 +1 产能',
    color: '#ca8a04',
  },
  {
    id: 'bastion-plating',
    name: '行星堡垒化',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '我方星球获得 +25% 驻军防御效能',
    color: '#4ade80',
  },
  {
    id: 'counter-protocol',
    name: '反击协议',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '每当敌方对我方星球的进攻失败时，该星球获得 +15 艘战舰',
    color: '#22c55e',
  },
  {
    id: 'aegis-matrix',
    name: '宙斯盾矩阵',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '开局时我方所有已占领星球额外获得 +15 艘战舰',
    color: '#16a34a',
  },
  {
    id: 'thorns-grid',
    name: '反伤力场',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '敌方进攻我方星球时，敌方抵达舰队有效战力降低 15%',
    color: '#86efac',
  },
  {
    id: 'vanguard-fleet',
    name: '先锋舰队',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '我方初始母星开局额外获得 +40 艘战舰',
    color: '#f472b6',
  },
  {
    id: 'armor-piercer',
    name: '破甲弹头',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '我方进攻中立星球时获得 +25% 有效攻击力',
    color: '#ec4899',
  },
  {
    id: 'long-range-optics',
    name: '远距瞄准镜',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '航程 ≥ 4 回合的我方进攻舰队获得 +20% 有效攻击力',
    color: '#db2777',
  },
  {
    id: 'executioner-core',
    name: '处决核心',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '我方进攻敌方星球时获得 +20% 有效攻击力',
    color: '#f43f5e',
  },
];

export function getRelicById(id: string): RelicDef | undefined {
  return RELICS.find((r) => r.id === id);
}

// ============================================================================
// Commander Skills
// ============================================================================

export type SkillId = 'warp-surge' | 'emp-freeze' | 'mobilize';

export interface CommanderSkillDef {
  id: SkillId;
  name: string;
  hotkey: string;
  cost: number;
  cooldown: number;
  description: string;
}

export const INITIAL_ENERGY = 60;
export const MAX_ENERGY = 100;
export const ENERGY_PER_TURN = 15;

export const COMMANDER_SKILLS: CommanderSkillDef[] = [
  {
    id: 'warp-surge',
    name: '曲速突进',
    hotkey: 'Q',
    cost: 50,
    cooldown: 3,
    description: '所有我方在途舰队立即推进 2 回合',
  },
  {
    id: 'emp-freeze',
    name: 'EMP 冻结',
    hotkey: 'W',
    cost: 60,
    cooldown: 4,
    description: '冻结所有敌方在途舰队 1 回合（剩余航程 +1）',
  },
  {
    id: 'mobilize',
    name: '紧急动员',
    hotkey: 'E',
    cost: 70,
    cooldown: 4,
    description: '所有我方星球立即获得 2 × 产能 的战舰增援',
  },
];

// ============================================================================
// Wonders
// ============================================================================

export type WonderType = 'warp-gate' | 'fortress' | 'supernova';

export interface PlanetWonder {
  planetId: number;
  type: WonderType;
  label: string;
  description: string;
  countdown?: number;
}

export const SUPERNOVA_COUNTDOWN = 25;
export const SUPERNOVA_BLAST_RADIUS = 6;

const WONDER_TEMPLATES: Record<WonderType, { label: string; description: string; countdown?: number }> = {
  'warp-gate': {
    label: '曲速星门',
    description: '从此星球出发的舰队飞行时间减半',
  },
  fortress: {
    label: '星际要塞',
    description: '驻守防御效能 +25%，且每回合额外 +1 产能',
  },
  supernova: {
    label: '超新星奇点',
    description: '25 回合后爆发，摧毁自身驻军并重创周围 6 格内星球',
    countdown: SUPERNOVA_COUNTDOWN,
  },
};

// ============================================================================
// Spire Stages & Daily Mutators
// ============================================================================

export interface SpireStageDef {
  stage: number;
  act: 1 | 2 | 3 | 4;
  actTitle: string;
  title: string;
  botId: string;
  preset: MapPresetId;
  wonders: number;
  enemyStartingShips: number;
  isBoss?: boolean;
}

export const FINAL_BOSS_BOT_IDS = ['deepseek-bocsimacko', 'sol-voronoi', 'hydrogen-minimax'] as const;

export const BOSS_BOT_IDS = [
  ...FINAL_BOSS_BOT_IDS,
  'sol-champion',
  'hydrogen-champion',
  'grok-champion',
] as const;

export const SPIRE_STAGES: SpireStageDef[] = [
  // Act I: 星海边缘 (Floors 1–5)
  {
    stage: 1,
    act: 1,
    actTitle: '星海边缘',
    title: '第 1 层 · 边境前哨',
    botId: 'pacifist-turtle',
    preset: 'random',
    wonders: 0,
    enemyStartingShips: 60,
  },
  {
    stage: 2,
    act: 1,
    actTitle: '星海边缘',
    title: '第 2 层 · 迷失航道',
    botId: 'random',
    preset: 'classic-ring',
    wonders: 0,
    enemyStartingShips: 70,
  },
  {
    stage: 3,
    act: 1,
    actTitle: '星海边缘',
    title: '第 3 层 · 扩张前哨',
    botId: 'expand-2010',
    preset: 'twin-bridges',
    wonders: 1,
    enemyStartingShips: 75,
  },
  {
    stage: 4,
    act: 1,
    actTitle: '星海边缘',
    title: '第 4 层 · 掠夺者航道',
    botId: 'bully-2010',
    preset: 'twin-archipelago',
    wonders: 1,
    enemyStartingShips: 85,
  },
  {
    stage: 5,
    act: 1,
    actTitle: '星海边缘',
    title: '第 5 层 · 群岛淘金',
    botId: 'prospector',
    preset: 'cluster-clash',
    wonders: 1,
    enemyStartingShips: 95,
  },
  // Act II: 星云走廊 (Floors 6–10)
  {
    stage: 6,
    act: 2,
    actTitle: '星云走廊',
    title: '第 6 层 · 狂怒星环',
    botId: 'rage',
    preset: 'orbital-lanes',
    wonders: 1,
    enemyStartingShips: 95,
  },
  {
    stage: 7,
    act: 2,
    actTitle: '星云走廊',
    title: '第 7 层 · 贪婪矿区',
    botId: 'greed-miner',
    preset: 'meteor-belt',
    wonders: 1,
    enemyStartingShips: 100,
  },
  {
    stage: 8,
    act: 2,
    actTitle: '星云走廊',
    title: '第 8 层 · 秃鹫猎场',
    botId: 'vulture-sniper',
    preset: 'hourglass-pass',
    wonders: 2,
    enemyStartingShips: 100,
  },
  {
    stage: 9,
    act: 2,
    actTitle: '星云走廊',
    title: '第 9 层 · 边缘指挥官',
    botId: 'tactician',
    preset: 'crossroads-nexus',
    wonders: 2,
    enemyStartingShips: 100,
  },
  {
    stage: 10,
    act: 2,
    actTitle: '星云走廊',
    title: '第 10 层 · 螺旋博弈',
    botId: 'strategist',
    preset: 'spiral-galaxy',
    wonders: 2,
    enemyStartingShips: 110,
  },
  // Act III: 深空要塞 (Floors 11–15)
  {
    stage: 11,
    act: 3,
    actTitle: '深空要塞',
    title: '第 11 层 · 背包算力',
    botId: 'knapsack-econ',
    preset: 'binary-stars',
    wonders: 2,
    enemyStartingShips: 105,
  },
  {
    stage: 12,
    act: 3,
    actTitle: '深空要塞',
    title: '第 12 层 · 前线中继',
    botId: 'frontline-relay',
    preset: 'vortex-rift',
    wonders: 2,
    enemyStartingShips: 110,
  },
  {
    stage: 13,
    act: 3,
    actTitle: '深空要塞',
    title: '第 13 层 · 铁壁反制',
    botId: 'iron-counter',
    preset: 'starlight-arch',
    wonders: 2,
    enemyStartingShips: 110,
  },
  {
    stage: 14,
    act: 3,
    actTitle: '深空要塞',
    title: '第 14 层 · 星云霸主',
    botId: 'overlord',
    preset: 'singularity-void',
    wonders: 2,
    enemyStartingShips: 115,
  },
  {
    stage: 15,
    act: 3,
    actTitle: '深空要塞',
    title: '第 15 层 · 深空闪击',
    botId: 'deepseek-blitz',
    preset: 'nebula-ring',
    wonders: 2,
    enemyStartingShips: 115,
  },
  // Act IV: 终极王座 (Floors 16–20)
  {
    stage: 16,
    act: 4,
    actTitle: '终极王座',
    title: '第 16 层 · 沃罗诺伊防线',
    botId: 'voronoi-warden',
    preset: 'diamond-citadel',
    wonders: 2,
    enemyStartingShips: 115,
  },
  {
    stage: 17,
    act: 4,
    actTitle: '终极王座',
    title: '第 17 层 · 格罗克试炼',
    botId: 'grok-champion',
    preset: 'hyperion-crown',
    wonders: 2,
    enemyStartingShips: 120,
  },
  {
    stage: 18,
    act: 4,
    actTitle: '终极王座',
    title: '第 18 层 · 氢核殿堂',
    botId: 'hydrogen-champion',
    preset: 'central-fortress',
    wonders: 3,
    enemyStartingShips: 120,
  },
  {
    stage: 19,
    act: 4,
    actTitle: '终极王座',
    title: '第 19 层 · 太阳王座',
    botId: 'sol-champion',
    preset: 'titan-bastion',
    wonders: 3,
    enemyStartingShips: 125,
  },
  {
    stage: 20,
    act: 4,
    actTitle: '终极王座',
    title: '终局 Boss · 终极王座',
    botId: 'deepseek-bocsimacko',
    preset: 'omega-colosseum',
    wonders: 3,
    enemyStartingShips: 130,
    isBoss: true,
  },
];

export type DailyMutatorId =
  | 'growth-1.5'
  | 'center-fortress-10'
  | 'hyper-universe'
  | 'boss-headstart-50'
  | 'double-supernova';

export interface DailyMutator {
  id: DailyMutatorId;
  name: string;
  description: string;
}

export const DAILY_MUTATORS: DailyMutator[] = [
  {
    id: 'growth-1.5',
    name: '产兵×1.5',
    description: '所有星球每回合产兵效率提升至 1.5 倍',
  },
  {
    id: 'center-fortress-10',
    name: '中心10产要塞',
    description: '地图中心中立星球升级为 10 产要塞（初始 80 兵）',
  },
  {
    id: 'hyper-universe',
    name: '极速宇宙',
    description: '所有舰队飞行时间缩短 33%（最短 1 回合）',
  },
  {
    id: 'boss-headstart-50',
    name: 'Boss先手+50兵',
    description: '敌方初始母星开局额外获得 +50 艘战舰',
  },
  {
    id: 'double-supernova',
    name: '双超新星',
    description: '星图上额外生成两颗 25 回合后爆发的超新星奇点',
  },
];

export interface DailyChallenge {
  dateKey: string;
  seed: number;
  preset: MapPresetId;
  botId: string;
  mutator: DailyMutator;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDailyChallenge(dateStr?: string): DailyChallenge {
  const dateKey = dateStr && dateStr.trim().length > 0 ? dateStr.trim() : getTodayDateKey();
  const seed = hashString(`pw-daily-${dateKey}`);
  const rng = createRng(seed);

  const presetIndex = Math.floor(rng() * MAP_PRESETS.length);
  const preset = MAP_PRESETS[presetIndex].id;

  const dailyBots = ['tactician', 'strategist', 'overlord', ...BOSS_BOT_IDS];
  const botId = dailyBots[Math.floor(rng() * dailyBots.length)];

  const mutator = DAILY_MUTATORS[Math.floor(rng() * DAILY_MUTATORS.length)];

  return {
    dateKey,
    seed,
    preset,
    botId,
    mutator,
  };
}

// ============================================================================
// Spire Run Persistence
// ============================================================================

export const SPIRE_STORAGE_KEY = 'pw_spire_run_v1';

export const MAX_SPIRE_STAGE = SPIRE_STAGES.length;

export interface SpireRunState {
  runId: string;
  seed: number;
  currentStage: number; // 1..20
  maxStage: number; // 20
  ownedRelicIds: string[];
  bossBotId: string;
  completed: boolean;
  failed: boolean;
  startedAt: number;
}

export function loadSpireRun(): SpireRunState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(SPIRE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SpireRunState;
    if (!parsed || typeof parsed.currentStage !== 'number' || !Array.isArray(parsed.ownedRelicIds)) {
      return null;
    }
    return {
      ...parsed,
      maxStage: typeof parsed.maxStage === 'number' ? parsed.maxStage : MAX_SPIRE_STAGE,
    };
  } catch {
    return null;
  }
}

export function saveSpireRun(run: SpireRunState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SPIRE_STORAGE_KEY, JSON.stringify(run));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSpireRun(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(SPIRE_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function createNewSpireRun(seed: number = Date.now()): SpireRunState {
  const rng = createRng(seed);
  const bossBotId = FINAL_BOSS_BOT_IDS[Math.floor(rng() * FINAL_BOSS_BOT_IDS.length)];
  const run: SpireRunState = {
    runId: `spire-${seed}`,
    seed,
    currentStage: 1,
    maxStage: MAX_SPIRE_STAGE,
    ownedRelicIds: [],
    bossBotId,
    completed: false,
    failed: false,
    startedAt: Date.now(),
  };
  saveSpireRun(run);
  return run;
}

export function rollRelicDraft(ownedRelicIds: readonly string[], seed: number): RelicDef[] {
  const owned = new Set(ownedRelicIds);
  const pool = RELICS.filter((r) => !owned.has(r.id));
  if (pool.length <= 3) return [...pool];

  const rng = createRng(seed);
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }
  return shuffled.slice(0, 3);
}

// ============================================================================
// Battle State & Turn Engine (Roguelike wrapper around core types)
// ============================================================================

export interface RoguelikeBattleState {
  game: GameState;
  stage: number;
  botId: string;
  relicIds: string[];
  wonders: PlanetWonder[];
  mutator?: DailyMutator;
  energy: number;
  skillCooldowns: Record<SkillId, number>;
  events: string[];
}

function assignWonders(
  planets: readonly Planet[],
  count: number,
  seed: number,
  forceTypes?: WonderType[]
): PlanetWonder[] {
  if (count <= 0 && (!forceTypes || forceTypes.length === 0)) return [];
  const rng = createRng(seed ^ 0x9e3779b9);
  const candidates = planets.filter((p) => p.owner === 0);
  const shuffled = [...candidates];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  const wonders: PlanetWonder[] = [];
  const types: WonderType[] = ['warp-gate', 'fortress', 'supernova'];
  const total = forceTypes ? forceTypes.length : Math.min(count, shuffled.length);

  for (let i = 0; i < total && i < shuffled.length; i++) {
    const p = shuffled[i];
    const type = forceTypes ? forceTypes[i] : types[Math.floor(rng() * types.length)];
    const tmpl = WONDER_TEMPLATES[type];
    wonders.push({
      planetId: p.id,
      type,
      label: tmpl.label,
      description: tmpl.description,
      countdown: tmpl.countdown,
    });
  }

  return wonders;
}

export function initStageBattle(
  stage: number,
  relics: readonly string[],
  seed: number,
  dailyMutator?: DailyMutator
): RoguelikeBattleState {
  const clampedStage = Math.max(1, Math.min(MAX_SPIRE_STAGE, stage));
  const stageDef = SPIRE_STAGES.find((s) => s.stage === clampedStage) ?? SPIRE_STAGES[0];
  const planets = getMapByPreset(stageDef.preset, seed);

  const relicSet = new Set(relics);

  // Relic: vanguard-fleet (+40 ships on P1 starting homeworld)
  if (relicSet.has('vanguard-fleet')) {
    const p1Home = planets.find((p) => p.owner === 1);
    if (p1Home) {
      p1Home.ships += 40;
    }
  }

  // Relic: aegis-matrix (+15 starting ships on all owned P1 planets)
  if (relicSet.has('aegis-matrix')) {
    for (const p of planets) {
      if (p.owner === 1) {
        p.ships += 15;
      }
    }
  }

  // Daily Mutator: center-fortress-10
  if (dailyMutator?.id === 'center-fortress-10') {
    const neutrals = planets.filter((p) => p.owner === 0);
    if (neutrals.length > 0) {
      let centerPlanet = neutrals[0];
      let bestDist = Math.hypot(centerPlanet.x - 15, centerPlanet.y - 15);
      for (const n of neutrals) {
        const d = Math.hypot(n.x - 15, n.y - 15);
        if (d < bestDist) {
          bestDist = d;
          centerPlanet = n;
        }
      }
      centerPlanet.growthRate = 10;
      centerPlanet.ships = 80;
    }
  }

  // P2 homeworld starting ships (unless daily mutator overrides)
  const p2Home = planets.find((p) => p.owner === 2);
  if (p2Home) {
    if (dailyMutator?.id === 'boss-headstart-50') {
      p2Home.ships += 50;
    } else {
      p2Home.ships = stageDef.enemyStartingShips;
    }
  }

  // Wonders
  const wonders = assignWonders(planets, stageDef.wonders, seed);
  if (dailyMutator?.id === 'double-supernova') {
    const existingIds = new Set(wonders.map((w) => w.planetId));
    const available = planets.filter((p) => p.owner === 0 && !existingIds.has(p.id));
    const extra = assignWonders(available, 2, seed + 777, ['supernova', 'supernova']);
    wonders.push(...extra);
  }

  let botId = stageDef.botId;
  if (stageDef.isBoss) {
    const rng = createRng(seed ^ 0x517cc1b7);
    botId = FINAL_BOSS_BOT_IDS[Math.floor(rng() * FINAL_BOSS_BOT_IDS.length)];
  }

  return {
    game: createInitialState(planets, DEFAULT_MAX_TURNS),
    stage: stageDef.stage,
    botId,
    relicIds: [...relics],
    wonders,
    mutator: dailyMutator,
    energy: INITIAL_ENERGY,
    skillCooldowns: {
      'warp-surge': 0,
      'emp-freeze': 0,
      mobilize: 0,
    },
    events: [],
  };
}

export function applyCommanderSkill(
  battle: RoguelikeBattleState,
  skillId: SkillId
): RoguelikeBattleState {
  if (battle.game.winner !== null) return battle;
  const skill = COMMANDER_SKILLS.find((s) => s.id === skillId);
  if (!skill) return battle;
  if (battle.energy < skill.cost) return battle;
  if (battle.skillCooldowns[skillId] > 0) return battle;

  const planets = clonePlanets(battle.game.planets);
  const fleets = cloneFleets(battle.game.fleets);
  const events = [...battle.events];

  if (skillId === 'warp-surge') {
    let count = 0;
    for (const f of fleets) {
      if (f.owner === 1) {
        f.turnsRemaining = Math.max(1, f.turnsRemaining - 2);
        count++;
      }
    }
    events.push(`指挥官技能【${skill.name}】：推进 ${count} 支我方舰队`);
  } else if (skillId === 'emp-freeze') {
    let count = 0;
    for (const f of fleets) {
      if (f.owner === 2) {
        f.turnsRemaining += 1;
        count++;
      }
    }
    events.push(`指挥官技能【${skill.name}】：冻结 ${count} 支敌方舰队`);
  } else if (skillId === 'mobilize') {
    let totalGain = 0;
    for (const p of planets) {
      if (p.owner === 1) {
        const gain = 2 * p.growthRate;
        p.ships += gain;
        totalGain += gain;
      }
    }
    events.push(`指挥官技能【${skill.name}】：全军增援 +${totalGain} 战舰`);
  }

  return {
    ...battle,
    game: {
      ...battle.game,
      planets,
      fleets,
    },
    energy: battle.energy - skill.cost,
    skillCooldowns: {
      ...battle.skillCooldowns,
      [skillId]: skill.cooldown,
    },
    events,
  };
}

function applyRoguelikeOrders(
  planets: Planet[],
  fleets: Fleet[],
  orders: readonly Order[],
  player: PlayerId,
  nextFleetIdRef: { value: number },
  relicSet: Set<string>,
  wonderByPlanet: Map<number, PlanetWonder>,
  mutator?: DailyMutator
): void {
  for (const order of orders) {
    const ships = Math.floor(order.ships);
    if (!Number.isFinite(ships) || ships <= 0) continue;
    if (order.sourceId === order.destinationId) continue;

    const src = planets[order.sourceId];
    const dst = planets[order.destinationId];
    if (!src || !dst) continue;
    if (src.owner !== player) continue;
    if (ships > src.ships) continue;

    src.ships -= ships;
    let dist = planetDistance(src, dst);

    const wonder = wonderByPlanet.get(src.id);
    if (wonder?.type === 'warp-gate') {
      dist = Math.max(1, Math.ceil(dist / 2));
    }

    if (mutator?.id === 'hyper-universe') {
      dist = Math.max(1, Math.ceil(dist * 0.67));
    }

    if (player === 1 && relicSet.has('slipstream-drive') && dist >= 5) {
      dist = Math.max(1, dist - 1);
    }

    if (player === 1 && relicSet.has('warp-core')) {
      dist = Math.max(1, dist - 1);
    }

    if (player === 2 && relicSet.has('phase-disruptor') && dst.owner === 1) {
      dist += 1;
    }

    fleets.push({
      id: nextFleetIdRef.value++,
      owner: player,
      ships,
      sourceId: src.id,
      destinationId: dst.id,
      totalTurns: dist,
      turnsRemaining: dist,
    });
  }
}

export function stepRoguelikeTurn(
  battle: RoguelikeBattleState,
  p1Orders: readonly Order[],
  p2Orders: readonly Order[]
): RoguelikeBattleState {
  if (battle.game.winner !== null) {
    return battle;
  }

  const relicSet = new Set(battle.relicIds);
  const planets = clonePlanets(battle.game.planets);
  const fleets = cloneFleets(battle.game.fleets);
  const wonders = battle.wonders.map((w) => ({ ...w }));
  const wonderByPlanet = new Map<number, PlanetWonder>();
  for (const w of wonders) {
    wonderByPlanet.set(w.planetId, w);
  }
  const nextFleetIdRef = { value: battle.game.nextFleetId };
  const events: string[] = [];

  // 1. Departure
  applyRoguelikeOrders(planets, fleets, p1Orders, 1, nextFleetIdRef, relicSet, wonderByPlanet, battle.mutator);
  applyRoguelikeOrders(planets, fleets, p2Orders, 2, nextFleetIdRef, relicSet, wonderByPlanet, battle.mutator);

  // 2. Advancement
  for (const p of planets) {
    if (p.owner !== 0) {
      let growth = p.growthRate;
      const wonder = wonderByPlanet.get(p.id);
      if (wonder?.type === 'fortress') {
        growth += 1;
      }
      if (battle.mutator?.id === 'growth-1.5') {
        growth = Math.ceil(growth * 1.5);
      }
      if (p.owner === 1 && relicSet.has('overclock-forge') && p.growthRate >= 4) {
        growth += 1;
      }
      p.ships += growth;
    }
  }
  for (const f of fleets) {
    f.turnsRemaining -= 1;
  }

  // 3. Arrival
  const arrivingByPlanet = new Map<number, Fleet[]>();
  const remainingFleets: Fleet[] = [];

  for (const f of fleets) {
    if (f.turnsRemaining <= 0) {
      const list = arrivingByPlanet.get(f.destinationId);
      if (list) list.push(f);
      else arrivingByPlanet.set(f.destinationId, [f]);
    } else {
      remainingFleets.push(f);
    }
  }

  for (const [planetId, arriving] of arrivingByPlanet.entries()) {
    const planet = planets[planetId];
    if (!planet) continue;

    const prevOwner = planet.owner;
    const wonder = wonderByPlanet.get(planetId);

    // Compute raw forces
    const rawForces: Record<Owner, number> = { 0: 0, 1: 0, 2: 0 };
    rawForces[planet.owner] += planet.ships;
    let p2Arrived = 0;
    let p1Arrived = 0;
    let p1LongRangeArrived = 0;
    for (const f of arriving) {
      rawForces[f.owner] += f.ships;
      if (f.owner === 1) {
        p1Arrived += f.ships;
        if (f.totalTurns >= 4) p1LongRangeArrived += f.ships;
      }
      if (f.owner === 2) p2Arrived += f.ships;
    }

    // Apply relic & wonder combat modifiers
    let p1AtkMult = 1;
    if (p1Arrived > 0 && prevOwner !== 1) {
      if (relicSet.has('warp-impact')) p1AtkMult += 0.15;
      if (prevOwner === 0 && relicSet.has('armor-piercer')) p1AtkMult += 0.25;
      if (prevOwner === 2 && relicSet.has('executioner-core')) p1AtkMult += 0.2;
      if (relicSet.has('long-range-optics') && p1LongRangeArrived > 0) {
        p1AtkMult += 0.2 * (p1LongRangeArrived / p1Arrived);
      }
    }

    let p1DefMult = 1;
    if (prevOwner === 1 && p2Arrived > 0) {
      if (relicSet.has('bastion-plating')) p1DefMult += 0.25;
      if (wonder?.type === 'fortress') p1DefMult += 0.25;
    }

    let p2AtkMult = 1;
    if (prevOwner === 1 && p2Arrived > 0 && relicSet.has('thorns-grid')) {
      p2AtkMult *= 0.85;
    }

    let p2DefMult = 1;
    if (prevOwner === 2 && p1Arrived > 0 && wonder?.type === 'fortress') {
      p2DefMult += 0.25;
    }

    const effectiveForces: Record<Owner, number> = {
      0: rawForces[0],
      1:
        (prevOwner === 1 ? planet.ships * p1DefMult : 0) +
        p1Arrived * (prevOwner !== 1 ? p1AtkMult : 1),
      2:
        (prevOwner === 2 ? planet.ships * p2DefMult : 0) +
        p2Arrived * (prevOwner === 1 ? p2AtkMult : 1),
    };

    const entries: Array<{ owner: Owner; ships: number }> = [
      { owner: 0 as Owner, ships: effectiveForces[0] },
      { owner: 1 as Owner, ships: effectiveForces[1] },
      { owner: 2 as Owner, ships: effectiveForces[2] },
    ]
      .filter((e) => e.ships > 0)
      .sort((a, b) => b.ships - a.ships);

    if (entries.length === 0) {
      planet.ships = 0;
    } else if (entries.length === 1) {
      const winner = entries[0].owner;
      planet.owner = winner;
      if (winner === 1 && prevOwner !== 1 && p1AtkMult > 1) {
        planet.ships = Math.max(1, Math.round(entries[0].ships / p1AtkMult));
      } else if (winner === 1 && prevOwner === 1 && p1DefMult > 1) {
        planet.ships = Math.round(rawForces[1]);
      } else if (winner === 2 && prevOwner === 2 && p2DefMult > 1) {
        planet.ships = Math.round(rawForces[2]);
      } else {
        planet.ships = Math.round(entries[0].ships);
      }
    } else {
      const top1 = entries[0];
      const top2 = entries[1];
      if (Math.abs(top1.ships - top2.ships) < 0.0001) {
        planet.ships = 0;
      } else {
        planet.owner = top1.owner;
        const diff = top1.ships - top2.ships;
        if (top1.owner === 1 && prevOwner !== 1 && p1AtkMult > 1) {
          planet.ships = Math.max(1, Math.round(diff / p1AtkMult));
        } else if (top1.owner === 1 && prevOwner === 1 && p1DefMult > 1) {
          planet.ships = Math.min(Math.round(rawForces[1]), Math.max(1, Math.round(diff / p1DefMult)));
        } else if (top1.owner === 2 && prevOwner === 2 && p2DefMult > 1) {
          planet.ships = Math.min(Math.round(rawForces[2]), Math.max(1, Math.round(diff / p2DefMult)));
        } else {
          planet.ships = Math.max(1, Math.round(diff));
        }
      }
    }

    // Post-combat relic triggers
    if (prevOwner === 0 && planet.owner === 1 && relicSet.has('colony-refund')) {
      planet.ships += 12;
      events.push(`殖民返还：星球 #${planet.id} 获得 +12 战舰`);
    }

    if (prevOwner === 0 && planet.owner === 1 && relicSet.has('mineral-extractors')) {
      planet.growthRate += 1;
      events.push(`深度采矿机：星球 #${planet.id} 产能永久 +1`);
    }

    if (prevOwner === 1 && p2Arrived > 0 && planet.owner === 1 && relicSet.has('counter-protocol')) {
      planet.ships += 15;
      events.push(`反击协议：星球 #${planet.id} 击退敌军，获得 +15 战舰`);
    }
  }

  // 4. Supernova countdown & eruption
  for (const w of wonders) {
    if (w.type === 'supernova' && w.countdown !== undefined && w.countdown > 0) {
      w.countdown -= 1;
      if (w.countdown <= 0) {
        const src = planets[w.planetId];
        if (src) {
          src.owner = 0;
          src.ships = 0;
          src.growthRate = 0;
          for (const p of planets) {
            if (p.id !== src.id && planetDistance(src, p) <= SUPERNOVA_BLAST_RADIUS) {
              p.ships = Math.floor(p.ships * 0.5);
            }
          }
          events.push(`超新星爆发！星球 #${src.id} 坍缩并重创周围星域`);
        }
      }
    }
  }

  // 5. Energy & Cooldowns
  const energyGain = ENERGY_PER_TURN + (relicSet.has('stellar-bank') ? 10 : 0);
  const nextEnergy = Math.min(MAX_ENERGY, battle.energy + energyGain);
  const nextCooldowns: Record<SkillId, number> = {
    'warp-surge': Math.max(0, battle.skillCooldowns['warp-surge'] - 1),
    'emp-freeze': Math.max(0, battle.skillCooldowns['emp-freeze'] - 1),
    mobilize: Math.max(0, battle.skillCooldowns.mobilize - 1),
  };

  // 6. Endgame check
  const nextTurn = battle.game.turn + 1;
  const stats = computeStats(planets, remainingFleets);

  let winner: MatchWinner = null;
  if (stats.p1Ships === 0 && stats.p2Ships === 0) {
    winner = 'draw';
  } else if (stats.p1Ships === 0) {
    winner = 2;
  } else if (stats.p2Ships === 0) {
    winner = 1;
  } else if (nextTurn >= battle.game.maxTurns) {
    if (stats.p1Ships > stats.p2Ships) winner = 1;
    else if (stats.p2Ships > stats.p1Ships) winner = 2;
    else winner = 'draw';
  }

  return {
    ...battle,
    game: {
      turn: nextTurn,
      maxTurns: battle.game.maxTurns,
      planets,
      fleets: remainingFleets,
      nextFleetId: nextFleetIdRef.value,
      winner,
    },
    wonders,
    energy: nextEnergy,
    skillCooldowns: nextCooldowns,
    events,
  };
}
