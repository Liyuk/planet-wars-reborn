export type ThemeId = 'deep-space' | 'cyber-neon' | 'solar-gold' | 'emerald-nebula';
export type FleetSkinId = 'chevron' | 'lance' | 'starwing';
export type PlanetSkinId = 'terrestrial' | 'cyber-grid' | 'crystal-core' | 'dyson-ring';

export interface ThemeDef {
  id: ThemeId;
  name: string;
  unlockHint: string;
  bg: number;
  p1: number;
  p2: number;
  neutral: number;
  accent: string;
  p1Hex: string;
  p2Hex: string;
}

export interface FleetSkinDef {
  id: FleetSkinId;
  name: string;
  unlockHint: string;
}

export interface PlanetSkinDef {
  id: PlanetSkinId;
  name: string;
  nameEn: string;
  unlockHint: string;
  unlockHintEn: string;
}

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  xpReward: number;
  icon: string;
}

export interface RankDef {
  level: number;
  title: string;
  minXp: number;
  color: string;
}

export interface ProgressionState {
  xp: number;
  pvePower: number;
  pvpPower: number;
  wins: number;
  losses: number;
  draws: number;
  spectateCount: number;
  arenaRuns: number;
  scriptsUploaded: number;
  beatenBots: string[];
  mapsPlayed: string[];
  unlockedAchievements: string[];
  unlockedThemes: ThemeId[];
  unlockedSkins: FleetSkinId[];
  unlockedPlanetSkins: PlanetSkinId[];
  equippedTheme: ThemeId;
  equippedSkin: FleetSkinId;
  equippedPlanetSkin: PlanetSkinId;
}

export interface PvEMatchInput {
  won: boolean;
  draw?: boolean;
  turns: number;
  botId: string;
  botLevel?: number;
  mapId?: string;
  maxSingleFleet?: number;
  finalPlanetShare?: number;
  wasBehind?: boolean;
}

export interface ProgressionUpdateResult {
  state: ProgressionState;
  xpGained: number;
  newlyUnlocked: AchievementDef[];
}

const STORAGE_KEY = 'planet_wars_progression_v1';

export const THEMES: Record<ThemeId, ThemeDef> = {
  'deep-space': {
    id: 'deep-space',
    name: '深空蔚蓝',
    unlockHint: '初始解锁',
    bg: 0x050816,
    p1: 0x38bdf8,
    p2: 0xf43f5e,
    neutral: 0x64748b,
    accent: '#38bdf8',
    p1Hex: '#38bdf8',
    p2Hex: '#f43f5e',
  },
  'cyber-neon': {
    id: 'cyber-neon',
    name: '赛博霓虹',
    unlockHint: '观战 AI 对决或达到 250 XP 解锁',
    bg: 0x090418,
    p1: 0x00f5d4,
    p2: 0xff2a85,
    neutral: 0x7c3aed,
    accent: '#00f5d4',
    p1Hex: '#00f5d4',
    p2Hex: '#ff2a85',
  },
  'solar-gold': {
    id: 'solar-gold',
    name: '恒星耀金',
    unlockHint: '击败 Lv.4 强敌或达到 800 XP 解锁',
    bg: 0x120b05,
    p1: 0xfbbf24,
    p2: 0xef4444,
    neutral: 0x78716c,
    accent: '#fbbf24',
    p1Hex: '#fbbf24',
    p2Hex: '#ef4444',
  },
  'emerald-nebula': {
    id: 'emerald-nebula',
    name: '翡翠星云',
    unlockHint: '体验 3 种以上地图或达到 500 XP 解锁',
    bg: 0x031410,
    p1: 0x34d399,
    p2: 0xf97316,
    neutral: 0x6b7280,
    accent: '#34d399',
    p1Hex: '#34d399',
    p2Hex: '#f97316',
  },
};

export const FLEET_SKINS: Record<FleetSkinId, FleetSkinDef> = {
  chevron: {
    id: 'chevron',
    name: '经典箭矢',
    unlockHint: '初始解锁',
  },
  lance: {
    id: 'lance',
    name: '光矛战机',
    unlockHint: '获得首场胜利或达到 150 XP 解锁',
  },
  starwing: {
    id: 'starwing',
    name: '星翼旗舰',
    unlockHint: '击败 Lv.5 强敌或达到 1200 XP 解锁',
  },
};

export const PLANET_SKINS: Record<PlanetSkinId, PlanetSkinDef> = {
  terrestrial: {
    id: 'terrestrial',
    name: '类地行星',
    nameEn: 'Terrestrial',
    unlockHint: '初始解锁',
    unlockHintEn: 'Default unlocked',
  },
  'cyber-grid': {
    id: 'cyber-grid',
    name: '赛博全息',
    nameEn: 'Cyber Grid',
    unlockHint: '获得 2 场胜利或达成 3 项成就解锁',
    unlockHintEn: '2 wins or 3 achievements',
  },
  'crystal-core': {
    id: 'crystal-core',
    name: '晶核星体',
    nameEn: 'Crystal Core',
    unlockHint: '击败 Lv.4+ 强敌或达成 5 项成就解锁',
    unlockHintEn: 'Win vs Lv.4+ or 5 achievements',
  },
  'dyson-ring': {
    id: 'dyson-ring',
    name: '戴森光环',
    nameEn: 'Dyson Ring',
    unlockHint: '击败 Lv.7+ 强敌或达成 8 项成就解锁',
    unlockHintEn: 'Win vs Lv.7+ or 8 achievements',
  },
};

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first-win',
    name: '初露锋芒',
    description: '在 PvE 对战中取得首场胜利',
    xpReward: 100,
    icon: '🏆',
  },
  {
    id: 'blitz-40',
    name: '闪电战',
    description: '在 40 回合内闪电击败对手',
    xpReward: 150,
    icon: '⚡',
  },
  {
    id: 'fleet-100',
    name: '百舰齐发',
    description: '单支舰队规模达到 100 艘以上',
    xpReward: 120,
    icon: '🚀',
  },
  {
    id: 'galaxy-80',
    name: '星海霸主',
    description: '获胜时占领全图 80% 以上星球',
    xpReward: 150,
    icon: '🌌',
  },
  {
    id: 'beat-lv4',
    name: '战术大师',
    description: '击败 Lv.4 及以上 AI 对手',
    xpReward: 200,
    icon: '🎖️',
  },
  {
    id: 'beat-lv5',
    name: '深空统帅',
    description: '击败 Lv.5 及以上 AI 对手',
    xpReward: 300,
    icon: '👑',
  },
  {
    id: 'beat-lv6',
    name: '终极征服者',
    description: '击败 Lv.6 最高难度 AI 对手',
    xpReward: 500,
    icon: '💎',
  },
  {
    id: 'cyber-watcher',
    name: '赛博观察者',
    description: '观战至少 1 场 AI vs AI 对局',
    xpReward: 80,
    icon: '👁️',
  },
  {
    id: 'arena-runner',
    name: '天梯试炼',
    description: '运行至少 1 次竞技场评测',
    xpReward: 100,
    icon: '⚔️',
  },
  {
    id: 'explorer',
    name: '星图探索家',
    description: '在至少 3 种不同地图上完成对战',
    xpReward: 120,
    icon: '🗺️',
  },
  {
    id: 'comeback',
    name: '绝地翻盘',
    description: '在一度处于劣势的情况下逆转取胜',
    xpReward: 220,
    icon: '🔥',
  },
  {
    id: 'script-author',
    name: 'AI 造物主',
    description: '创建并上传 1 个自定义策略或脚本',
    xpReward: 150,
    icon: '🧠',
  },
];

export const RANKS: RankDef[] = [
  { level: 1, title: '星际见习生', minXp: 0, color: '#94a3b8' },
  { level: 2, title: '轨道领航员', minXp: 200, color: '#38bdf8' },
  { level: 3, title: '舰队指挥官', minXp: 500, color: '#34d399' },
  { level: 4, title: '星区总督', minXp: 1000, color: '#a78bfa' },
  { level: 5, title: '银河元帅', minXp: 1800, color: '#fbbf24' },
  { level: 6, title: '传说执政官', minXp: 3000, color: '#f43f5e' },
];

function createDefaultState(): ProgressionState {
  return {
    xp: 0,
    pvePower: 0,
    pvpPower: 1200,
    wins: 0,
    losses: 0,
    draws: 0,
    spectateCount: 0,
    arenaRuns: 0,
    scriptsUploaded: 0,
    beatenBots: [],
    mapsPlayed: [],
    unlockedAchievements: [],
    unlockedThemes: ['deep-space'],
    unlockedSkins: ['chevron'],
    unlockedPlanetSkins: ['terrestrial'],
    equippedTheme: 'deep-space',
    equippedSkin: 'chevron',
    equippedPlanetSkin: 'terrestrial',
  };
}

function hasStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function loadProgression(): ProgressionState {
  const fallback = createDefaultState();
  if (!hasStorage()) return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ProgressionState>;
    const state: ProgressionState = {
      xp: typeof parsed.xp === 'number' && Number.isFinite(parsed.xp) ? Math.max(0, parsed.xp) : 0,
      pvePower:
        typeof parsed.pvePower === 'number' && Number.isFinite(parsed.pvePower)
          ? Math.max(0, parsed.pvePower)
          : 0,
      pvpPower:
        typeof parsed.pvpPower === 'number' && Number.isFinite(parsed.pvpPower)
          ? Math.max(0, parsed.pvpPower)
          : 1200,
      wins: typeof parsed.wins === 'number' ? Math.max(0, parsed.wins) : 0,
      losses: typeof parsed.losses === 'number' ? Math.max(0, parsed.losses) : 0,
      draws: typeof parsed.draws === 'number' ? Math.max(0, parsed.draws) : 0,
      spectateCount: typeof parsed.spectateCount === 'number' ? Math.max(0, parsed.spectateCount) : 0,
      arenaRuns: typeof parsed.arenaRuns === 'number' ? Math.max(0, parsed.arenaRuns) : 0,
      scriptsUploaded:
        typeof parsed.scriptsUploaded === 'number' ? Math.max(0, parsed.scriptsUploaded) : 0,
      beatenBots: Array.isArray(parsed.beatenBots) ? parsed.beatenBots.filter((x) => typeof x === 'string') : [],
      mapsPlayed: Array.isArray(parsed.mapsPlayed) ? parsed.mapsPlayed.filter((x) => typeof x === 'string') : [],
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
        ? parsed.unlockedAchievements.filter((x) => typeof x === 'string')
        : [],
      unlockedThemes: Array.isArray(parsed.unlockedThemes)
        ? (parsed.unlockedThemes.filter((t) => t in THEMES) as ThemeId[])
        : ['deep-space'],
      unlockedSkins: Array.isArray(parsed.unlockedSkins)
        ? (parsed.unlockedSkins.filter((s) => s in FLEET_SKINS) as FleetSkinId[])
        : ['chevron'],
      unlockedPlanetSkins: Array.isArray(parsed.unlockedPlanetSkins)
        ? (parsed.unlockedPlanetSkins.filter((s) => s in PLANET_SKINS) as PlanetSkinId[])
        : ['terrestrial'],
      equippedTheme: parsed.equippedTheme && parsed.equippedTheme in THEMES ? parsed.equippedTheme : 'deep-space',
      equippedSkin: parsed.equippedSkin && parsed.equippedSkin in FLEET_SKINS ? parsed.equippedSkin : 'chevron',
      equippedPlanetSkin:
        parsed.equippedPlanetSkin && parsed.equippedPlanetSkin in PLANET_SKINS
          ? parsed.equippedPlanetSkin
          : 'terrestrial',
    };
    if (!state.unlockedThemes.includes('deep-space')) state.unlockedThemes.unshift('deep-space');
    if (!state.unlockedSkins.includes('chevron')) state.unlockedSkins.unshift('chevron');
    if (!state.unlockedPlanetSkins.includes('terrestrial')) state.unlockedPlanetSkins.unshift('terrestrial');
    if (!state.unlockedThemes.includes(state.equippedTheme)) state.equippedTheme = 'deep-space';
    if (!state.unlockedSkins.includes(state.equippedSkin)) state.equippedSkin = 'chevron';
    if (!state.unlockedPlanetSkins.includes(state.equippedPlanetSkin)) state.equippedPlanetSkin = 'terrestrial';
    return state;
  } catch {
    return fallback;
  }
}

export function saveProgression(state: ProgressionState): void {
  if (!hasStorage()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

export function getRankForXp(xp: number): RankDef {
  let current = RANKS[0];
  for (const rank of RANKS) {
    if (xp >= rank.minXp) {
      current = rank;
    }
  }
  return current;
}

function syncCosmeticUnlocks(state: ProgressionState, wonBotLevel = 0): void {
  const hasAch = (id: string) => state.unlockedAchievements.includes(id);
  const achCount = state.unlockedAchievements.length;

  if (
    !state.unlockedThemes.includes('cyber-neon') &&
    (hasAch('cyber-watcher') || state.xp >= 250)
  ) {
    state.unlockedThemes.push('cyber-neon');
  }
  if (
    !state.unlockedThemes.includes('emerald-nebula') &&
    (hasAch('explorer') || state.xp >= 500)
  ) {
    state.unlockedThemes.push('emerald-nebula');
  }
  if (
    !state.unlockedThemes.includes('solar-gold') &&
    (hasAch('beat-lv4') || state.xp >= 800)
  ) {
    state.unlockedThemes.push('solar-gold');
  }

  if (
    !state.unlockedSkins.includes('lance') &&
    (hasAch('first-win') || state.xp >= 150)
  ) {
    state.unlockedSkins.push('lance');
  }
  if (
    !state.unlockedSkins.includes('starwing') &&
    (hasAch('beat-lv5') || state.xp >= 1200)
  ) {
    state.unlockedSkins.push('starwing');
  }

  if (
    !state.unlockedPlanetSkins.includes('cyber-grid') &&
    (state.wins >= 2 || achCount >= 3)
  ) {
    state.unlockedPlanetSkins.push('cyber-grid');
  }
  if (
    !state.unlockedPlanetSkins.includes('crystal-core') &&
    (hasAch('beat-lv4') || wonBotLevel >= 4 || achCount >= 5)
  ) {
    state.unlockedPlanetSkins.push('crystal-core');
  }
  if (
    !state.unlockedPlanetSkins.includes('dyson-ring') &&
    (wonBotLevel >= 7 || achCount >= 8)
  ) {
    state.unlockedPlanetSkins.push('dyson-ring');
  }
}

function grantAchievement(state: ProgressionState, id: string, newlyUnlocked: AchievementDef[]): number {
  if (state.unlockedAchievements.includes(id)) return 0;
  const def = ACHIEVEMENTS.find((a) => a.id === id);
  if (!def) return 0;
  state.unlockedAchievements.push(id);
  newlyUnlocked.push(def);
  return def.xpReward;
}

export function computePvECombatPower(
  botLevel: number,
  turns: number,
  planetRatio = 0.5
): number {
  return Math.round(botLevel * 220 + Math.max(0, 200 - turns) * 4 + planetRatio * 120);
}

export function recordPvEMatch(input: PvEMatchInput): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  let xpGained = 0;

  if (input.won) {
    state.wins += 1;
    xpGained += 80 + (input.botLevel ?? 1) * 25;
    const earnedPower = computePvECombatPower(
      input.botLevel ?? 1,
      input.turns,
      input.finalPlanetShare ?? 0.5
    );
    state.pvePower = Math.max(state.pvePower, earnedPower);
    if (input.botId && !state.beatenBots.includes(input.botId)) {
      state.beatenBots.push(input.botId);
    }
  } else if (input.draw) {
    state.draws += 1;
    xpGained += 40;
  } else {
    state.losses += 1;
    xpGained += 25;
  }

  if (input.mapId && !state.mapsPlayed.includes(input.mapId)) {
    state.mapsPlayed.push(input.mapId);
  }

  if (input.won) {
    xpGained += grantAchievement(state, 'first-win', newlyUnlocked);
    if (input.turns <= 40) {
      xpGained += grantAchievement(state, 'blitz-40', newlyUnlocked);
    }
    if ((input.finalPlanetShare ?? 0) >= 0.8) {
      xpGained += grantAchievement(state, 'galaxy-80', newlyUnlocked);
    }
    if ((input.botLevel ?? 0) >= 4) {
      xpGained += grantAchievement(state, 'beat-lv4', newlyUnlocked);
    }
    if ((input.botLevel ?? 0) >= 5) {
      xpGained += grantAchievement(state, 'beat-lv5', newlyUnlocked);
    }
    if ((input.botLevel ?? 0) >= 6) {
      xpGained += grantAchievement(state, 'beat-lv6', newlyUnlocked);
    }
    if (input.wasBehind) {
      xpGained += grantAchievement(state, 'comeback', newlyUnlocked);
    }
  }

  if ((input.maxSingleFleet ?? 0) >= 100) {
    xpGained += grantAchievement(state, 'fleet-100', newlyUnlocked);
  }
  if (state.mapsPlayed.length >= 3) {
    xpGained += grantAchievement(state, 'explorer', newlyUnlocked);
  }

  state.xp += xpGained;
  syncCosmeticUnlocks(state, input.won ? (input.botLevel ?? 0) : 0);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordSpectateMatch(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.spectateCount += 1;
  let xpGained = 25;

  xpGained += grantAchievement(state, 'cyber-watcher', newlyUnlocked);
  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordArenaRun(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.arenaRuns += 1;
  let xpGained = 35;

  xpGained += grantAchievement(state, 'arena-runner', newlyUnlocked);
  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordScriptUpload(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.scriptsUploaded += 1;
  let xpGained = 50;

  xpGained += grantAchievement(state, 'script-author', newlyUnlocked);
  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function equipTheme(themeId: ThemeId): ProgressionState {
  const state = loadProgression();
  if (state.unlockedThemes.includes(themeId)) {
    state.equippedTheme = themeId;
    saveProgression(state);
  }
  return state;
}

export function equipFleetSkin(skinId: FleetSkinId): ProgressionState {
  const state = loadProgression();
  if (state.unlockedSkins.includes(skinId)) {
    state.equippedSkin = skinId;
    saveProgression(state);
  }
  return state;
}

export function equipPlanetSkin(skinId: PlanetSkinId): ProgressionState {
  const state = loadProgression();
  if (state.unlockedPlanetSkins.includes(skinId)) {
    state.equippedPlanetSkin = skinId;
    saveProgression(state);
  }
  return state;
}
