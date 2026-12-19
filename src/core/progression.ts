import { SPIRE_TALENTS, type SpireTalentId } from './roguelike';

export type ThemeId = 'deep-space' | 'cyber-neon' | 'solar-gold' | 'emerald-nebula';
export type FleetSkinId =
  | 'chevron'
  | 'lance'
  | 'starwing'
  | 'crescent'
  | 'valkyrie'
  | 'trident'
  | 'phoenix';
export type PlanetSkinId =
  | 'terrestrial'
  | 'cyber-grid'
  | 'crystal-core'
  | 'dyson-ring'
  | 'volcanic-forge'
  | 'saturn-halo'
  | 'quantum-orb'
  | 'citadel-hex';
export type PlayerColorId = 'cyan' | 'emerald' | 'gold' | 'violet';
export type BackdropId =
  | 'auto'
  | 'deep-cosmos'
  | 'carina-nebula'
  | 'crab-remnant'
  | 'andromeda-core'
  | 'event-horizon';

export interface PlayerColorDef {
  id: PlayerColorId;
  name: string;
  nameEn: string;
  hex: string;
  num: number;
}

export interface SpaceBackdropDef {
  id: BackdropId;
  name: string;
  nameEn: string;
  gradient: string;
}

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
  nameEn?: string;
  unlockHint: string;
  unlockHintEn?: string;
}

export interface PlanetSkinDef {
  id: PlanetSkinId;
  name: string;
  nameEn: string;
  unlockHint: string;
  unlockHintEn: string;
}

export type AchievementCategory = 'battle' | 'mastery' | 'roguelike' | 'coop' | 'community';

export interface AchievementDef {
  id: string;
  category: AchievementCategory;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  xpReward: number;
  icon: string;
}

export interface RankDef {
  level: number;
  title: string;
  titleEn: string;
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
  winStreak: number;
  spectateCount: number;
  arenaRuns: number;
  scriptsUploaded: number;
  highestSpireFloor: number;
  starlight?: number;
  spireTalents?: Record<string, number>;
  spirePureMode?: boolean;
  skillsUsed: number;
  dailyClears: number;
  coopWins: number;
  coopReinforcements: number;
  replaysSaved: number;
  beatenBots: string[];
  mapsPlayed: string[];
  unlockedAchievements: string[];
  unlockedThemes: ThemeId[];
  unlockedSkins: FleetSkinId[];
  unlockedPlanetSkins: PlanetSkinId[];
  equippedTheme: ThemeId;
  equippedSkin: FleetSkinId;
  equippedPlanetSkin: PlanetSkinId;
  playerColorId: PlayerColorId;
  backdropId: BackdropId;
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

export const PLAYER_COLORS: Record<PlayerColorId, PlayerColorDef> = {
  cyan: {
    id: 'cyan',
    name: '经典冰蓝',
    nameEn: 'Ice Cyan',
    hex: '#38bdf8',
    num: 0x38bdf8,
  },
  emerald: {
    id: 'emerald',
    name: '翡翠青',
    nameEn: 'Emerald',
    hex: '#34d399',
    num: 0x34d399,
  },
  gold: {
    id: 'gold',
    name: '耀星金',
    nameEn: 'Solar Gold',
    hex: '#facc15',
    num: 0xfacc15,
  },
  violet: {
    id: 'violet',
    name: '电光紫',
    nameEn: 'Electric Violet',
    hex: '#a78bfa',
    num: 0xa78bfa,
  },
};

export const SPACE_BACKDROPS: Record<BackdropId, SpaceBackdropDef> = {
  auto: {
    id: 'auto',
    name: '自动轮换',
    nameEn: 'Auto Cycle',
    gradient: 'linear-gradient(135deg, #0b132b 0%, #1c2541 48%, #3a506b 100%)',
  },
  'deep-cosmos': {
    id: 'deep-cosmos',
    name: '深空星海',
    nameEn: 'Deep Cosmos',
    gradient: 'radial-gradient(circle at 30% 35%, #1e3a8a 0%, #090d1f 58%, #030712 100%)',
  },
  'carina-nebula': {
    id: 'carina-nebula',
    name: '船底座星云',
    nameEn: 'Carina Nebula',
    gradient: 'radial-gradient(circle at 70% 30%, #f97316 0%, #7c2d12 40%, #0c1428 88%)',
  },
  'crab-remnant': {
    id: 'crab-remnant',
    name: '蟹状星云遗迹',
    nameEn: 'Crab Remnant',
    gradient: 'radial-gradient(circle at 50% 45%, #22d3ee 0%, #1e3a8a 46%, #090514 92%)',
  },
  'andromeda-core': {
    id: 'andromeda-core',
    name: '仙女座银心',
    nameEn: 'Andromeda Core',
    gradient: 'radial-gradient(circle at 55% 45%, #fde68a 0%, #a855f7 44%, #0b0718 92%)',
  },
  'event-horizon': {
    id: 'event-horizon',
    name: '视界黑洞',
    nameEn: 'Event Horizon',
    gradient: 'radial-gradient(circle at 50% 50%, #020617 18%, #ea580c 34%, #431407 55%, #020617 90%)',
  },
};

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
    unlockHint: '击败 T4 强敌或达到 800 XP 解锁',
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
    nameEn: 'Classic Chevron',
    unlockHint: '初始解锁',
    unlockHintEn: 'Default unlocked',
  },
  lance: {
    id: 'lance',
    name: '光矛战机',
    nameEn: 'Light Lance',
    unlockHint: '获得首场胜利或达到 150 XP 解锁',
    unlockHintEn: 'First win or 150 XP',
  },
  starwing: {
    id: 'starwing',
    name: '星翼旗舰',
    nameEn: 'Starwing Flagship',
    unlockHint: '击败 T5 强敌或达到 1200 XP 解锁',
    unlockHintEn: 'Win vs T5+ or 1200 XP',
  },
  crescent: {
    id: 'crescent',
    name: '新月镰刃',
    nameEn: 'Crescent Scythe',
    unlockHint: '达到 300 XP 或获得 3 场胜利解锁',
    unlockHintEn: '300 XP or 3 wins',
  },
  valkyrie: {
    id: 'valkyrie',
    name: '女武神双翼',
    nameEn: 'Valkyrie Twin-Wing',
    unlockHint: '达到 700 XP 或星海爬塔第 8 层解锁',
    unlockHintEn: '700 XP or Spire Floor 8',
  },
  trident: {
    id: 'trident',
    name: '三叉戟母舰',
    nameEn: 'Trident Cruiser',
    unlockHint: '达到 1200 XP、1 场 2v2 胜利或 8 场胜利解锁',
    unlockHintEn: '1200 XP, 1 Co-op win or 8 wins',
  },
  phoenix: {
    id: 'phoenix',
    name: '烈焰凤凰',
    nameEn: 'Solar Phoenix',
    unlockHint: '达到 2000 XP 或星海爬塔第 15 层解锁',
    unlockHintEn: '2000 XP or Spire Floor 15',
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
    unlockHint: '击败 T4+ 强敌或达成 5 项成就解锁',
    unlockHintEn: 'Win vs T4+ or 5 achievements',
  },
  'dyson-ring': {
    id: 'dyson-ring',
    name: '戴森光环',
    nameEn: 'Dyson Ring',
    unlockHint: '击败 T7+ 强敌或达成 8 项成就解锁',
    unlockHintEn: 'Win vs T7+ or 8 achievements',
  },
  'volcanic-forge': {
    id: 'volcanic-forge',
    name: '熔岩铸炉',
    nameEn: 'Magma Forge',
    unlockHint: '达到 200 XP 或获得 2 场胜利解锁',
    unlockHintEn: '200 XP or 2 wins',
  },
  'saturn-halo': {
    id: 'saturn-halo',
    name: '双环气巨',
    nameEn: 'Twin-Ring Giant',
    unlockHint: '达到 500 XP 或星海爬塔第 5 层解锁',
    unlockHintEn: '500 XP or Spire Floor 5',
  },
  'quantum-orb': {
    id: 'quantum-orb',
    name: '量子星核',
    nameEn: 'Quantum Core',
    unlockHint: '达到 1000 XP 或星海爬塔第 10 层解锁',
    unlockHintEn: '1000 XP or Spire Floor 10',
  },
  'citadel-hex': {
    id: 'citadel-hex',
    name: '铁壁六棱',
    nameEn: 'Hex Citadel',
    unlockHint: '达到 1600 XP 或达成 10 项成就解锁',
    unlockHintEn: '1600 XP or 10 achievements',
  },
};

export const ACHIEVEMENTS: AchievementDef[] = [
  // Battle (8)
  {
    id: 'first-win',
    category: 'battle',
    name: '初露锋芒',
    nameEn: 'First Blood',
    description: '在 PvE 对战中取得首场胜利',
    descriptionEn: 'Win your first PvE match',
    xpReward: 100,
    icon: '🏆',
  },
  {
    id: 'win-streak-3',
    category: 'battle',
    name: '三连捷报',
    nameEn: 'Hat Trick',
    description: '在 PvE 对战中取得 3 连胜',
    descriptionEn: 'Win 3 PvE matches in a row',
    xpReward: 150,
    icon: '🔥',
  },
  {
    id: 'win-streak-5',
    category: 'battle',
    name: '连战连捷',
    nameEn: 'Unstoppable',
    description: '在 PvE 对战中取得 5 连胜',
    descriptionEn: 'Win 5 PvE matches in a row',
    xpReward: 250,
    icon: '💫',
  },
  {
    id: 'blitz-40',
    category: 'battle',
    name: '闪电战',
    nameEn: 'Blitzkrieg',
    description: '在 40 回合内闪电击败对手',
    descriptionEn: 'Win a match within 40 turns',
    xpReward: 150,
    icon: '⚡',
  },
  {
    id: 'blitz-25',
    category: 'battle',
    name: '光速突袭',
    nameEn: 'Lightspeed Strike',
    description: '在 25 回合内极速击败对手',
    descriptionEn: 'Win a match within 25 turns',
    xpReward: 240,
    icon: '☄️',
  },
  {
    id: 'fleet-100',
    category: 'battle',
    name: '百舰齐发',
    nameEn: 'Armada',
    description: '单支舰队规模达到 100 艘以上',
    descriptionEn: 'Launch a single fleet of 100+ ships',
    xpReward: 120,
    icon: '🚀',
  },
  {
    id: 'galaxy-80',
    category: 'battle',
    name: '星海霸主',
    nameEn: 'Galactic Hegemony',
    description: '获胜时占领全图 80% 以上星球',
    descriptionEn: 'Win while controlling 80%+ of all planets',
    xpReward: 150,
    icon: '🌌',
  },
  {
    id: 'comeback',
    category: 'battle',
    name: '绝地翻盘',
    nameEn: 'Against All Odds',
    description: '在一度处于劣势的情况下逆转取胜',
    descriptionEn: 'Win a match after falling behind in ships',
    xpReward: 220,
    icon: '🛡️',
  },

  // Mastery (7)
  {
    id: 'beat-lv4',
    category: 'mastery',
    name: '战术大师',
    nameEn: 'Tactician',
    description: '击败 T4 及以上 AI 对手',
    descriptionEn: 'Defeat a T4+ AI opponent',
    xpReward: 200,
    icon: '🎖️',
  },
  {
    id: 'beat-lv5',
    category: 'mastery',
    name: '深空统帅',
    nameEn: 'Deep Space Marshal',
    description: '击败 T5 及以上 AI 对手',
    descriptionEn: 'Defeat a T5+ AI opponent',
    xpReward: 300,
    icon: '👑',
  },
  {
    id: 'beat-lv6',
    category: 'mastery',
    name: '星区征服者',
    nameEn: 'Sector Conqueror',
    description: '击败 T6 及以上 AI 对手',
    descriptionEn: 'Defeat a T6+ AI opponent',
    xpReward: 400,
    icon: '💎',
  },
  {
    id: 'beat-lv7',
    category: 'mastery',
    name: '奇点破局者',
    nameEn: 'Singularity Breaker',
    description: '击败 T7 及以上 AI 对手',
    descriptionEn: 'Defeat a T7+ AI opponent',
    xpReward: 500,
    icon: '🌀',
  },
  {
    id: 'beat-lv8',
    category: 'mastery',
    name: '神谕克星',
    nameEn: 'Oracle Slayer',
    description: '击败 T8 及以上 AI 对手',
    descriptionEn: 'Defeat a T8+ AI opponent',
    xpReward: 650,
    icon: '🔱',
  },
  {
    id: 'beat-lv9',
    category: 'mastery',
    name: '终极执政官',
    nameEn: 'Apex Archon',
    description: '击败 T9 最高难度 AI 对手',
    descriptionEn: 'Defeat a T9 Apex AI opponent',
    xpReward: 800,
    icon: '🌠',
  },
  {
    id: 'power-2000',
    category: 'mastery',
    name: '战力破两千',
    nameEn: '2000+ Power',
    description: 'PvE 最高战力值达到 2000 以上',
    descriptionEn: 'Reach 2000+ PvE Combat Power',
    xpReward: 350,
    icon: '💠',
  },

  // Roguelike (6)
  {
    id: 'spire-act1',
    category: 'roguelike',
    name: '初入星塔',
    nameEn: 'Spire Act I',
    description: '在星海爬塔中通关第 5 层',
    descriptionEn: 'Clear Floor 5 in Cosmic Spire',
    xpReward: 150,
    icon: '🏔️',
  },
  {
    id: 'spire-act2',
    category: 'roguelike',
    name: '星渊行者',
    nameEn: 'Spire Act II',
    description: '在星海爬塔中通关第 10 层',
    descriptionEn: 'Clear Floor 10 in Cosmic Spire',
    xpReward: 250,
    icon: '🧭',
  },
  {
    id: 'spire-act3',
    category: 'roguelike',
    name: '星海登阶',
    nameEn: 'Spire Act III',
    description: '在星海爬塔中通关第 15 层',
    descriptionEn: 'Clear Floor 15 in Cosmic Spire',
    xpReward: 400,
    icon: '🗡️',
  },
  {
    id: 'spire-clear',
    category: 'roguelike',
    name: '星海登顶',
    nameEn: 'Spire Conqueror',
    description: '通关星海爬塔全部 25 层',
    descriptionEn: 'Clear all 25 floors of Cosmic Spire',
    xpReward: 700,
    icon: '🏯',
  },
  {
    id: 'skill-master',
    category: 'roguelike',
    name: '战术大师·技能',
    nameEn: 'Skill Virtuoso',
    description: '在肉鸽模式中累计释放 5 次指挥官技能',
    descriptionEn: 'Use Commander Skills 5 times in Roguelike',
    xpReward: 140,
    icon: '✨',
  },
  {
    id: 'daily-clear',
    category: 'roguelike',
    name: '每日试炼官',
    nameEn: 'Daily Challenger',
    description: '完成 1 次每日挑战胜利',
    descriptionEn: 'Win a Daily Challenge match',
    xpReward: 200,
    icon: '📅',
  },

  // Co-op (3)
  {
    id: 'coop-first-win',
    category: 'coop',
    name: '同盟首胜',
    nameEn: 'Allied Victory',
    description: '在 2v2 合作模式中取得首场胜利',
    descriptionEn: 'Win your first 2v2 Co-op match',
    xpReward: 150,
    icon: '🤝',
  },
  {
    id: 'coop-ally-reinforce',
    category: 'coop',
    name: '驰援友军',
    nameEn: 'Wingman',
    description: '在 2v2 模式中向友军星球派遣增援舰队',
    descriptionEn: 'Send reinforcement fleets to an ally planet in 2v2',
    xpReward: 100,
    icon: '🛸',
  },
  {
    id: 'coop-veteran',
    category: 'coop',
    name: '黄金搭档',
    nameEn: 'Co-op Veteran',
    description: '在 2v2 合作模式中累计取得 3 场胜利',
    descriptionEn: 'Win 3 matches in 2v2 Co-op mode',
    xpReward: 280,
    icon: '🌟',
  },

  // Community (6)
  {
    id: 'explorer',
    category: 'community',
    name: '星图探索家',
    nameEn: 'Star Explorer',
    description: '在至少 5 种不同地图上完成对战',
    descriptionEn: 'Play matches on at least 5 different maps',
    xpReward: 140,
    icon: '🗺️',
  },
  {
    id: 'cartographer',
    category: 'community',
    name: '全图制图师',
    nameEn: 'Grand Cartographer',
    description: '在至少 12 种不同地图上完成对战',
    descriptionEn: 'Play matches on at least 12 different maps',
    xpReward: 320,
    icon: '🌐',
  },
  {
    id: 'cyber-watcher',
    category: 'community',
    name: '赛博观察者',
    nameEn: 'Cyber Watcher',
    description: '观战至少 1 场 AI vs AI 对局',
    descriptionEn: 'Spectate at least 1 AI vs AI match',
    xpReward: 80,
    icon: '👁️',
  },
  {
    id: 'arena-runner',
    category: 'community',
    name: '天梯试炼',
    nameEn: 'Arena Runner',
    description: '运行至少 1 次竞技场评测',
    descriptionEn: 'Run at least 1 Local Arena tournament',
    xpReward: 100,
    icon: '⚔️',
  },
  {
    id: 'script-author',
    category: 'community',
    name: 'AI 造物主',
    nameEn: 'Script Author',
    description: '创建并上传 1 个自定义策略或脚本',
    descriptionEn: 'Create and publish a custom strategy or JS bot',
    xpReward: 150,
    icon: '🧠',
  },
  {
    id: 'replay-collector',
    category: 'community',
    name: '战史典藏家',
    nameEn: 'Replay Collector',
    description: '保存至少 1 份紧凑战局录像',
    descriptionEn: 'Save at least 1 compact battle replay',
    xpReward: 100,
    icon: '📼',
  },
];

export const RANKS: RankDef[] = [
  { level: 1, title: '星际见习生', titleEn: 'Star Cadet', minXp: 0, color: '#94a3b8' },
  { level: 2, title: '轨道领航员', titleEn: 'Orbital Navigator', minXp: 200, color: '#38bdf8' },
  { level: 3, title: '舰队指挥官', titleEn: 'Fleet Commander', minXp: 500, color: '#34d399' },
  { level: 4, title: '星区总督', titleEn: 'Sector Governor', minXp: 1000, color: '#a78bfa' },
  { level: 5, title: '银河元帅', titleEn: 'Galactic Marshal', minXp: 1800, color: '#fbbf24' },
  { level: 6, title: '传说执政官', titleEn: 'Legendary Archon', minXp: 3000, color: '#f43f5e' },
];

export function getRankTitle(rank: RankDef, lang: 'zh' | 'en'): string {
  return lang === 'en' ? rank.titleEn : rank.title;
}

export function createDefaultProgression(): ProgressionState {
  return {
    xp: 0,
    pvePower: 0,
    pvpPower: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    winStreak: 0,
    spectateCount: 0,
    arenaRuns: 0,
    scriptsUploaded: 0,
    highestSpireFloor: 0,
    starlight: 0,
    spireTalents: {},
    spirePureMode: false,
    skillsUsed: 0,
    dailyClears: 0,
    coopWins: 0,
    coopReinforcements: 0,
    replaysSaved: 0,
    beatenBots: [],
    mapsPlayed: [],
    unlockedAchievements: [],
    unlockedThemes: ['deep-space'],
    unlockedSkins: ['chevron'],
    unlockedPlanetSkins: ['terrestrial'],
    equippedTheme: 'deep-space',
    equippedSkin: 'chevron',
    equippedPlanetSkin: 'terrestrial',
    playerColorId: 'cyan',
    backdropId: 'auto',
  };
}

function createDefaultState(): ProgressionState {
  return createDefaultProgression();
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
      winStreak: typeof parsed.winStreak === 'number' && Number.isFinite(parsed.winStreak) ? Math.max(0, parsed.winStreak) : 0,
      spectateCount: typeof parsed.spectateCount === 'number' ? Math.max(0, parsed.spectateCount) : 0,
      arenaRuns: typeof parsed.arenaRuns === 'number' ? Math.max(0, parsed.arenaRuns) : 0,
      scriptsUploaded:
        typeof parsed.scriptsUploaded === 'number' ? Math.max(0, parsed.scriptsUploaded) : 0,
      highestSpireFloor:
        typeof parsed.highestSpireFloor === 'number' && Number.isFinite(parsed.highestSpireFloor)
          ? Math.max(0, parsed.highestSpireFloor)
          : 0,
      starlight:
        typeof parsed.starlight === 'number' && Number.isFinite(parsed.starlight)
          ? Math.max(0, Math.floor(parsed.starlight))
          : (typeof parsed.highestSpireFloor === 'number' && parsed.highestSpireFloor > 0
              ? Math.floor(parsed.highestSpireFloor * 15)
              : 0),
      spireTalents:
        parsed.spireTalents && typeof parsed.spireTalents === 'object' && !Array.isArray(parsed.spireTalents)
          ? Object.fromEntries(
              Object.entries(parsed.spireTalents).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)
            )
          : {},
      spirePureMode: parsed.spirePureMode === true,
      skillsUsed:
        typeof parsed.skillsUsed === 'number' && Number.isFinite(parsed.skillsUsed)
          ? Math.max(0, parsed.skillsUsed)
          : 0,
      dailyClears:
        typeof parsed.dailyClears === 'number' && Number.isFinite(parsed.dailyClears)
          ? Math.max(0, parsed.dailyClears)
          : 0,
      coopWins:
        typeof parsed.coopWins === 'number' && Number.isFinite(parsed.coopWins)
          ? Math.max(0, parsed.coopWins)
          : 0,
      coopReinforcements:
        typeof parsed.coopReinforcements === 'number' && Number.isFinite(parsed.coopReinforcements)
          ? Math.max(0, parsed.coopReinforcements)
          : 0,
      replaysSaved:
        typeof parsed.replaysSaved === 'number' && Number.isFinite(parsed.replaysSaved)
          ? Math.max(0, parsed.replaysSaved)
          : 0,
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
      playerColorId:
        parsed.playerColorId && parsed.playerColorId in PLAYER_COLORS
          ? parsed.playerColorId
          : 'cyan',
      backdropId:
        parsed.backdropId && parsed.backdropId in SPACE_BACKDROPS
          ? parsed.backdropId
          : 'auto',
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
    !state.unlockedSkins.includes('crescent') &&
    (state.xp >= 300 || state.wins >= 3)
  ) {
    state.unlockedSkins.push('crescent');
  }
  if (
    !state.unlockedSkins.includes('valkyrie') &&
    (state.xp >= 700 || state.highestSpireFloor >= 8)
  ) {
    state.unlockedSkins.push('valkyrie');
  }
  if (
    !state.unlockedSkins.includes('starwing') &&
    (hasAch('beat-lv5') || state.xp >= 1200)
  ) {
    state.unlockedSkins.push('starwing');
  }
  if (
    !state.unlockedSkins.includes('trident') &&
    (state.xp >= 1200 || state.coopWins >= 1 || state.wins >= 8)
  ) {
    state.unlockedSkins.push('trident');
  }
  if (
    !state.unlockedSkins.includes('phoenix') &&
    (state.xp >= 2000 || state.highestSpireFloor >= 15)
  ) {
    state.unlockedSkins.push('phoenix');
  }

  if (
    !state.unlockedPlanetSkins.includes('cyber-grid') &&
    (state.wins >= 2 || achCount >= 3)
  ) {
    state.unlockedPlanetSkins.push('cyber-grid');
  }
  if (
    !state.unlockedPlanetSkins.includes('volcanic-forge') &&
    (state.xp >= 200 || state.wins >= 2)
  ) {
    state.unlockedPlanetSkins.push('volcanic-forge');
  }
  if (
    !state.unlockedPlanetSkins.includes('crystal-core') &&
    (hasAch('beat-lv4') || wonBotLevel >= 4 || achCount >= 5)
  ) {
    state.unlockedPlanetSkins.push('crystal-core');
  }
  if (
    !state.unlockedPlanetSkins.includes('saturn-halo') &&
    (state.xp >= 500 || state.highestSpireFloor >= 5)
  ) {
    state.unlockedPlanetSkins.push('saturn-halo');
  }
  if (
    !state.unlockedPlanetSkins.includes('dyson-ring') &&
    (wonBotLevel >= 7 || achCount >= 8)
  ) {
    state.unlockedPlanetSkins.push('dyson-ring');
  }
  if (
    !state.unlockedPlanetSkins.includes('quantum-orb') &&
    (state.xp >= 1000 || state.highestSpireFloor >= 10)
  ) {
    state.unlockedPlanetSkins.push('quantum-orb');
  }
  if (
    !state.unlockedPlanetSkins.includes('citadel-hex') &&
    (state.xp >= 1600 || achCount >= 10)
  ) {
    state.unlockedPlanetSkins.push('citadel-hex');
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
    state.winStreak += 1;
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
    state.winStreak = 0;
    xpGained += 40;
  } else {
    state.losses += 1;
    state.winStreak = 0;
    xpGained += 25;
  }

  if (input.mapId && !state.mapsPlayed.includes(input.mapId)) {
    state.mapsPlayed.push(input.mapId);
  }

  if (input.won) {
    xpGained += grantAchievement(state, 'first-win', newlyUnlocked);
    if (state.winStreak >= 3) {
      xpGained += grantAchievement(state, 'win-streak-3', newlyUnlocked);
    }
    if (state.winStreak >= 5) {
      xpGained += grantAchievement(state, 'win-streak-5', newlyUnlocked);
    }
    if (input.turns <= 40) {
      xpGained += grantAchievement(state, 'blitz-40', newlyUnlocked);
    }
    if (input.turns <= 25) {
      xpGained += grantAchievement(state, 'blitz-25', newlyUnlocked);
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
    if ((input.botLevel ?? 0) >= 7) {
      xpGained += grantAchievement(state, 'beat-lv7', newlyUnlocked);
    }
    if ((input.botLevel ?? 0) >= 8) {
      xpGained += grantAchievement(state, 'beat-lv8', newlyUnlocked);
    }
    if ((input.botLevel ?? 0) >= 9) {
      xpGained += grantAchievement(state, 'beat-lv9', newlyUnlocked);
    }
    if (state.pvePower >= 2000) {
      xpGained += grantAchievement(state, 'power-2000', newlyUnlocked);
    }
    if (input.wasBehind) {
      xpGained += grantAchievement(state, 'comeback', newlyUnlocked);
    }
  }

  if ((input.maxSingleFleet ?? 0) >= 100) {
    xpGained += grantAchievement(state, 'fleet-100', newlyUnlocked);
  }
  if (state.mapsPlayed.length >= 5) {
    xpGained += grantAchievement(state, 'explorer', newlyUnlocked);
  }
  if (state.mapsPlayed.length >= 12) {
    xpGained += grantAchievement(state, 'cartographer', newlyUnlocked);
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

export function recordSpireStageWin(floor: number, isDaily = false): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  let xpGained = 0;

  if (isDaily) {
    state.dailyClears += 1;
    state.starlight = (state.starlight ?? 0) + 20;
    xpGained += 120;
    if (state.dailyClears >= 1) {
      xpGained += grantAchievement(state, 'daily-clear', newlyUnlocked);
    }
  } else {
    state.highestSpireFloor = Math.max(state.highestSpireFloor, floor);
    state.starlight = (state.starlight ?? 0) + 10 + floor * 2;
    xpGained += 60 + floor * 10;
    if (state.highestSpireFloor >= 5) {
      xpGained += grantAchievement(state, 'spire-act1', newlyUnlocked);
    }
    if (state.highestSpireFloor >= 10) {
      xpGained += grantAchievement(state, 'spire-act2', newlyUnlocked);
    }
    if (state.highestSpireFloor >= 15) {
      xpGained += grantAchievement(state, 'spire-act3', newlyUnlocked);
    }
    if (state.highestSpireFloor >= 20) {
      xpGained += grantAchievement(state, 'spire-clear', newlyUnlocked);
    }
  }

  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordSkillUsed(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.skillsUsed += 1;
  let xpGained = 5;

  if (state.skillsUsed >= 5) {
    xpGained += grantAchievement(state, 'skill-master', newlyUnlocked);
  }

  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordCoopWin(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.coopWins += 1;
  let xpGained = 100;

  if (state.coopWins >= 1) {
    xpGained += grantAchievement(state, 'coop-first-win', newlyUnlocked);
  }
  if (state.coopWins >= 3) {
    xpGained += grantAchievement(state, 'coop-veteran', newlyUnlocked);
  }

  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordCoopReinforce(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.coopReinforcements += 1;
  let xpGained = 10;

  if (state.coopReinforcements >= 1) {
    xpGained += grantAchievement(state, 'coop-ally-reinforce', newlyUnlocked);
  }

  state.xp += xpGained;
  syncCosmeticUnlocks(state);
  saveProgression(state);

  return { state, xpGained, newlyUnlocked };
}

export function recordReplaySaved(): ProgressionUpdateResult {
  const state = loadProgression();
  const newlyUnlocked: AchievementDef[] = [];
  state.replaysSaved += 1;
  let xpGained = 20;

  if (state.replaysSaved >= 1) {
    xpGained += grantAchievement(state, 'replay-collector', newlyUnlocked);
  }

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

export function setPlayerColor(id: PlayerColorId): ProgressionState {
  const state = loadProgression();
  if (id in PLAYER_COLORS) {
    state.playerColorId = id;
    saveProgression(state);
  }
  return state;
}

export function setSpaceBackdrop(id: BackdropId): ProgressionState {
  const state = loadProgression();
  if (id in SPACE_BACKDROPS) {
    state.backdropId = id;
    saveProgression(state);
  }
  return state;
}

export const saveProgressionState = saveProgression;

function maxCounter(a: unknown, b: unknown, fallback = 0): number {
  const va = typeof a === 'number' && Number.isFinite(a) ? Math.max(0, a) : fallback;
  const vb = typeof b === 'number' && Number.isFinite(b) ? Math.max(0, b) : fallback;
  return Math.max(va, vb);
}

function unionStringArray(a: unknown, b: unknown): string[] {
  const arrA = Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [];
  const arrB = Array.isArray(b) ? b.filter((x): x is string => typeof x === 'string') : [];
  return Array.from(new Set([...arrA, ...arrB]));
}

export function mergeProgressionState(
  local: ProgressionState,
  remote: Partial<ProgressionState>
): ProgressionState {
  const base = createDefaultProgression();
  const safeRemote = remote && typeof remote === 'object' ? remote : {};

  const unlockedThemes = unionStringArray(local.unlockedThemes, safeRemote.unlockedThemes).filter(
    (t): t is ThemeId => t in THEMES
  );
  if (!unlockedThemes.includes('deep-space')) unlockedThemes.unshift('deep-space');

  const unlockedSkins = unionStringArray(local.unlockedSkins, safeRemote.unlockedSkins).filter(
    (s): s is FleetSkinId => s in FLEET_SKINS
  );
  if (!unlockedSkins.includes('chevron')) unlockedSkins.unshift('chevron');

  const unlockedPlanetSkins = unionStringArray(
    local.unlockedPlanetSkins,
    safeRemote.unlockedPlanetSkins
  ).filter((s): s is PlanetSkinId => s in PLANET_SKINS);
  if (!unlockedPlanetSkins.includes('terrestrial')) unlockedPlanetSkins.unshift('terrestrial');

  const merged: ProgressionState = {
    ...base,
    xp: maxCounter(local.xp, safeRemote.xp, base.xp),
    pvePower: maxCounter(local.pvePower, safeRemote.pvePower, base.pvePower),
    pvpPower: maxCounter(local.pvpPower, safeRemote.pvpPower, base.pvpPower),
    wins: maxCounter(local.wins, safeRemote.wins, base.wins),
    losses: maxCounter(local.losses, safeRemote.losses, base.losses),
    draws: maxCounter(local.draws, safeRemote.draws, base.draws),
    winStreak: maxCounter(local.winStreak, safeRemote.winStreak, base.winStreak),
    spectateCount: maxCounter(local.spectateCount, safeRemote.spectateCount, base.spectateCount),
    arenaRuns: maxCounter(local.arenaRuns, safeRemote.arenaRuns, base.arenaRuns),
    scriptsUploaded: maxCounter(local.scriptsUploaded, safeRemote.scriptsUploaded, base.scriptsUploaded),
    highestSpireFloor: maxCounter(
      local.highestSpireFloor,
      safeRemote.highestSpireFloor,
      base.highestSpireFloor
    ),
    starlight: maxCounter(local.starlight, safeRemote.starlight, base.starlight ?? 0),
    spireTalents: (() => {
      const mergedTalents: Record<string, number> = { ...(local.spireTalents ?? {}) };
      if (safeRemote.spireTalents && typeof safeRemote.spireTalents === 'object') {
        for (const [k, v] of Object.entries(safeRemote.spireTalents)) {
          if (typeof v === 'number' && Number.isFinite(v) && v > (mergedTalents[k] ?? 0)) {
            mergedTalents[k] = v;
          }
        }
      }
      return mergedTalents;
    })(),
    spirePureMode: local.spirePureMode ?? safeRemote.spirePureMode ?? false,
    skillsUsed: maxCounter(local.skillsUsed, safeRemote.skillsUsed, base.skillsUsed),
    dailyClears: maxCounter(local.dailyClears, safeRemote.dailyClears, base.dailyClears),
    coopWins: maxCounter(local.coopWins, safeRemote.coopWins, base.coopWins),
    coopReinforcements: maxCounter(
      local.coopReinforcements,
      safeRemote.coopReinforcements,
      base.coopReinforcements
    ),
    replaysSaved: maxCounter(local.replaysSaved, safeRemote.replaysSaved, base.replaysSaved),
    beatenBots: unionStringArray(local.beatenBots, safeRemote.beatenBots),
    mapsPlayed: unionStringArray(local.mapsPlayed, safeRemote.mapsPlayed),
    unlockedAchievements: unionStringArray(
      local.unlockedAchievements,
      safeRemote.unlockedAchievements
    ),
    unlockedThemes,
    unlockedSkins,
    unlockedPlanetSkins,
    equippedTheme:
      safeRemote.equippedTheme &&
      safeRemote.equippedTheme in THEMES &&
      unlockedThemes.includes(safeRemote.equippedTheme)
        ? safeRemote.equippedTheme
        : unlockedThemes.includes(local.equippedTheme)
          ? local.equippedTheme
          : base.equippedTheme,
    equippedSkin:
      safeRemote.equippedSkin &&
      safeRemote.equippedSkin in FLEET_SKINS &&
      unlockedSkins.includes(safeRemote.equippedSkin)
        ? safeRemote.equippedSkin
        : unlockedSkins.includes(local.equippedSkin)
          ? local.equippedSkin
          : base.equippedSkin,
    equippedPlanetSkin:
      safeRemote.equippedPlanetSkin &&
      safeRemote.equippedPlanetSkin in PLANET_SKINS &&
      unlockedPlanetSkins.includes(safeRemote.equippedPlanetSkin)
        ? safeRemote.equippedPlanetSkin
        : unlockedPlanetSkins.includes(local.equippedPlanetSkin)
          ? local.equippedPlanetSkin
          : base.equippedPlanetSkin,
    playerColorId:
      safeRemote.playerColorId && safeRemote.playerColorId in PLAYER_COLORS
        ? safeRemote.playerColorId
        : local.playerColorId in PLAYER_COLORS
          ? local.playerColorId
          : base.playerColorId,
    backdropId:
      safeRemote.backdropId && safeRemote.backdropId in SPACE_BACKDROPS
        ? safeRemote.backdropId
        : local.backdropId in SPACE_BACKDROPS
          ? local.backdropId
          : base.backdropId,
  };

  syncCosmeticUnlocks(merged);
  saveProgressionState(merged);
  return merged;
}

export function upgradeSpireTalent(talentId: SpireTalentId): {
  ok: boolean;
  state: ProgressionState;
  error?: string;
} {
  const state = loadProgression();
  const def = SPIRE_TALENTS.find((t) => t.id === talentId);
  if (!def) return { ok: false, state, error: 'Unknown talent' };

  const talents = { ...(state.spireTalents ?? {}) };
  const currentLv = talents[talentId] ?? 0;
  if (currentLv >= def.maxLevel) {
    return { ok: false, state, error: '已满级 / Max level reached' };
  }
  if (def.requires && (talents[def.requires] ?? 0) < 1) {
    return { ok: false, state, error: '需先解锁前置天赋 / Prerequisite required' };
  }
  const cost = def.costs[currentLv] ?? 9999;
  const starlight = state.starlight ?? 0;
  if (starlight < cost) {
    return { ok: false, state, error: '星尘不足 / Not enough Starlight' };
  }

  state.starlight = starlight - cost;
  talents[talentId] = currentLv + 1;
  state.spireTalents = talents;
  saveProgression(state);
  return { ok: true, state };
}

export function resetSpireTalents(): ProgressionState {
  const state = loadProgression();
  const talents = state.spireTalents ?? {};
  let refunded = 0;
  for (const def of SPIRE_TALENTS) {
    const lv = talents[def.id] ?? 0;
    for (let i = 0; i < lv; i++) {
      refunded += def.costs[i] ?? 0;
    }
  }
  state.starlight = (state.starlight ?? 0) + refunded;
  state.spireTalents = {};
  saveProgression(state);
  return state;
}

export function setSpirePureMode(enabled: boolean): ProgressionState {
  const state = loadProgression();
  state.spirePureMode = enabled;
  saveProgression(state);
  return state;
}
