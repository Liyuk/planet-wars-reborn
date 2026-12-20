import {
  cloneFleets,
  clonePlanets,
  computeStats,
  createBotView,
  createInitialState,
  DEFAULT_MAX_TURNS,
  planetDistance,
  resolveHeadOnInterceptions,
  stepTurn,
} from './engine';
import { getBotById } from './bots';
import {
  assign3DElevation,
  createRng,
  generateMegaGalaxyMap,
  getMapByPreset,
  MAP_PRESETS,
} from './mapGenerator';
import type {
  BotGameView,
  BotGameRules,
  Fleet,
  GameState,
  InterceptEvent,
  MatchWinner,
  Order,
  Owner,
  Planet,
  PlayerId,
  MapPresetId,
  TurnSnapshot,
} from './types';

// ============================================================================
// Relics
// ============================================================================

export type RelicArchetype =
  | 'warp'
  | 'economy'
  | 'fortress'
  | 'sniper'
  | 'navigator'
  | 'commander'
  | 'swarm'
  | 'singularity';

export const MAX_RELIC_LEVEL = 3;

export interface RelicDef {
  id: string;
  name: string;
  archetype: RelicArchetype;
  archetypeLabel: string;
  description: string;
  levelDescriptions: readonly [string, string, string];
  color: string;
}

export interface ArchetypeSynergyDef {
  archetype: RelicArchetype;
  label: string;
  color: string;
  tier1Desc: string;
  tier2Desc: string;
}

export const ARCHETYPE_SYNERGIES: Record<RelicArchetype, ArchetypeSynergyDef> = {
  warp: {
    archetype: 'warp',
    label: '曲速流',
    color: '#38bdf8',
    tier1Desc: '2级：进攻敌方星球额外 +8% 攻击力',
    tier2Desc: '4级：进攻敌方星球 +16% 攻击力，航程 ≥ 3 回合的舰队额外 -1 回合',
  },
  economy: {
    archetype: 'economy',
    label: '经济流',
    color: '#facc15',
    tier1Desc: '2级：我方产能最高的星球每回合额外 +1 艘战舰',
    tier2Desc: '4级：奇数回合我方所有星球额外 +1 艘战舰（叠加2级效果）',
  },
  fortress: {
    archetype: 'fortress',
    label: '堡垒流',
    color: '#4ade80',
    tier1Desc: '2级：我方星球驻军防御效能额外 +10%',
    tier2Desc: '4级：防御效能 +22%，且击退敌军进攻时恢复 +5 能量',
  },
  sniper: {
    archetype: 'sniper',
    label: '狙击流',
    color: '#f472b6',
    tier1Desc: '2级：每次占领敌方星球立即返还 +8 艘战舰',
    tier2Desc: '4级：占领敌方星球返还 +18 艘战舰并恢复 +10 能量',
  },
  navigator: {
    archetype: 'navigator',
    label: '航道流',
    color: '#a78bfa',
    tier1Desc: '2级：穿过陨石带的延迟 -1 回合（最低 0）',
    tier2Desc: '4级：陨石延迟 -2 回合，友军增援飞行时间额外 -1 回合',
  },
  commander: {
    archetype: 'commander',
    label: '指挥官流',
    color: '#fb923c',
    tier1Desc: '2级：所有指挥官技能能耗 -10（最低 15）',
    tier2Desc: '4级：所有技能能耗 -20（最低 15），且每回合额外 +3 能量',
  },
  swarm: {
    archetype: 'swarm',
    label: '蜂群流',
    color: '#2dd4bf',
    tier1Desc: '2级：我方星球多于敌方时，最高产星额外 +(星差, 上限4) 战舰/回合',
    tier2Desc: '4级：上限提升至 8，且每次占领星球时增援最近友星 +6 战舰',
  },
  singularity: {
    archetype: 'singularity',
    label: '奇点流',
    color: '#e879f9',
    tier1Desc: '2级：每回合使敌方兵力最高星损耗 3 艘战舰（最低留 1）',
    tier2Desc: '4级：损耗提升至 7 艘战舰，且每回合额外恢复 +3 能量',
  },
};

export interface ActiveArchetypeSynergy extends ArchetypeSynergyDef {
  points: number;
  tier: 0 | 1 | 2;
}

export const RELICS: RelicDef[] = [
  // warp (4)
  {
    id: 'warp-core',
    name: '曲速引擎核心',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '我方舰队飞行时间 -1 回合（最短 1 回合）',
    levelDescriptions: [
      '我方舰队飞行时间 -1 回合（最短 1 回合）',
      '我方舰队飞行时间 -2 回合（最短 1 回合）',
      '我方舰队飞行时间 -3 回合（最短 1 回合）',
    ],
    color: '#38bdf8',
  },
  {
    id: 'warp-impact',
    name: '跃迁冲击波',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '我方舰队抵达敌方或中立星球时，造成 +15% 有效冲击力',
    levelDescriptions: [
      '我方舰队抵达敌方或中立星球时，造成 +15% 有效冲击力',
      '我方舰队抵达敌方或中立星球时，造成 +28% 有效冲击力',
      '我方舰队抵达敌方或中立星球时，造成 +42% 有效冲击力',
    ],
    color: '#0ea5e9',
  },
  {
    id: 'slipstream-drive',
    name: '滑流推进器',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '我方航程 ≥ 5 回合的舰队飞行时间额外 -1 回合（最短 1 回合）',
    levelDescriptions: [
      '我方航程 ≥ 5 回合的舰队飞行时间额外 -1 回合（最短 1 回合）',
      '我方航程 ≥ 5 回合的舰队飞行时间额外 -2 回合（最短 1 回合）',
      '我方航程 ≥ 5 回合的舰队飞行时间额外 -3 回合（最短 1 回合）',
    ],
    color: '#0284c7',
  },
  {
    id: 'phase-disruptor',
    name: '相位干扰器',
    archetype: 'warp',
    archetypeLabel: '曲速流',
    description: '敌方派往我方星球的舰队飞行时间 +1 回合',
    levelDescriptions: [
      '敌方派往我方星球的舰队飞行时间 +1 回合',
      '敌方派往我方星球的舰队飞行时间 +2 回合',
      '敌方派往我方星球的舰队飞行时间 +3 回合',
    ],
    color: '#7dd3fc',
  },
  // economy (4)
  {
    id: 'colony-refund',
    name: '殖民返还协议',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '每次成功占领中立星球时，立即返还 +12 艘战舰',
    levelDescriptions: [
      '每次成功占领中立星球时，立即返还 +12 艘战舰',
      '每次成功占领中立星球时，立即返还 +22 艘战舰',
      '每次成功占领中立星球时，立即返还 +35 艘战舰',
    ],
    color: '#facc15',
  },
  {
    id: 'overclock-forge',
    name: '超频产线',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '我方产能 ≥ 4 的星球每回合额外产出 +1 艘战舰',
    levelDescriptions: [
      '我方产能 ≥ 4 的星球每回合额外产出 +1 艘战舰',
      '我方产能 ≥ 4 的星球每回合额外产出 +2 艘战舰',
      '我方产能 ≥ 4 的星球每回合额外产出 +3 艘战舰',
    ],
    color: '#eab308',
  },
  {
    id: 'stellar-bank',
    name: '星际银行',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '每回合额外恢复 +4 指挥官能量',
    levelDescriptions: [
      '每回合额外恢复 +4 指挥官能量',
      '每回合额外恢复 +7 指挥官能量',
      '每回合额外恢复 +10 指挥官能量',
    ],
    color: '#fde047',
  },
  {
    id: 'mineral-extractors',
    name: '深度采矿机',
    archetype: 'economy',
    archetypeLabel: '经济流',
    description: '每次成功占领中立星球时，该星球永久 +1 产能',
    levelDescriptions: [
      '每次成功占领中立星球时，该星球永久 +1 产能',
      '每次成功占领中立星球时，该星球永久 +2 产能',
      '每次成功占领中立星球时，该星球永久 +3 产能',
    ],
    color: '#ca8a04',
  },
  // fortress (4)
  {
    id: 'bastion-plating',
    name: '行星堡垒化',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '我方星球获得 +25% 驻军防御效能',
    levelDescriptions: [
      '我方星球获得 +25% 驻军防御效能',
      '我方星球获得 +45% 驻军防御效能',
      '我方星球获得 +70% 驻军防御效能',
    ],
    color: '#4ade80',
  },
  {
    id: 'counter-protocol',
    name: '反击协议',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '每当敌方对我方星球的进攻失败时，该星球获得 +15 艘战舰',
    levelDescriptions: [
      '每当敌方对我方星球的进攻失败时，该星球获得 +15 艘战舰',
      '每当敌方对我方星球的进攻失败时，该星球获得 +28 艘战舰',
      '每当敌方对我方星球的进攻失败时，该星球获得 +45 艘战舰',
    ],
    color: '#22c55e',
  },
  {
    id: 'aegis-matrix',
    name: '宙斯盾矩阵',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '开局时我方所有已占领星球额外获得 +15 艘战舰',
    levelDescriptions: [
      '开局时我方所有已占领星球额外获得 +15 艘战舰',
      '开局时我方所有已占领星球额外获得 +30 艘战舰',
      '开局时我方所有已占领星球额外获得 +50 艘战舰',
    ],
    color: '#16a34a',
  },
  {
    id: 'thorns-grid',
    name: '反伤力场',
    archetype: 'fortress',
    archetypeLabel: '堡垒流',
    description: '敌方进攻我方星球时，敌方抵达舰队有效战力降低 15%',
    levelDescriptions: [
      '敌方进攻我方星球时，敌方抵达舰队有效战力降低 15%',
      '敌方进攻我方星球时，敌方抵达舰队有效战力降低 26%',
      '敌方进攻我方星球时，敌方抵达舰队有效战力降低 38%',
    ],
    color: '#86efac',
  },
  // sniper (4)
  {
    id: 'vanguard-fleet',
    name: '先锋舰队',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '我方初始母星开局额外获得 +40 艘战舰',
    levelDescriptions: [
      '我方初始母星开局额外获得 +40 艘战舰',
      '我方初始母星开局额外获得 +75 艘战舰',
      '我方初始母星开局额外获得 +115 艘战舰',
    ],
    color: '#f472b6',
  },
  {
    id: 'armor-piercer',
    name: '破甲弹头',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '我方进攻中立星球时获得 +25% 有效攻击力',
    levelDescriptions: [
      '我方进攻中立星球时获得 +25% 有效攻击力',
      '我方进攻中立星球时获得 +45% 有效攻击力',
      '我方进攻中立星球时获得 +70% 有效攻击力',
    ],
    color: '#ec4899',
  },
  {
    id: 'long-range-optics',
    name: '远距瞄准镜',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '航程 ≥ 4 回合的我方进攻舰队获得 +20% 有效攻击力',
    levelDescriptions: [
      '航程 ≥ 4 回合的我方进攻舰队获得 +20% 有效攻击力',
      '航程 ≥ 4 回合的我方进攻舰队获得 +35% 有效攻击力',
      '航程 ≥ 4 回合的我方进攻舰队获得 +55% 有效攻击力',
    ],
    color: '#db2777',
  },
  {
    id: 'executioner-core',
    name: '处决核心',
    archetype: 'sniper',
    archetypeLabel: '狙击流',
    description: '我方进攻敌方星球时获得 +20% 有效攻击力',
    levelDescriptions: [
      '我方进攻敌方星球时获得 +20% 有效攻击力',
      '我方进攻敌方星球时获得 +35% 有效攻击力',
      '我方进攻敌方星球时获得 +55% 有效攻击力',
    ],
    color: '#f43f5e',
  },
  // navigator (4)
  {
    id: 'asteroid-shield',
    name: '碎石偏导盾',
    archetype: 'navigator',
    archetypeLabel: '航道流',
    description: '我方穿越陨石带损兵率降低 40%',
    levelDescriptions: [
      '我方穿越陨石带损兵率降低 40%',
      '我方穿越陨石带损兵率降低 70%',
      '我方免疫陨石带损兵（100% 减免），且延迟额外 -1 回合',
    ],
    color: '#a78bfa',
  },
  {
    id: 'fuel-extender',
    name: '外挂曲速油箱',
    archetype: 'navigator',
    archetypeLabel: '航道流',
    description: '航程上限 +2；无上限时航程 ≥ 6 的舰队飞行时间 -1 回合',
    levelDescriptions: [
      '航程上限 +2；无上限时航程 ≥ 6 的舰队飞行时间 -1 回合',
      '航程上限 +4；无上限时航程 ≥ 6 的舰队飞行时间 -1 回合',
      '航程上限 +6；无上限时航程 ≥ 6 的舰队飞行时间 -2 回合',
    ],
    color: '#8b5cf6',
  },
  {
    id: 'deep-radar',
    name: '深空相控阵',
    archetype: 'navigator',
    archetypeLabel: '航道流',
    description: '战争迷雾探测半径 +3，开局指挥官能量 +10',
    levelDescriptions: [
      '战争迷雾探测半径 +3，开局指挥官能量 +10',
      '战争迷雾探测半径 +6，开局指挥官能量 +20',
      '战争迷雾探测半径 +10，开局指挥官能量 +30',
    ],
    color: '#c4b5fd',
  },
  {
    id: 'relay-booster',
    name: '中继跃迁塔',
    archetype: 'navigator',
    archetypeLabel: '航道流',
    description: '友军增援舰队抵达我方星球时额外获得 +10% 兵力（至少 +1）',
    levelDescriptions: [
      '友军增援舰队抵达我方星球时额外获得 +10% 兵力（至少 +1）',
      '友军增援舰队抵达我方星球时额外获得 +20% 兵力（至少 +2）',
      '友军增援舰队抵达我方星球时额外获得 +30% 兵力（至少 +3）',
    ],
    color: '#7c3aed',
  },
  // commander (4)
  {
    id: 'tactical-capacitor',
    name: '战术电容',
    archetype: 'commander',
    archetypeLabel: '指挥官流',
    description: '开局指挥官能量额外 +20',
    levelDescriptions: [
      '开局指挥官能量额外 +20',
      '开局指挥官能量额外 +40',
      '开局指挥官能量额外 +60',
    ],
    color: '#fb923c',
  },
  {
    id: 'cooldown-overdrive',
    name: '冷却超频器',
    archetype: 'commander',
    archetypeLabel: '指挥官流',
    description: '所有指挥官技能冷却时间 -1 回合（最短 2 回合）',
    levelDescriptions: [
      '所有指挥官技能冷却时间 -1 回合（最短 2 回合）',
      '所有指挥官技能冷却时间 -2 回合（最短 2 回合）',
      '所有指挥官技能冷却时间 -3 回合（最短 2 回合）',
    ],
    color: '#f97316',
  },
  {
    id: 'emp-amplifier',
    name: 'EMP 谐振器',
    archetype: 'commander',
    archetypeLabel: '指挥官流',
    description: 'EMP 冻结额外锁定 +2 支敌军舰队且能耗 -10',
    levelDescriptions: [
      'EMP 冻结额外锁定 +2 支敌军舰队且能耗 -10',
      'EMP 冻结额外锁定 +4 支敌军舰队且能耗 -18',
      'EMP 冻结额外锁定 +6 支敌军舰队且能耗 -25',
    ],
    color: '#fdba74',
  },
  {
    id: 'war-drum',
    name: '星海战鼓',
    archetype: 'commander',
    archetypeLabel: '指挥官流',
    description: '每次释放指挥官技能，所有我方星球立即增援 +2 艘战舰',
    levelDescriptions: [
      '每次释放指挥官技能，所有我方星球立即增援 +2 艘战舰',
      '每次释放指挥官技能，所有我方星球立即增援 +4 艘战舰',
      '每次释放指挥官技能，所有我方星球立即增援 +7 艘战舰',
    ],
    color: '#ea580c',
  },
  // swarm (4)
  {
    id: 'hive-spawner',
    name: '母巢孵化池',
    archetype: 'swarm',
    archetypeLabel: '蜂群流',
    description: '我方拥有星球 ≥ 5 时，每回合为兵力最少的 2 颗己方星各增援 +2 战舰',
    levelDescriptions: [
      '我方拥有星球 ≥ 5 时，每回合为兵力最少的 2 颗己方星各增援 +2 战舰',
      '我方拥有星球 ≥ 5 时，每回合为兵力最少的 2 颗己方星各增援 +4 战舰',
      '我方拥有星球 ≥ 5 时，每回合为兵力最少的 2 颗己方星各增援 +7 战舰',
    ],
    color: '#2dd4bf',
  },
  {
    id: 'split-fission',
    name: '分裂引擎',
    archetype: 'swarm',
    archetypeLabel: '蜂群流',
    description: '我方 ≥ 15 艘战舰的舰队抵达目标时额外分裂 +2 战舰',
    levelDescriptions: [
      '我方 ≥ 15 艘战舰的舰队抵达目标时额外分裂 +2 战舰',
      '我方 ≥ 15 艘战舰的舰队抵达目标时额外分裂 +4 战舰',
      '我方 ≥ 15 艘战舰的舰队抵达目标时额外分裂 +7 战舰',
    ],
    color: '#14b8a6',
  },
  {
    id: 'overwhelm-aura',
    name: '人海压制',
    archetype: 'swarm',
    archetypeLabel: '蜂群流',
    description: '我方星球数多于敌方时，我方进攻有效攻击力 +12%',
    levelDescriptions: [
      '我方星球数多于敌方时，我方进攻有效攻击力 +12%',
      '我方星球数多于敌方时，我方进攻有效攻击力 +22%',
      '我方星球数多于敌方时，我方进攻有效攻击力 +35%',
    ],
    color: '#5eead4',
  },
  {
    id: 'zerg-rush-core',
    name: '虫群狂潮',
    archetype: 'swarm',
    archetypeLabel: '蜂群流',
    description: '单次派出超过出发星当前 60% 兵力的舰队飞行时间 -1 回合（最短 1）',
    levelDescriptions: [
      '单次派出超过出发星当前 60% 兵力的舰队飞行时间 -1 回合（最短 1）',
      '单次派出超过出发星当前 50% 兵力的舰队飞行时间 -1 回合（最短 1）',
      '单次派出超过出发星当前 50% 兵力的舰队飞行时间 -2 回合（最短 1）',
    ],
    color: '#0d9488',
  },
  // singularity (4)
  {
    id: 'gravity-siphon',
    name: '引力虹吸',
    archetype: 'singularity',
    archetypeLabel: '奇点流',
    description: '占领敌方星球时，吸取敌方最高兵力星 5% 兵力（至少 3 艘）转化为我方驻军',
    levelDescriptions: [
      '占领敌方星球时，吸取敌方最高兵力星 5% 兵力（至少 3 艘）转化为我方驻军',
      '占领敌方星球时，吸取敌方最高兵力星 9% 兵力（至少 3 艘）转化为我方驻军',
      '占领敌方星球时，吸取敌方最高兵力星 14% 兵力（至少 3 艘）转化为我方驻军',
    ],
    color: '#e879f9',
  },
  {
    id: 'entropy-field',
    name: '熵增力场',
    archetype: 'singularity',
    archetypeLabel: '奇点流',
    description: '每 3 回合对所有敌方星球造成 -2 艘战舰损耗（最低留 1 艘）',
    levelDescriptions: [
      '每 3 回合对所有敌方星球造成 -2 艘战舰损耗（最低留 1 艘）',
      '每 3 回合对所有敌方星球造成 -4 艘战舰损耗（最低留 1 艘）',
      '每 3 回合对所有敌方星球造成 -7 艘战舰损耗（最低留 1 艘）',
    ],
    color: '#d946ef',
  },
  {
    id: 'dark-matter-core',
    name: '暗物质反应堆',
    archetype: 'singularity',
    archetypeLabel: '奇点流',
    description: '释放任意指挥官技能后，下 1 回合我方所有进攻额外 +18% 攻击力',
    levelDescriptions: [
      '释放任意指挥官技能后，下 1 回合我方所有进攻额外 +18% 攻击力',
      '释放任意指挥官技能后，下 1 回合我方所有进攻额外 +32% 攻击力',
      '释放任意指挥官技能后，下 1 回合我方所有进攻额外 +50% 攻击力',
    ],
    color: '#f0abfc',
  },
  {
    id: 'nova-harvest',
    name: '奇点收割',
    archetype: 'singularity',
    archetypeLabel: '奇点流',
    description: '存在地形异常（黑洞/陨石/迷雾）时，我方所有星球每回合额外 +1 战舰（常规每 2 回合）',
    levelDescriptions: [
      '存在地形异常（黑洞/陨石/迷雾）时，我方所有星球每回合额外 +1 战舰（常规每 2 回合）',
      '存在地形异常（黑洞/陨石/迷雾）时，我方所有星球每回合额外 +2 战舰（常规每 2 回合）',
      '存在地形异常（黑洞/陨石/迷雾）时，我方所有星球每回合额外 +3 战舰（常规每 2 回合）',
    ],
    color: '#c026d3',
  },
];

export function getRelicById(id: string): RelicDef | undefined {
  return RELICS.find((r) => r.id === id);
}

export function getRelicLevels(relicIds: readonly string[]): Map<string, number> {
  const levels = new Map<string, number>();
  for (const id of relicIds) {
    const prev = levels.get(id) ?? 0;
    if (prev < MAX_RELIC_LEVEL) {
      levels.set(id, prev + 1);
    }
  }
  return levels;
}

export function getRelicLevel(relicIds: readonly string[], id: string): number {
  return getRelicLevels(relicIds).get(id) ?? 0;
}

export function getRelicDescription(relic: RelicDef, level = 1): string {
  const idx = Math.max(0, Math.min(MAX_RELIC_LEVEL - 1, Math.floor(level) - 1));
  return relic.levelDescriptions[idx] ?? relic.description;
}

export function getActiveSynergies(relicIds: readonly string[]): ActiveArchetypeSynergy[] {
  const levels = getRelicLevels(relicIds);
  const pointsByArch = new Map<RelicArchetype, number>();
  for (const [id, lv] of levels.entries()) {
    const def = getRelicById(id);
    if (!def) continue;
    pointsByArch.set(def.archetype, (pointsByArch.get(def.archetype) ?? 0) + lv);
  }
  const order: RelicArchetype[] = [
    'warp',
    'economy',
    'fortress',
    'sniper',
    'navigator',
    'commander',
    'swarm',
    'singularity',
  ];
  return order.map((archetype) => {
    const meta = ARCHETYPE_SYNERGIES[archetype];
    const points = pointsByArch.get(archetype) ?? 0;
    const tier: 0 | 1 | 2 = points >= 4 ? 2 : points >= 2 ? 1 : 0;
    return {
      ...meta,
      points,
      tier,
    };
  });
}

function getSynergyTier(relicIds: readonly string[], archetype: RelicArchetype): 0 | 1 | 2 {
  const levels = getRelicLevels(relicIds);
  let pts = 0;
  for (const [id, lv] of levels.entries()) {
    const def = getRelicById(id);
    if (def?.archetype === archetype) pts += lv;
  }
  return pts >= 4 ? 2 : pts >= 2 ? 1 : 0;
}

function getLevelValue(lv: number, vals: readonly [number, number, number]): number {
  if (lv <= 0) return 0;
  return vals[Math.min(MAX_RELIC_LEVEL, lv) - 1];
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

export const INITIAL_ENERGY = 25;
export const MAX_ENERGY = 100;
export const ENERGY_PER_TURN = 8;

export const COMMANDER_SKILLS: CommanderSkillDef[] = [
  {
    id: 'warp-surge',
    name: '曲速突进',
    hotkey: 'Q',
    cost: 65,
    cooldown: 8,
    description: '所有我方在途舰队立即推进 1 回合（最短剩 1 回合）',
  },
  {
    id: 'emp-freeze',
    name: 'EMP 冻结',
    hotkey: 'W',
    cost: 75,
    cooldown: 10,
    description: '冻结敌方兵力最大的 3 支在途舰队 1 回合（剩余航程 +1）',
  },
  {
    id: 'mobilize',
    name: '紧急动员',
    hotkey: 'E',
    cost: 85,
    cooldown: 12,
    description: '为兵力最薄弱的 3 颗我方星球各增援 1 × 产能 战舰',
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
  act: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  actTitle: string;
  title: string;
  botId: string;
  preset: MapPresetId;
  wonders: number;
  enemyStartingShips: number;
  isBoss?: boolean;
  planetCount?: number;
  coreGrowth?: number;
  enemyExtraColonies?: number;
  enemyHomeGrowthBonus?: number;
  maxTurns?: number;
  bountyPlanets?: number;
  maxOrdersPerTurn?: number;
  planetShipCap?: number;
  solarFlarePeriod?: number;
  neutralAwakenPeriod?: number;
  fleetIntercept?: boolean;
  space3d?: boolean;
  challengeTagZh?: string;
  challengeTagEn?: string;
  lore: string;
  loreEn: string;
  tip: string;
  tipEn: string;
  algoTag: string;
  algoTagEn: string;
}

export const FINAL_BOSS_BOT_IDS = ['sol-champion', 'deepseek-blitz', 'hydrogen-minimax'] as const;

export const NG_MID_BOT_IDS = [
  'vulture-sniper',
  'iron-counter',
  'wave-synchronizer',
  'voronoi-warden',
  'tempo-crusher',
  'endgame-reaper',
] as const;

export const NG_HIGH_BOT_IDS = [
  'knapsack-econ',
  'sol-voronoi',
  'strategist',
  'tactician',
  'deepseek-bocsimacko',
  'hydrogen-minimax',
  'frontline-relay',
  'overlord',
] as const;

export const NG_APEX_BOT_IDS = [
  'deepseek-blitz',
  'grok-champion',
  'hydrogen-champion',
  'sol-champion',
] as const;

export function resolveStageBotId(
  stageDef: SpireStageDef,
  ngPlus: number,
  seed: number,
  fallbackBossId?: string
): string {
  const safeNg = Math.max(0, Math.floor(ngPlus));
  const rng = createRng((seed ^ Math.imul(stageDef.stage, 0x9e3779b1) ^ Math.imul(safeNg, 0x517cc1b7)) >>> 0);
  if (stageDef.isBoss) {
    if (safeNg >= 1) {
      return NG_APEX_BOT_IDS[Math.floor(rng() * NG_APEX_BOT_IDS.length)];
    }
    return fallbackBossId ?? FINAL_BOSS_BOT_IDS[Math.floor(rng() * FINAL_BOSS_BOT_IDS.length)];
  }
  if (safeNg === 0) return stageDef.botId;
  const lv = getBotById(stageDef.botId).info.level;
  if (stageDef.stage <= 10) {
    if (safeNg >= 1 && safeNg <= 3 && lv < 5) {
      return NG_MID_BOT_IDS[Math.floor(rng() * NG_MID_BOT_IDS.length)];
    }
    if (safeNg >= 4 && lv < 7) {
      return NG_HIGH_BOT_IDS[Math.floor(rng() * NG_HIGH_BOT_IDS.length)];
    }
    return stageDef.botId;
  }
  if (safeNg === 1 && lv < 5) {
    return NG_MID_BOT_IDS[Math.floor(rng() * NG_MID_BOT_IDS.length)];
  }
  if (safeNg >= 2 && safeNg <= 3 && lv < 7) {
    return NG_HIGH_BOT_IDS[Math.floor(rng() * NG_HIGH_BOT_IDS.length)];
  }
  if (safeNg >= 4 && lv < 8) {
    return NG_APEX_BOT_IDS[Math.floor(rng() * NG_APEX_BOT_IDS.length)];
  }
  return stageDef.botId;
}

export const BOSS_BOT_IDS = [
  ...FINAL_BOSS_BOT_IDS,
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
    botId: 'random',
    preset: 'random',
    wonders: 0,
    enemyStartingShips: 60,
    lore: '2010 硅基远征启程：边境侦察网络刚从休眠中苏醒，信号仍显零散。',
    loreEn: '2010 Silicon Expedition begins: outer-rim scouts wake from cryo-sleep with scattered signals.',
    tip: '优先占领高产能低驻军的中立星，避免盲目分兵。',
    tipEn: 'Capture high-growth, low-garrison neutrals first; avoid aimless splitting.',
    algoTag: '贪心入门 · 兵力阈值与最近邻扩张',
    algoTagEn: 'Greedy 101 · Ship Threshold & Nearest-Neighbor Expansion',
  },
  {
    stage: 2,
    act: 1,
    actTitle: '星海边缘',
    title: '第 2 层 · 迷失航道',
    botId: 'pacifist-turtle',
    preset: 'classic-ring',
    wonders: 0,
    enemyStartingShips: 70,
    lore: '早期和平主义协议拒绝主动开火，只在本星系内悄然积蓄。',
    loreEn: 'Early pacifist protocols refuse to strike first, quietly stockpiling in their home ring.',
    tip: '敌方龟缩时大胆抢占外环矿星，用产能差滚起雪球。',
    tipEn: 'Claim outer-ring planets aggressively while the turtle camps at home.',
    algoTag: '多目标贪心 · 成本收益比排序',
    algoTagEn: 'Multi-Target Greedy · Cost-Benefit Ranking',
  },
  {
    stage: 3,
    act: 1,
    actTitle: '星海边缘',
    title: '第 3 层 · 扩张前哨',
    botId: 'bully-2010',
    preset: 'twin-bridges',
    wonders: 1,
    enemyStartingShips: 75,
    lore: '2010 经典“恶霸”模板：专挑最弱星球下手，从不计较长远代价。',
    loreEn: 'The classic 2010 Bully heuristic: relentlessly preys on the weakest target in sight.',
    tip: '别让前线星球兵力见底，留足驻军即可化解试探性突袭。',
    tipEn: 'Keep frontline garrisons healthy to deter opportunistic bully raids.',
    algoTag: '防守反击 · 安全冗余与驻军阈值',
    algoTagEn: 'Defense & Counter · Safety Margin & Garrisoning',
  },
  {
    stage: 4,
    act: 1,
    actTitle: '星海边缘',
    title: '第 4 层 · 掠夺者航道',
    botId: 'expand-2010',
    preset: 'twin-archipelago',
    wonders: 1,
    enemyStartingShips: 85,
    lore: '双群岛间回荡着 2010 扩张主义者的无线电——“产能即一切”。',
    loreEn: 'Radio echoes across twin archipelagos chant the 2010 Expansionist creed: growth is all.',
    tip: '在敌方刚吞下高防中立星、兵力空虚的瞬间果断反扑。',
    tipEn: 'Counter-punch neutrals right after the enemy drains ships capturing them.',
    algoTag: 'ROI 排序 · 扩张节奏与时机窗口',
    algoTagEn: 'ROI Sorting · Expansion Tempo & Timing Windows',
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
    lore: '远征队首次测绘出“回本周期”模型：每一艘派出的战舰都必须算清 ROI。',
    loreEn: 'Expedition analysts formalize payback-period math: every launched ship must earn its ROI.',
    tip: '优先争夺星团交界处的高产星，切断对手的淘金路线。',
    tipEn: 'Contest high-growth border worlds to sever the Prospector’s gold rush.',
    algoTag: '经济模型 · 产能复利与回本周期 (Payback)',
    algoTagEn: 'Economic Modeling · Growth Compounding & Payback Period',
  },
  // Act II: 星云走廊 (Floors 6–10)
  {
    stage: 6,
    act: 2,
    actTitle: '星云走廊',
    title: '第 6 层 · 狂怒星环',
    botId: 'fortress-keeper',
    preset: 'orbital-lanes',
    wonders: 1,
    enemyStartingShips: 95,
    lore: '进入星云走廊后，守备派系以厚重护盾筑起防线，等待冒进者撞碎。',
    loreEn: 'Inside the Nebula Corridor, bastion factions raise heavy shields against reckless pushes.',
    tip: '多星齐发集中突破一点，避免单星添油送兵。',
    tipEn: 'Synchronize multi-planet salvos onto one target instead of trickle-feeding.',
    algoTag: '双端决策 · 攻防状态机与集中集火',
    algoTagEn: 'Dual-Mode FSM · Attack/Defense State Switching',
  },
  {
    stage: 7,
    act: 2,
    actTitle: '星云走廊',
    title: '第 7 层 · 贪婪矿区',
    botId: 'flank-raider',
    preset: 'meteor-belt',
    wonders: 1,
    enemyStartingShips: 100,
    lore: '侧翼奇袭者的信条：正面交锋太昂贵，不如直插后方补给星。',
    loreEn: 'Flank-raider doctrine: frontal wars are costly; strike the unguarded rear supply lines.',
    tip: '留意后方低防高产星，必要时回防或以攻代守。',
    tipEn: 'Watch your exposed rear growth worlds and intercept flankers early.',
    algoTag: '后方输血 · 前线补给与侧翼威胁评估',
    algoTagEn: 'Rear Logistics · Supply Routing & Flank Threat Eval',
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
    lore: '沙漏隘口成了“尾刀猎手”的狂欢地——谁先打残中立星，谁就替它打工。',
    loreEn: 'Hourglass Pass turns into a sniping ground: whoever softens a neutral feeds the vulture.',
    tip: '对中立星发兵时算好抵达余量，别给对手留下 1 兵残局。',
    tipEn: 'Ensure enough overkill on neutral captures so snipers cannot steal them.',
    algoTag: '时间线模拟 · 未来兵力预测与防抢尾刀',
    algoTagEn: 'Timeline Simulation · Future Ship Prediction & Anti-Snipe',
  },
  {
    stage: 9,
    act: 2,
    actTitle: '星云走廊',
    title: '第 9 层 · 边缘指挥官',
    botId: 'sol-voronoi',
    preset: 'crossroads-nexus',
    wonders: 2,
    enemyStartingShips: 100,
    lore: 'Voronoi 领地划分首次写入星图：每一寸前线都在衡量距离与归属权。',
    loreEn: 'Voronoi territory partitioning enters the charts, weighing every frontier by distance.',
    tip: '控制十字枢纽即可压制半张星图，但要注意两翼拉扯。',
    tipEn: 'Holding the crossroads dominates half the map, if you guard your flanks.',
    algoTag: 'Voronoi 势力划分 · 欧氏几何前线边界',
    algoTagEn: 'Voronoi Partition · Geometric Territory & Frontier Control',
  },
  {
    stage: 10,
    act: 2,
    actTitle: '星云走廊',
    title: '第 10 层 · 螺旋博弈',
    botId: 'swarm-rusher',
    preset: 'spiral-galaxy',
    wonders: 2,
    enemyStartingShips: 110,
    lore: '星云尽头，蜂群算法以高频短距波次淹没螺旋臂，宣告旧时代战术终结。',
    loreEn: 'At corridor’s end, swarm algorithms flood the spiral arms in relentless short-hop waves.',
    tip: '用 EMP 冻结或堡垒增援顶住第一波浪潮，再反推其空虚母星。',
    tipEn: 'Blunt the initial swarm with EMP Freeze or Mobilize, then counter its hollow core.',
    algoTag: '多波次同步 · 协同集火与高频波次抗压',
    algoTagEn: 'Wave Synchronization · Multi-Source Salvos & Rush Defense',
  },
  // Act III: 深空要塞 (Floors 11–15)
  {
    stage: 11,
    act: 3,
    actTitle: '深空要塞',
    title: '第 11 层 · 背包算力',
    botId: 'tempo-crusher',
    preset: 'binary-stars',
    wonders: 2,
    enemyStartingShips: 105,
    lore: '十年算力迭代后，0-1 背包求解器开始精确分配每一艘出征战舰。',
    loreEn: 'A decade of compute later, 0-1 knapsack solvers allocate every ship with surgical precision.',
    tip: '中央陨石带会拖慢 2 回合并损兵 10%，尽量绕行外侧航线。',
    tipEn: 'The central asteroid belt adds +2T delay and 10% attrition—route around it.',
    algoTag: '边权修正 · 0-1 背包与陨石带损耗权衡',
    algoTagEn: 'Weighted Edges · 0-1 Knapsack & Attrition Tradeoff',
  },
  {
    stage: 12,
    act: 3,
    actTitle: '深空要塞',
    title: '第 12 层 · 前线中继',
    botId: 'iron-counter',
    preset: 'vortex-rift',
    wonders: 2,
    enemyStartingShips: 110,
    lore: '前线中继站建立起动态兵力池：闲置舰队不再滞留后方，而是逐跳前压。',
    loreEn: 'Forward relays form dynamic ship pools, funneling idle rear fleets toward the front.',
    tip: '避免正面硬撼陨石带后的满编防线，用多角度夹击分散其兵力。',
    tipEn: 'Avoid slamming through the asteroid belt; split defenders with angled attacks.',
    algoTag: '图论 Voronoi · 带阻尼边权的最短路径重算',
    algoTagEn: 'Graph Voronoi · Weighted Shortest-Path Territory Eval',
  },
  {
    stage: 13,
    act: 3,
    actTitle: '深空要塞',
    title: '第 13 层 · 铁壁反制',
    botId: 'strategist',
    preset: 'starlight-arch',
    wonders: 2,
    enemyStartingShips: 110,
    lore: '第一条超空间航道在碎石风暴间点亮，远征军终于能跨越半个星区奇袭。',
    loreEn: 'The first hyperspace lane ignites amid debris, enabling cross-sector strikes at half travel time.',
    tip: '抢占超空间航道两端节点，航程减半让增援与奇袭快人一步。',
    tipEn: 'Seize both ends of the hyperspace lane to halve flight times.',
    algoTag: '最短路加速 · 超空间枢纽争夺与机动优势',
    algoTagEn: 'Shortcut Graphs · Hyperspace Hub Control & Tempo',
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
    lore: '霸主 AI 将全局态势估值与超空间机动结合，能同时调度多条战线。',
    loreEn: 'Overlord fuses global board evaluation with hyperspace mobility across multiple fronts.',
    tip: '善用曲速突进配合超空间航道，打断敌方的多线节奏。',
    tipEn: 'Chain Warp Surge with hyperspace lanes to disrupt multi-front pressure.',
    algoTag: '带损耗最小费用流 · 绕行安全线 vs 快攻换血',
    algoTagEn: 'Min-Cost Flow w/ Loss · Safe Detour vs Fast Attrition',
  },
  {
    stage: 15,
    act: 3,
    actTitle: '深空要塞',
    title: '第 15 层 · 深空闪击',
    botId: 'deepseek-bocsimacko',
    preset: 'nebula-ring',
    wonders: 2,
    enemyStartingShips: 115,
    lore: '纪念 2010 传奇冠军 Bocsimacko：精确未来状态模拟与反狙击逻辑在此重现。',
    loreEn: 'Tribute to 2010 champion Bocsimacko: exact future-state simulation meets anti-snipe logic.',
    tip: '它能精准算清抵达后的兵力差，务必用同步合击打破单点预测。',
    tipEn: 'It simulates exact arrival math—use synchronized multi-source salvos to overwhelm it.',
    algoTag: '连续背包 + 时间线 DP · 精确未来状态推演',
    algoTagEn: 'Knapsack + Timeline DP · Exact Future-State Simulation',
  },
  // Act IV: 终极王座 (Floors 16–20)
  {
    stage: 16,
    act: 4,
    actTitle: '终极王座',
    title: '第 16 层 · 沃罗诺伊防线',
    botId: 'grok-champion',
    preset: 'diamond-citadel',
    wonders: 2,
    enemyStartingShips: 115,
    lore: '十五年远征抵达奇点边缘：黑洞事件视界吞噬一切直穿航线。',
    loreEn: 'Year 15 reaches the singularity: a black hole event horizon severs all direct center routes.',
    tip: '黑洞禁飞区无法直接穿越，改用外环绕行或抢占超空间航道。',
    tipEn: 'Black hole no-fly zones block direct paths—flank outside or use hyperspace lanes.',
    algoTag: '图割点识别 (Articulation Points) · 黑洞咽喉要道争夺',
    algoTagEn: 'Articulation Points · Black Hole Chokepoint Control',
  },
  {
    stage: 17,
    act: 4,
    actTitle: '终极王座',
    title: '第 17 层 · 格罗克试炼',
    botId: 'hydrogen-champion',
    preset: 'hyperion-crown',
    wonders: 2,
    enemyStartingShips: 120,
    lore: '氢核引擎与黑洞引力场共鸣，每一次调兵都必须绕开致命的视界半径。',
    loreEn: 'Hydrogen cores resonate beside the black hole; every dispatch must skirt the event horizon.',
    tip: '利用黑洞天然屏障保护侧翼，集中优势兵力压迫另一侧通道。',
    tipEn: 'Use the black hole as a natural shield for one flank while pushing the other.',
    algoTag: '全源最短路 (Floyd-Warshall) · 跳板中转绕行奇袭',
    algoTagEn: 'All-Pairs Shortest Path · Multi-Hop Relay Flanking',
  },
  {
    stage: 18,
    act: 4,
    actTitle: '终极王座',
    title: '第 18 层 · 氢核殿堂',
    botId: 'hydrogen-minimax',
    preset: 'central-fortress',
    wonders: 3,
    enemyStartingShips: 120,
    lore: 'Minimax 博弈树在双航道星域展开推演：它能预判你的下一次反击。',
    loreEn: 'Minimax search unfolds across twin lanes, anticipating your next counter-attack.',
    tip: '双超空间航道提供两条高速走廊，假动作佯攻能有效消耗对手兵力。',
    tipEn: 'Twin hyperspace lanes open fast corridors—feint one lane to pull defenders.',
    algoTag: '介数中心性 (Betweenness) · 双航道牵制与博弈树',
    algoTagEn: 'Betweenness Centrality · Twin-Lane Feints & Search',
  },
  {
    stage: 19,
    act: 4,
    actTitle: '终极王座',
    title: '第 19 层 · 太阳王座',
    botId: 'deepseek-blitz',
    preset: 'titan-bastion',
    wonders: 3,
    enemyStartingShips: 125,
    lore: '2025 深度闪击矩阵：零延迟全局评估与极限压迫，只差一步即可登顶。',
    loreEn: 'The 2025 DeepSeek Blitz matrix: zero-hesitation global pressure one step below the throne.',
    tip: '保留指挥官能量应对关键抢星战，切忌在无效拉锯中耗尽兵源。',
    tipEn: 'Save commander energy for pivotal captures rather than attrition stalemates.',
    algoTag: '全局势能评估 · 高压快攻与精确残局计算',
    algoTagEn: 'Global Potential Eval · High-Tempo Pressure & Endgame',
  },
  {
    stage: 20,
    act: 4,
    actTitle: '终极王座',
    title: 'Act IV Boss · 终极王座',
    botId: 'sol-champion',
    preset: 'omega-colosseum',
    wonders: 3,
    enemyStartingShips: 130,
    isBoss: true,
    lore: '2010–2025 十五年硅基远征的终极结晶：全图视野、奇点地形与完美协同在此交汇。',
    loreEn: 'Crowning apex of the 2010–2025 Silicon Expedition: total map mastery meets singularity warfare.',
    tip: '统筹遗物联动、超空间航道与指挥官技能，在黑洞两侧打出决定性合围。',
    tipEn: 'Combine relic synergies, hyperspace lanes, and skills to encircle around the black hole.',
    algoTag: '综合静态图论博弈 · 割点 × 跳板 × 时间线总考',
    algoTagEn: 'Static Graph Mastery · Chokepoints × Relays × Timeline',
  },
  // Act V: 视界迷雾 (Floors 21–25)
  {
    stage: 21,
    act: 5,
    actTitle: '视界迷雾',
    title: '第 21 层 · 迷雾前哨',
    botId: 'voronoi-warden',
    preset: 'twin-archipelago',
    wonders: 2,
    enemyStartingShips: 115,
    lore: '超越王座之后，星海进入电磁静默带：雷达仅能探测己方星域周边的敌方舰队。',
    loreEn: 'Beyond the throne lies an electromagnetic quiet zone: radar only detects enemy fleets near your forces.',
    tip: '派 1 艘轻型侦察舰前探即可点亮沿途视野，谨防敌方在迷雾外攒兵偷袭。',
    tipEn: 'Send 1-ship scouts forward to extend radar; guard against hidden flanks outside sensor range.',
    algoTag: '不完全信息博弈 · 战争迷雾、侦察探测与产能反推',
    algoTagEn: 'Imperfect Information · Fog of War, Scouting & Econ Inference',
  },
  {
    stage: 22,
    act: 5,
    actTitle: '视界迷雾',
    title: '第 22 层 · 补给链廊',
    botId: 'tactician',
    preset: 'nebula-ring',
    wonders: 2,
    enemyStartingShips: 120,
    fleetIntercept: true,
    challengeTagZh: '✈️ 空战截击：同航线对向舰队将在中段迎面互毁',
    challengeTagEn: '✈️ Fleet Intercept: opposing fleets on the same lane clash mid-flight',
    lore: '引力湍流限制了舰队单次跃迁燃料：超距直线强攻失效，必须依托沿途星球接力。',
    loreEn: 'Gravitational turbulence caps single-hop fuel range: direct long-range pushes fail without relay planets.',
    tip: '先抢占中继桥头堡再逐跳推进；超空间航道可不受燃料上限限制直达对岸。',
    tipEn: 'Capture relay stepping stones to extend reach; hyperspace lanes bypass the hop range cap.',
    algoTag: '稀疏图物流网 · 单跳航程约束下的多跳接力 (Relay)',
    algoTagEn: 'Sparse Graph Logistics · Bounded-Hop Multi-Relay Routing',
  },
  {
    stage: 23,
    act: 5,
    actTitle: '视界迷雾',
    title: '第 23 层 · 漂移风暴',
    botId: 'hydrogen-minimax',
    preset: 'spiral-galaxy',
    wonders: 2,
    enemyStartingShips: 120,
    lore: '陨石风暴每 10 回合顺时针公转，虫洞每 20 回合重新配对——星图再无永恒的捷径。',
    loreEn: 'An asteroid storm orbits clockwise every 10 turns while wormholes re-pair every 20 turns.',
    tip: '留意事件横幅预告的风暴漂移与虫洞重连，及时切换主攻航道。',
    tipEn: 'Watch dynamic drift announcements and re-route immediately when wormholes shift.',
    algoTag: '动态图重规划 · 时变边权 (Dynamic Graph) 与在线最短路',
    algoTagEn: 'Dynamic Graph Replanning · Time-Varying Edges & Re-routing',
  },
  {
    stage: 24,
    act: 5,
    actTitle: '视界迷雾',
    title: '第 24 层 · 暗影奇点',
    botId: 'deepseek-bocsimacko',
    preset: 'hyperion-crown',
    wonders: 3,
    enemyStartingShips: 125,
    space3d: true,
    challengeTagZh: '🌐 真 3D 空间：引入 Z 轴立体高度与真实空间航程',
    challengeTagEn: '🌐 True 3D Space: Z-axis elevation alters real flight distances',
    lore: '黑洞引力井、战争迷雾、航程限制与周期虫洞四重叠加——只有真正理解图论的指挥官才能看穿战局。',
    loreEn: 'Black hole, fog of war, fuel range, and shifting wormholes converge around the shadow singularity.',
    tip: '围绕咽喉中继星建立雷达网，利用虫洞重连窗口打出跨区奇袭。',
    tipEn: 'Anchor radar nets on chokepoint relays and exploit wormhole shifts for surprise flanks.',
    algoTag: '迷雾奇点综合考 · 隐蔽兵力反推 + 割点接力 + 虫洞重连',
    algoTagEn: 'Shadow Singularity · Hidden Inference + Chokepoint Relay',
  },
  {
    stage: 25,
    act: 5,
    actTitle: '视界迷雾',
    title: '终局 Boss · 视界迷雾',
    botId: 'sol-champion',
    preset: 'omega-colosseum',
    wonders: 3,
    enemyStartingShips: 130,
    isBoss: true,
    lore: '第五幕终极试炼：迷雾遮蔽全图、燃料锁死长途、风暴持续公转、黑洞横亘中央——这是 AI 博弈的最高殿堂。',
    loreEn: 'Act V Grandmaster Trial: fog of war, bounded fuel hops, orbiting storms, wormhole shifts, and a central black hole.',
    tip: '统筹遗物、侦察兵、接力星网与动态虫洞时机，在迷雾与奇点间完成终极合围。',
    tipEn: 'Synthesize relics, 1-ship scouts, relay hubs, and dynamic wormhole timing to conquer the Grandmaster.',
    algoTag: '终极综合考题 · 不完全信息 × 稀疏航程 × 动态奇点全维度博弈',
    algoTagEn: 'Grandmaster Exam · Fog × Fuel Range × Dynamic Singularity',
  },
  // Act VI: 宏大星域 (Floors 26–30 · Mega-Galaxy 36 -> 52 planets · 100% transparent API rules)
  {
    stage: 26,
    act: 6,
    actTitle: '宏大星域',
    title: '第 26 层 · 巨星前哨',
    botId: 'grok-champion',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 160,
    planetCount: 36,
    coreGrowth: 8,
    enemyExtraColonies: 1,
    enemyHomeGrowthBonus: 1,
    challengeTagZh: '36 星宏大星域 · 敌方双母星 · 中央 8 产核心星',
    challengeTagEn: '36-Planet Mega-Galaxy · Enemy Twin Homeworlds · 8-Growth Core',
    lore: '星图尺度骤然展开至 36 颗星球，敌方已先行建立双核前哨并虎视眈眈中央 8 产星。',
    loreEn: 'The chart expands to 36 worlds; the enemy opens with twin cores eyeing the central 8-growth prize.',
    tip: '全图视野透明：优先评估敌方较弱分核与中央 8 产核心的回本周期，集中火力破一点。',
    tipEn: 'Fully visible state: weigh the weaker enemy colony vs. the central 8-growth core and focus fire.',
    algoTag: '大规模规划 (36 星) · 非对称双核与高产核心 ROI 博弈',
    algoTagEn: 'Scale Planning (36 Planets) · Twin-Core & High-Growth Core ROI',
  },
  {
    stage: 27,
    act: 6,
    actTitle: '宏大星域',
    title: '第 27 层 · 双核星海',
    botId: 'hydrogen-champion',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 180,
    planetCount: 40,
    coreGrowth: 8,
    enemyExtraColonies: 1,
    enemyHomeGrowthBonus: 2,
    fleetIntercept: true,
    challengeTagZh: '40 星宏大星域 · 黑洞禁飞 + 双超空间航道 · ✈️ 空战截击',
    challengeTagEn: '40-Planet Mega-Galaxy · Black Hole + Twin Lanes · ✈️ Fleet Intercept',
    lore: '40 颗星辰环绕中央黑洞展开，双超空间航道让每一次多跳调度都牵动全局。',
    loreEn: '40 worlds orbit a central black hole where twin hyperspace lanes govern cross-sector tempo.',
    tip: '利用超空间航道绕开黑洞直插敌方高产分矿，防止后方闲置兵力滞留。',
    tipEn: 'Exploit hyperspace lanes around the black hole to strike enemy growth hubs before they snowball.',
    algoTag: '大规模图论 (40 星) · 割点咽喉与多战线兵力流调度',
    algoTagEn: 'Large Graph Routing (40 Planets) · Chokepoints & Multi-Front Flow',
  },
  {
    stage: 28,
    act: 6,
    actTitle: '宏大星域',
    title: '第 28 层 · 幽影星域',
    botId: 'hydrogen-minimax',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 195,
    planetCount: 44,
    coreGrowth: 9,
    enemyExtraColonies: 1,
    enemyHomeGrowthBonus: 2,
    space3d: true,
    challengeTagZh: '44 星宏大星域 · A+B 战争迷雾 + 航程上限 · 🌐 真 3D 坐标',
    challengeTagEn: '44-Planet Mega-Galaxy · A+B Fog + Fuel Cap · 🌐 True 3D Space',
    lore: '44 颗星域笼罩在暗幕迷雾与干扰星云之下，单跳燃料限制要求搭建多级接力星网。',
    loreEn: '44 worlds vanish under dark shroud and jamming clouds with bounded single-hop fuel range.',
    tip: '派轻型侦察舰点亮干扰星云边缘，稳步向前推进接力跳板直取中央 9 产星。',
    tipEn: 'Scout jamming clouds with small fleets and advance relay stepping stones toward the 9-growth core.',
    algoTag: '不完全信息大规模图 (44 星) · 迷雾侦察 × 燃料接力网',
    algoTagEn: 'Large Imperfect-Info Graph (44 Planets) · Scouting × Fuel Relays',
  },
  {
    stage: 29,
    act: 6,
    actTitle: '宏大星域',
    title: '第 29 层 · 闪电奇点',
    botId: 'deepseek-blitz',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 215,
    planetCount: 48,
    coreGrowth: 9,
    enemyExtraColonies: 2,
    enemyHomeGrowthBonus: 2,
    maxTurns: 120,
    challengeTagZh: '48 星 · 敌方三星夹击 · 120 回合限时闪电战',
    challengeTagEn: '48 Planets · Enemy Triple Cores · 120-Turn Blitz Limit',
    lore: '48 星域进入倒计时闪电战：敌方三星起手，必须在 120 回合内完成压制或终局兵力反超。',
    loreEn: 'A 48-planet countdown blitz: the enemy opens with triple cores and only 120 turns remain.',
    tip: '注意剩余回合数（view.maxTurns = 120）：果断放弃慢回本边角星，直扑高产与敌方核心。',
    tipEn: 'Watch remaining turns (maxTurns = 120): skip slow rim worlds and push high-growth cores.',
    algoTag: '有限视野高压博弈 (48 星) · 120T 闪电战回本周期截断',
    algoTagEn: 'Horizon-Constrained Blitz (48 Planets) · 120T Payback Cutoff',
  },
  {
    stage: 30,
    act: 6,
    actTitle: '宏大星域',
    title: '终局 Boss · 终焉星海',
    botId: 'sol-champion',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 245,
    planetCount: 52,
    coreGrowth: 10,
    enemyExtraColonies: 2,
    enemyHomeGrowthBonus: 3,
    isBoss: true,
    challengeTagZh: '52 星终焉星海 · 敌方三星 · 中央 10 产 · 全地形叠加',
    challengeTagEn: '52-Planet Finale · Triple Cores · 10-Growth Core · All Hazards',
    lore: '52 颗星辰构成终极宏大星域：三星敌阵、10 产核心、黑洞迷雾与动态风暴全面交汇。',
    loreEn: '52 worlds form the ultimate galaxy: triple enemy cores, a 10-growth heart, and every hazard.',
    tip: '通关第 30 层即可解锁更高周目（NG+1、NG+2…），挑战更强透明化多星敌阵！',
    tipEn: 'Clear Floor 30 to unlock higher NG+ cycles with transparent multi-core escalation!',
    algoTag: '终焉全维度总考 (52 星) · 宏大星域 × 多核非对称 × 迷雾奇点',
    algoTagEn: 'Grand Finale (52 Planets) · Mega-Galaxy × Asymmetric × Fog',
  },
  // Act VII: 法则重构 (Floors 31–35 · Dynamic Protocol Laws exposed via view.rules)
  {
    stage: 31,
    act: 7,
    actTitle: '法则重构',
    title: '第 31 层 · 黄金悬赏',
    botId: 'grok-champion',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 175,
    planetCount: 32,
    coreGrowth: 8,
    enemyExtraColonies: 1,
    bountyPlanets: 2,
    challengeTagZh: '🏆 赏金星 ×2 (抢下全军+15% & +40能量) · view.rules.bountyPlanetIds',
    challengeTagEn: '🏆 Bounty Planets ×2 (+15% fleet & +40 Energy) · view.rules.bountyPlanetIds',
    lore: '星海理事会重启古代遗迹悬赏协议：两颗黄金赏金星藏有远古补给矩阵，先到者全军跃迁增援。',
    loreEn: 'The Star Council activates ancient bounty beacons: two golden planets hold empire-wide reinforcement caches.',
    tip: '脚本可读取 view.rules.bountyPlanetIds 识别悬赏星，优先调兵抢占滚雪球。',
    tipEn: 'Scripts can read view.rules.bountyPlanetIds to prioritize capturing bounty worlds first.',
    algoTag: '协议 API 进阶 · 赏金目标估值与抢点竞速',
    algoTagEn: 'Protocol API · Bounty Target Valuation & Race',
  },
  {
    stage: 32,
    act: 7,
    actTitle: '法则重构',
    title: '第 32 层 · 电磁静默',
    botId: 'hydrogen-champion',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 190,
    planetCount: 34,
    coreGrowth: 8,
    enemyExtraColonies: 1,
    maxOrdersPerTurn: 4,
    fleetIntercept: true,
    challengeTagZh: '📡 电磁静默：每回合限 4 条指令 · ✈️ 空战截击 · view.rules',
    challengeTagEn: '📡 EM Silence: max 4 orders/turn · ✈️ Fleet Intercept · view.rules',
    lore: '太阳风压制了指挥信道，每回合只有排在最前的 4 条指令能穿透静默抵达舰队。',
    loreEn: 'Solar interference caps command bandwidth: only your first 4 orders execute each turn.',
    tip: '脚本可读取 view.rules.maxOrdersPerTurn，把最重要、最有价值的指令排在数组最前面。',
    tipEn: 'Read view.rules.maxOrdersPerTurn and sort your highest-value orders to the front of the array.',
    algoTag: '带宽受限规划 · 指令优先级排序 (Top-K Dispatch)',
    algoTagEn: 'Bandwidth-Constrained Planning · Top-K Order Sorting',
  },
  {
    stage: 33,
    act: 7,
    actTitle: '法则重构',
    title: '第 33 层 · 过载禁区',
    botId: 'hydrogen-minimax',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 205,
    planetCount: 36,
    coreGrowth: 9,
    enemyExtraColonies: 1,
    planetShipCap: 160,
    solarFlarePeriod: 12,
    challengeTagZh: '⚠️ 过载停产 160 · ☀️ 耀斑每 12T (-15%) · view.rules',
    challengeTagEn: '⚠️ Cap 160 (no growth) · ☀️ Solar Flare every 12T (-15%)',
    lore: '超载的母星会因补给崩溃而停产，每隔 12 回合的太阳耀斑更会灼烧全场兵力最密集的两颗星球。',
    loreEn: 'Overcrowded planets halt production at 160 ships, while solar flares scorch the two largest garrisons every 12 turns.',
    tip: '读取 view.rules.planetShipCap 与 solarFlareInTurns，在停产和耀斑前分散前线兵力。',
    tipEn: 'Read planetShipCap & solarFlareInTurns to evacuate ships before caps or flares hit.',
    algoTag: '反囤兵调度 · 软上限疏散与周期事件规避',
    algoTagEn: 'Anti-Turtle Logistics · Soft-Cap Evacuation & Flare Timing',
  },
  {
    stage: 34,
    act: 7,
    actTitle: '法则重构',
    title: '第 34 层 · 边境苏醒',
    botId: 'deepseek-blitz',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 220,
    planetCount: 40,
    coreGrowth: 9,
    enemyExtraColonies: 2,
    neutralAwakenPeriod: 10,
    bountyPlanets: 1,
    maxOrdersPerTurn: 5,
    space3d: true,
    challengeTagZh: '🛡️ 中立苏醒 10T · 赏金×1 · 限 5 指令 · 🌐 真 3D 坐标 · 迷雾',
    challengeTagEn: '🛡️ Neutral Awaken 10T · Bounty ×1 · Max 5 Orders · 🌐 True 3D · Fog',
    lore: '休眠的中立星卫每 10 回合苏醒加固一次，迷雾与限流同时逼近，越晚扩张代价越高。',
    loreEn: 'Dormant neutral garrisons awaken every 10 turns (+5 ships) beneath fog and a 5-order cap.',
    tip: '结合 view.rules.neutralAwakenInTurns 与 maxOrdersPerTurn，优先在苏醒前收割高产中立星。',
    tipEn: 'Time expansions before neutralAwakenInTurns hits zero using top-5 prioritized orders.',
    algoTag: '动态窗口博弈 · 中立扩张节奏 × 迷雾带宽综合',
    algoTagEn: 'Dynamic Window Game · Neutral Tempo × Fog × Order Cap',
  },
  {
    stage: 35,
    act: 7,
    actTitle: '法则重构',
    title: '终焉法则 · 星海编年史',
    botId: 'sol-champion',
    preset: 'random',
    wonders: 3,
    enemyStartingShips: 250,
    planetCount: 44,
    coreGrowth: 10,
    enemyExtraColonies: 2,
    enemyHomeGrowthBonus: 3,
    bountyPlanets: 2,
    maxOrdersPerTurn: 5,
    planetShipCap: 180,
    solarFlarePeriod: 12,
    neutralAwakenPeriod: 10,
    fleetIntercept: true,
    space3d: true,
    isBoss: true,
    challengeTagZh: '👑 全法则终考：赏金×2 · 限5指令 · 上限180 · 耀斑12T · 苏醒10T · ✈️ 截击 · 🌐 3D',
    challengeTagEn: '👑 Grand Exam: Bounty×2 · 5 Orders · Cap 180 · Flare 12T · Awaken 10T · ✈️ Intercept · 🌐 3D',
    lore: '三十五层终焉殿堂：人类十五年算法智慧与全新星海法则在此汇合，唯有真正读懂 view.rules 的指挥官才能登顶。',
    loreEn: 'Floor 35 Grand Citadel: 15 years of Planet Wars AI meets every dynamic law—only view.rules mastery conquers it.',
    tip: '阅读工坊或「📖 玩法与 API 百科」中的示例，针对赏金、带宽、过载与耀斑编写专属策略！',
    tipEn: 'Check the Rules & API Guide for a view.rules starter snippet and conquer every law!',
    algoTag: '法则重构终极总考 · 全 API 协同 × 宏大星域终局',
    algoTagEn: 'Lawbreaker Finale · Full view.rules Mastery × Mega-Galaxy',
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
const SPIRE_HEIRLOOM_KEY = 'planet-wars-spire-heirlooms-v1';

export const MAX_SPIRE_STAGE = SPIRE_STAGES.length;

export interface SpireRunState {
  runId: string;
  seed: number;
  currentStage: number; // 1..35
  maxStage: number; // 35
  ownedRelicIds: string[];
  inheritedRelicIds?: string[];
  bossBotId: string;
  ngPlus?: number;
  completed: boolean;
  failed: boolean;
  startedAt: number;
}

export function selectHeirloomRelics(ownedRelicIds: readonly string[], maxDistinct = 2): string[] {
  const levels = getRelicLevels(ownedRelicIds);
  const validIds = new Set(RELICS.map((r) => r.id));
  const lastIndex = new Map<string, number>();
  ownedRelicIds.forEach((id, idx) => {
    if (validIds.has(id)) lastIndex.set(id, idx);
  });
  const picked = [...lastIndex.keys()]
    .sort((a, b) => {
      const la = levels.get(a) ?? 0;
      const lb = levels.get(b) ?? 0;
      if (lb !== la) return lb - la;
      return (lastIndex.get(b) ?? 0) - (lastIndex.get(a) ?? 0);
    })
    .slice(0, Math.max(0, maxDistinct));
  const result: string[] = [];
  for (const id of picked) {
    const lv = Math.min(MAX_RELIC_LEVEL, levels.get(id) ?? 1);
    for (let i = 0; i < lv; i++) result.push(id);
  }
  return result;
}

export function saveHeirloomRelics(relicIds: readonly string[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const validIds = new Set(RELICS.map((r) => r.id));
    const cleaned = relicIds.filter((id) => validIds.has(id));
    localStorage.setItem(SPIRE_HEIRLOOM_KEY, JSON.stringify(cleaned));
  } catch {
    // Ignore storage errors
  }
}

export function loadHeirloomRelics(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SPIRE_HEIRLOOM_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validIds = new Set(RELICS.map((r) => r.id));
    return parsed.filter((id): id is string => typeof id === 'string' && validIds.has(id));
  } catch {
    return [];
  }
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
    if (parsed.completed && parsed.currentStage < MAX_SPIRE_STAGE) {
      return {
        ...parsed,
        currentStage: parsed.currentStage + 1,
        maxStage: MAX_SPIRE_STAGE,
        completed: false,
        failed: false,
      };
    }
    return {
      ...parsed,
      maxStage: MAX_SPIRE_STAGE,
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

export function createNewSpireRun(
  seed: number = Date.now(),
  ngPlus = 0,
  inheritedRelicIds?: readonly string[]
): SpireRunState {
  const rng = createRng(seed);
  const bossBotId = FINAL_BOSS_BOT_IDS[Math.floor(rng() * FINAL_BOSS_BOT_IDS.length)];
  const safeNgPlus = Math.max(0, Math.floor(ngPlus));
  let starterRelics: string[] = [];
  if (safeNgPlus >= 1) {
    if (inheritedRelicIds && inheritedRelicIds.length > 0) {
      starterRelics = [...inheritedRelicIds];
    } else {
      const saved = loadHeirloomRelics();
      starterRelics = saved.length > 0 ? saved : rollRelicDraft([], seed + 77, 2).map((r) => r.id);
    }
  }
  const run: SpireRunState = {
    runId: `spire-${seed}`,
    seed,
    currentStage: 1,
    maxStage: MAX_SPIRE_STAGE,
    ownedRelicIds: starterRelics,
    inheritedRelicIds: [...starterRelics],
    bossBotId,
    ngPlus: safeNgPlus,
    completed: false,
    failed: false,
    startedAt: Date.now(),
  };
  saveSpireRun(run);
  return run;
}

export function rollRelicDraft(ownedRelicIds: readonly string[], seed: number, count = 3): RelicDef[] {
  const levels = getRelicLevels(ownedRelicIds);
  const candidates = RELICS.filter((r) => (levels.get(r.id) ?? 0) < MAX_RELIC_LEVEL);
  if (candidates.length <= count) return [...candidates];

  const rng = createRng(seed);
  const shuffle = (arr: RelicDef[]) => {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  };

  const upgradeable = shuffle(candidates.filter((r) => (levels.get(r.id) ?? 0) >= 1));
  const unowned = shuffle(candidates.filter((r) => (levels.get(r.id) ?? 0) === 0));

  const picked: RelicDef[] = [];
  if (upgradeable.length > 0 && unowned.length > 0) {
    picked.push(upgradeable[0]);
    const rest = shuffle([...upgradeable.slice(1), ...unowned]);
    picked.push(...rest.slice(0, count - 1));
  } else {
    picked.push(...shuffle(candidates).slice(0, count));
  }
  return picked;
}

// ============================================================================
// Battle State & Turn Engine (Roguelike wrapper around core types)
// ============================================================================

export type HazardMode = 'none' | 'asteroid' | 'blackhole' | 'fog';

export interface ArenaSeasonInfo {
  seasonId: string;
  weekIndex: number;
  hazardMode: HazardMode;
  labelZh: string;
  labelEn: string;
  summaryZh: string;
  summaryEn: string;
}

export function getArenaSeasonInfo(date: Date = new Date()): ArenaSeasonInfo {
  const weekIndex = Math.floor(date.getTime() / (7 * 86400 * 1000));
  const rotation: HazardMode[] = ['none', 'asteroid', 'blackhole', 'fog'];
  const hazardMode = rotation[((weekIndex % 4) + 4) % 4];
  const seasonId = `S${weekIndex}`;
  switch (hazardMode) {
    case 'asteroid':
      return {
        seasonId,
        weekIndex,
        hazardMode,
        labelZh: '陨石带赛季',
        labelEn: 'Asteroid Belt Season',
        summaryZh: '穿过中央陨石带的舰队 +2 回合且损兵 10%，考验绕行与最小费用流权衡。',
        summaryEn: 'Fleets crossing the central asteroid belt suffer +2T delay and 10% attrition.',
      };
    case 'blackhole':
      return {
        seasonId,
        weekIndex,
        hazardMode,
        labelZh: '黑洞奇点赛季',
        labelEn: 'Black Hole Singularity Season',
        summaryZh: '中央黑洞禁飞区切断直航，必须争夺咽喉割点与超空间跳板。',
        summaryEn: 'Central black hole severs direct routes; control chokepoints & hyperspace relays.',
      };
    case 'fog':
      return {
        seasonId,
        weekIndex,
        hazardMode,
        labelZh: '战争迷雾赛季',
        labelEn: 'Fog of War Season',
        summaryZh: '仅探测己方星球/舰队半径 9 格内的敌方舰队，考验侦察与产能反推。',
        summaryEn: 'Only enemy fleets within sensor radius 9 of friendly forces are visible.',
      };
    default:
      return {
        seasonId,
        weekIndex,
        hazardMode,
        labelZh: '经典星海赛季',
        labelEn: 'Classic Sector Season',
        summaryZh: '无地形障碍的标准全图博弈，纯粹比拼扩张节奏与时间线计算。',
        summaryEn: 'Standard open-map warfare focused purely on expansion tempo & timeline math.',
      };
  }
}

export interface FogIntelSummary {
  visibleEnemyFleetsCount: number;
  visibleEnemyFleetShips: number;
  enemyGrowth: number;
  radarPlanetsCount: number;
  totalEnemyPlanets: number;
  suspectedHiddenLaunches: Array<{ planetId: number; shipDrop: number }>;
}

export interface FogJammingCloud {
  cx: number;
  cy: number;
  points: Array<{ x: number; y: number }>;
}

export const FOG_JAMMING_CLOSE_RANGE = 2.6;

export function isPointInPolygon(
  x: number,
  y: number,
  points: ReadonlyArray<{ x: number; y: number }>
): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const yi = points[i].y;
    const xj = points[j].x;
    const yj = points[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInJammingCloud(
  x: number,
  y: number,
  clouds?: readonly FogJammingCloud[]
): boolean {
  if (!clouds || clouds.length === 0) return false;
  return clouds.some((c) => isPointInPolygon(x, y, c.points));
}

export function generateFogJammingClouds(
  planets: readonly Planet[],
  seed: number
): FogJammingCloud[] {
  if (planets.length === 0) return [];
  const rng = createRng(seed ^ 0x4f67436c);
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of planets) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const spanX = Math.max(8, maxX - minX);
  const spanY = Math.max(8, maxY - minY);
  const homeworlds = planets.filter((p) => p.owner === 1 || p.owner === 2);

  const targetCount = rng() < 0.5 ? 2 : 3;
  const clouds: FogJammingCloud[] = [];

  for (let i = 0; i < targetCount; i++) {
    let chosenX = cx;
    let chosenY = cy;
    let found = false;

    for (let attempt = 0; attempt < 24; attempt++) {
      const ang = (i * Math.PI * 2) / targetCount + (rng() - 0.5) * 1.1;
      const distFactor = attempt < 12 ? 0.16 + rng() * 0.24 : 0.1 + rng() * 0.32;
      const tx = cx + Math.cos(ang) * spanX * distFactor;
      const ty = cy + Math.sin(ang) * spanY * distFactor;

      const farFromHomes = homeworlds.every((h) => Math.hypot(h.x - tx, h.y - ty) >= 5.0);
      const farFromOthers = clouds.every((c) => Math.hypot(c.cx - tx, c.cy - ty) >= 5.8);
      if (farFromHomes && farFromOthers) {
        chosenX = tx;
        chosenY = ty;
        found = true;
        break;
      }
    }

    if (!found) {
      const fallbackAng = (i * Math.PI * 2) / targetCount + 0.4;
      chosenX = cx + Math.cos(fallbackAng) * spanX * 0.22;
      chosenY = cy + Math.sin(fallbackAng) * spanY * 0.22;
    }

    const baseR = 3.4 + rng() * 1.4;
    const p1 = rng() * Math.PI * 2;
    const p2 = rng() * Math.PI * 2;
    const p3 = rng() * Math.PI * 2;
    const vertices = 12;
    const points: Array<{ x: number; y: number }> = [];
    for (let v = 0; v < vertices; v++) {
      const theta = (v * Math.PI * 2) / vertices;
      const mod =
        1 +
        0.22 * Math.sin(2 * theta + p1) +
        0.14 * Math.cos(3 * theta + p2) +
        0.08 * Math.sin(5 * theta + p3);
      const r = baseR * mod;
      points.push({
        x: chosenX + Math.cos(theta) * r,
        y: chosenY + Math.sin(theta) * r,
      });
    }
    clouds.push({ cx: chosenX, cy: chosenY, points });
  }

  return clouds;
}

export function computeFogIntel(
  current: TurnSnapshot,
  previous: TurnSnapshot | null,
  player: PlayerId,
  sensorRadius: number,
  jammingClouds?: readonly FogJammingCloud[]
): FogIntelSummary {
  const enemyOwner: Owner = player === 1 ? 2 : 1;
  const visibleEnemyFleets = current.fleets.filter(
    (f) =>
      f.owner === enemyOwner &&
      isFleetVisibleToPlayer(f, current.planets, current.fleets, player, sensorRadius, jammingClouds)
  );
  const visibleEnemyFleetShips = visibleEnemyFleets.reduce((sum, f) => sum + f.ships, 0);

  let enemyGrowth = 0;
  let totalEnemyPlanets = 0;
  let radarPlanetsCount = 0;
  const myPlanets = current.planets.filter((p) => p.owner === player);

  for (const p of current.planets) {
    if (p.owner !== enemyOwner) continue;
    totalEnemyPlanets++;
    enemyGrowth += p.growthRate;
    const inCloud = isPointInJammingCloud(p.x, p.y, jammingClouds);
    const effectiveRadius = inCloud ? Math.min(sensorRadius, FOG_JAMMING_CLOSE_RANGE) : sensorRadius;
    if (myPlanets.some((mp) => Math.hypot(mp.x - p.x, mp.y - p.y) <= effectiveRadius)) {
      radarPlanetsCount++;
    }
  }

  const suspectedHiddenLaunches: Array<{ planetId: number; shipDrop: number }> = [];
  if (previous) {
    const prevFleetIds = new Set(previous.fleets.map((f) => f.id));
    const newlyVisibleFrom = new Set<number>();
    for (const f of visibleEnemyFleets) {
      if (!prevFleetIds.has(f.id)) newlyVisibleFrom.add(f.sourceId);
    }
    for (const p of current.planets) {
      if (p.owner !== enemyOwner) continue;
      const prev = previous.planets[p.id];
      if (!prev || prev.owner !== enemyOwner) continue;
      const expectedShips = prev.ships + prev.growthRate;
      const drop = expectedShips - p.ships;
      if (drop >= 5 && !newlyVisibleFrom.has(p.id)) {
        suspectedHiddenLaunches.push({ planetId: p.id, shipDrop: drop });
      }
    }
  }

  return {
    visibleEnemyFleetsCount: visibleEnemyFleets.length,
    visibleEnemyFleetShips,
    enemyGrowth,
    radarPlanetsCount,
    totalEnemyPlanets,
    suspectedHiddenLaunches,
  };
}

export interface SpireTopology {
  blackHole?: { cx: number; cy: number; radius: number };
  asteroidBelt?: {
    cx: number;
    cy: number;
    radius: number;
    delayTurns: number;
    attritionRate: number;
    orbit?: {
      centerX: number;
      centerY: number;
      orbitRadius: number;
      angle: number;
      periodTurns: number;
    };
  };
  hyperspaceLanes: Array<{ fromId: number; toId: number }>;
  fogOfWar?: { sensorRadius: number; jammingClouds?: FogJammingCloud[] };
  fuelRange?: number;
  wormholeShiftPeriod?: number;
  dynamicSeed?: number;
}

export interface RoguelikeBattleState {
  game: GameState;
  stage: number;
  botId: string;
  relicIds: string[];
  wonders: PlanetWonder[];
  topology?: SpireTopology;
  mutator?: DailyMutator;
  energy: number;
  skillCooldowns: Record<SkillId, number>;
  events: string[];
  mercyStreak?: number;
  ngPlus?: number;
  darkMatterBoostTurns?: number;
  bountyPlanetIds?: number[];
  maxOrdersPerTurn?: number;
  planetShipCap?: number;
  solarFlarePeriod?: number;
  neutralAwakenPeriod?: number;
}

export function segmentIntersectsCircle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  r: number
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(x1 - cx, y1 - cy) <= r;
  }
  let t = ((cx - x1) * dx + (cy - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const closestX = x1 + t * dx;
  const closestY = y1 + t * dy;
  return Math.hypot(closestX - cx, closestY - cy) <= r;
}

export function isFleetVisibleToPlayer(
  fleet: Fleet,
  planets: readonly Planet[],
  allFleets: readonly Fleet[],
  player: PlayerId,
  sensorRadius: number,
  jammingClouds?: readonly FogJammingCloud[]
): boolean {
  if (fleet.owner === player) return true;
  const src = planets[fleet.sourceId];
  const dst = planets[fleet.destinationId];
  if (!src || !dst) return false;
  const progress = 1 - fleet.turnsRemaining / Math.max(1, fleet.totalTurns);
  const fx = src.x + (dst.x - src.x) * progress;
  const fy = src.y + (dst.y - src.y) * progress;
  const inCloud = isPointInJammingCloud(fx, fy, jammingClouds);
  const effectiveRadius = inCloud ? Math.min(sensorRadius, FOG_JAMMING_CLOSE_RANGE) : sensorRadius;

  for (const p of planets) {
    if (p.owner === player && Math.hypot(p.x - fx, p.y - fy) <= effectiveRadius) {
      return true;
    }
  }
  for (const f of allFleets) {
    if (f.owner !== player) continue;
    const fSrc = planets[f.sourceId];
    const fDst = planets[f.destinationId];
    if (!fSrc || !fDst) continue;
    const fProg = 1 - f.turnsRemaining / Math.max(1, f.totalTurns);
    const ox = fSrc.x + (fDst.x - fSrc.x) * fProg;
    const oy = fSrc.y + (fDst.y - fSrc.y) * fProg;
    if (Math.hypot(ox - fx, oy - fy) <= effectiveRadius) {
      return true;
    }
  }
  return false;
}

export function getSpireRouteInfo(
  state: Pick<RoguelikeBattleState, 'game' | 'topology'>,
  sourceId: number,
  destId: number
): { turns: number; blocked: boolean; outOfRange: boolean; asteroidHazard: boolean; hyperspace: boolean } {
  const src = state.game.planets[sourceId];
  const dst = state.game.planets[destId];
  if (!src || !dst || sourceId === destId) {
    return { turns: 0, blocked: false, outOfRange: false, asteroidHazard: false, hyperspace: false };
  }

  const topology = state.topology;
  let turns = planetDistance(src, dst);
  const blackHoleBlocked = Boolean(
    topology?.blackHole &&
      segmentIntersectsCircle(
        src.x,
        src.y,
        dst.x,
        dst.y,
        topology.blackHole.cx,
        topology.blackHole.cy,
        topology.blackHole.radius
      )
  );
  const hyperspace = Boolean(
    topology?.hyperspaceLanes.some(
      (l) =>
        (l.fromId === sourceId && l.toId === destId) ||
        (l.fromId === destId && l.toId === sourceId)
    )
  );
  const outOfRange = Boolean(
    topology?.fuelRange && !hyperspace && turns > topology.fuelRange
  );
  const blocked = blackHoleBlocked || outOfRange;
  const asteroidHazard = Boolean(
    !blocked &&
      topology?.asteroidBelt &&
      segmentIntersectsCircle(
        src.x,
        src.y,
        dst.x,
        dst.y,
        topology.asteroidBelt.cx,
        topology.asteroidBelt.cy,
        topology.asteroidBelt.radius
      )
  );

  if (hyperspace) {
    turns = Math.max(1, Math.ceil(turns / 2));
  }
  if (asteroidHazard && topology?.asteroidBelt) {
    turns += topology.asteroidBelt.delayTurns;
  }

  return { turns, blocked, outOfRange, asteroidHazard, hyperspace };
}

export function createSpireBotView(state: RoguelikeBattleState, player: PlayerId): BotGameView {
  const hasGrowthMutator = state.mutator?.id === 'growth-1.5';
  const hasFortress = state.wonders.some((w) => w.type === 'fortress');
  const fortressIds = hasFortress
    ? new Set(state.wonders.filter((w) => w.type === 'fortress').map((w) => w.planetId))
    : null;
  const gameForView =
    !hasGrowthMutator && !hasFortress
      ? state.game
      : {
          ...state.game,
          planets: state.game.planets.map((p) => {
            let effGrowth = p.growthRate + (fortressIds?.has(p.id) ? 1 : 0);
            if (hasGrowthMutator) {
              effGrowth = Math.ceil(effGrowth * 1.5);
            }
            return effGrowth === p.growthRate ? p : { ...p, growthRate: effGrowth };
          }),
        };
  const view = createTopologyBotView(gameForView, player, state.topology);
  const rules: BotGameRules = { ...(view.rules ?? {}) };
  let hasRules = Boolean(view.rules);
  if (state.bountyPlanetIds && state.bountyPlanetIds.length > 0) {
    rules.bountyPlanetIds = [...state.bountyPlanetIds];
    hasRules = true;
  }
  if (state.maxOrdersPerTurn !== undefined) {
    rules.maxOrdersPerTurn = state.maxOrdersPerTurn;
    hasRules = true;
  }
  if (state.planetShipCap !== undefined) {
    rules.planetShipCap = state.planetShipCap;
    hasRules = true;
  }
  if (state.solarFlarePeriod && state.solarFlarePeriod > 0) {
    rules.solarFlareInTurns = state.solarFlarePeriod - (state.game.turn % state.solarFlarePeriod);
    hasRules = true;
  }
  if (state.neutralAwakenPeriod && state.neutralAwakenPeriod > 0) {
    rules.neutralAwakenInTurns = state.neutralAwakenPeriod - (state.game.turn % state.neutralAwakenPeriod);
    hasRules = true;
  }
  return hasRules ? { ...view, rules } : view;
}

export function createTopologyBotView(
  state: GameState,
  player: PlayerId,
  topology?: SpireTopology
): BotGameView {
  const base = createBotView(state, player);
  if (!topology) return base;
  const fogRadius = topology.fogOfWar?.sensorRadius;
  const fogClouds = topology.fogOfWar?.jammingClouds;
  const visibleFleets =
    fogRadius !== undefined
      ? base.fleets.filter((f) => isFleetVisibleToPlayer(f, state.planets, state.fleets, player, fogRadius, fogClouds))
      : base.fleets;
  const visibleEnemyFleets =
    fogRadius !== undefined
      ? base.enemyFleets.filter((f) => isFleetVisibleToPlayer(f, state.planets, state.fleets, player, fogRadius, fogClouds))
      : base.enemyFleets;
  return {
    ...base,
    fleets: visibleFleets,
    enemyFleets: visibleEnemyFleets,
    distance(a: number, b: number) {
      const info = getSpireRouteInfo({ game: state, topology }, a, b);
      return info.blocked ? Infinity : info.turns;
    },
  };
}

function pickHyperspaceLanes(
  planets: readonly Planet[],
  pairCount: number,
  cx: number,
  cy: number,
  seed: number,
  blackHole?: { cx: number; cy: number; radius: number }
): Array<{ fromId: number; toId: number }> {
  if (pairCount <= 0) return [];
  const neutrals = planets.filter((p) => p.owner === 0);
  if (neutrals.length < 2) return [];

  const rng = createRng(seed ^ 0x7f4a7c15);
  const shuffled = [...neutrals];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const used = new Set<number>();
  const lanes: Array<{ fromId: number; toId: number }> = [];

  for (const a of shuffled) {
    if (lanes.length >= pairCount) break;
    if (used.has(a.id)) continue;

    // Prefer a partner near the opposite side of (cx, cy) that doesn't cross blackHole
    const targetX = 2 * cx - a.x;
    const targetY = 2 * cy - a.y;
    let bestB: Planet | undefined;
    let bestScore = Infinity;

    for (const b of neutrals) {
      if (b.id === a.id || used.has(b.id)) continue;
      if (
        blackHole &&
        segmentIntersectsCircle(a.x, a.y, b.x, b.y, blackHole.cx, blackHole.cy, blackHole.radius)
      ) {
        continue;
      }
      const dist = planetDistance(a, b);
      if (dist < 4) continue;
      const symErr = Math.hypot(b.x - targetX, b.y - targetY);
      if (symErr < bestScore) {
        bestScore = symErr;
        bestB = b;
      }
    }

    if (bestB) {
      used.add(a.id);
      used.add(bestB.id);
      lanes.push({ fromId: a.id, toId: bestB.id });
    }
  }

  return lanes;
}

export function createTopologyForMode(
  planets: readonly Planet[],
  mode: HazardMode,
  seed: number
): SpireTopology | undefined {
  if (mode === 'none') return undefined;
  if (planets.length === 0) return { hyperspaceLanes: [] };

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of planets) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const minDistFrom = (px: number, py: number) => {
    let best = Infinity;
    for (const p of planets) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < best) best = d;
    }
    return best;
  };

  const minDistToPlanet = minDistFrom(cx, cy);

  if (mode === 'fog') {
    const hyperspaceLanes = pickHyperspaceLanes(planets, 1, cx, cy, seed);
    return {
      fogOfWar: { sensorRadius: 9, jammingClouds: generateFogJammingClouds(planets, seed) },
      hyperspaceLanes,
    };
  }

  if (mode === 'asteroid') {
    let beltCx = cx;
    let beltCy = cy;
    let beltMinDist = minDistToPlanet;
    if (beltMinDist < 2.4) {
      const offsets: Array<[number, number]> = [
        [0, 3.6],
        [0, -3.6],
        [3.6, 0],
        [-3.6, 0],
        [2.8, 2.8],
        [-2.8, -2.8],
        [2.8, -2.8],
        [-2.8, 2.8],
      ];
      for (const [ox, oy] of offsets) {
        const d = minDistFrom(cx + ox, cy + oy);
        if (d > beltMinDist) {
          beltMinDist = d;
          beltCx = cx + ox;
          beltCy = cy + oy;
        }
      }
    }
    const radius = Math.max(2.0, Math.min(3.8, beltMinDist * 0.72));
    const hyperspaceLanes = pickHyperspaceLanes(planets, 1, cx, cy, seed);
    return {
      asteroidBelt: {
        cx: beltCx,
        cy: beltCy,
        radius,
        delayTurns: 2,
        attritionRate: 0.1,
      },
      hyperspaceLanes,
    };
  }

  // 'blackhole': safe central blackHole + 1-2 symmetric hyperspaceLanes pairs
  let bhCx = cx;
  let bhCy = cy;
  let bhMinDist = minDistToPlanet;
  if (bhMinDist < 2.25) {
    const offsets: Array<[number, number]> = [
      [0, 3.2],
      [0, -3.2],
      [3.2, 0],
      [-3.2, 0],
      [2.5, 2.5],
      [-2.5, -2.5],
    ];
    for (const [ox, oy] of offsets) {
      const d = minDistFrom(cx + ox, cy + oy);
      if (d > bhMinDist) {
        bhMinDist = d;
        bhCx = cx + ox;
        bhCy = cy + oy;
      }
    }
  }
  const bhRadius = Math.min(bhMinDist * 0.72, Math.max(1.6, Math.min(3.5, bhMinDist * 0.72)));
  const blackHole = { cx: bhCx, cy: bhCy, radius: bhRadius };
  const laneCount = seed % 2 === 0 ? 2 : 1;
  const hyperspaceLanes = pickHyperspaceLanes(planets, laneCount, cx, cy, seed, blackHole);

  return {
    blackHole,
    hyperspaceLanes,
  };
}

function buildStageTopology(
  stage: number,
  planets: readonly Planet[],
  seed: number
): SpireTopology {
  if (stage <= 10 || planets.length === 0) {
    return { hyperspaceLanes: [] };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of planets) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const minDistFrom = (px: number, py: number) => {
    let best = Infinity;
    for (const p of planets) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d < best) best = d;
    }
    return best;
  };

  const minDistToPlanet = minDistFrom(cx, cy);

  if (stage <= 15) {
    const radius = Math.max(1.8, Math.min(3.8, minDistToPlanet * 0.65));
    const laneCount = stage >= 13 ? 1 : 0;
    const hyperspaceLanes = pickHyperspaceLanes(planets, laneCount, cx, cy, seed);
    return {
      asteroidBelt: {
        cx,
        cy,
        radius,
        delayTurns: 2,
        attritionRate: 0.1,
      },
      hyperspaceLanes,
    };
  }

  // Act IV (stages 16-20): blackHole + 1-2 symmetric hyperspaceLanes
  let bhCx = cx;
  let bhCy = cy;
  let bhMinDist = minDistToPlanet;
  if (bhMinDist < 2.25) {
    const offsets: Array<[number, number]> = [
      [0, 3.2],
      [0, -3.2],
      [3.2, 0],
      [-3.2, 0],
      [2.5, 2.5],
      [-2.5, -2.5],
    ];
    for (const [ox, oy] of offsets) {
      const d = minDistFrom(cx + ox, cy + oy);
      if (d > bhMinDist) {
        bhMinDist = d;
        bhCx = cx + ox;
        bhCy = cy + oy;
      }
    }
  }
  const bhRadius = Math.min(bhMinDist * 0.72, Math.max(1.6, Math.min(3.5, bhMinDist * 0.72)));
  const blackHole = { cx: bhCx, cy: bhCy, radius: bhRadius };

  if (stage <= 20) {
    const laneCount = stage >= 18 ? 2 : 1;
    const hyperspaceLanes = pickHyperspaceLanes(planets, laneCount, cx, cy, seed, blackHole);
    return {
      blackHole,
      hyperspaceLanes,
    };
  }

  // Act V (stages 21-25): Fog of War, Fuel Range, Dynamic Orbiting Asteroid Storm & Shifting Wormholes
  let maxNearestDist = 0;
  for (const a of planets) {
    let best = Infinity;
    for (const b of planets) {
      if (a.id === b.id) continue;
      best = Math.min(best, planetDistance(a, b));
    }
    if (Number.isFinite(best)) {
      maxNearestDist = Math.max(maxNearestDist, best);
    }
  }
  const safeFuelRange = Math.max(9, maxNearestDist + 1);
  const useFog = stage === 21 || stage === 24 || stage === 25 || stage === 28 || stage === 30 || stage === 34 || stage === 35;
  const useFuel = (stage >= 22 && stage <= 25) || stage === 28 || stage === 30 || stage === 34;
  const useOrbit = stage === 23 || stage === 25 || stage === 29 || stage === 30 || stage === 35;
  const useBlackHole = stage === 24 || stage === 25 || stage === 27 || stage === 29 || stage === 30 || stage === 33 || stage === 35;
  const useWormholeShift = stage === 23 || stage === 24 || stage === 25 || stage === 29 || stage === 30 || stage === 35;
  const laneCount = stage >= 23 ? 2 : 1;

  const activeBlackHole = useBlackHole ? blackHole : undefined;
  const hyperspaceLanes = pickHyperspaceLanes(planets, laneCount, cx, cy, seed, activeBlackHole);

  const orbitRadius = Math.max(2.6, Math.min(4.8, (maxX - minX) * 0.22));
  const initAngle = ((seed % 360) * Math.PI) / 180;
  const useAsteroid = useOrbit || stage === 26 || stage === 32;
  const asteroidBelt = useAsteroid
    ? {
        cx: useOrbit ? cx + Math.cos(initAngle) * orbitRadius : cx,
        cy: useOrbit ? cy + Math.sin(initAngle) * orbitRadius : cy,
        radius: Math.max(1.8, Math.min(3.4, minDistToPlanet * 0.58)),
        delayTurns: 2,
        attritionRate: 0.1,
        ...(useOrbit
          ? {
              orbit: {
                centerX: cx,
                centerY: cy,
                orbitRadius,
                angle: initAngle,
                periodTurns: 10,
              },
            }
          : {}),
      }
    : undefined;

  return {
    blackHole: activeBlackHole,
    asteroidBelt,
    hyperspaceLanes,
    fogOfWar: useFog ? { sensorRadius: 9, jammingClouds: generateFogJammingClouds(planets, seed) } : undefined,
    fuelRange: useFuel ? safeFuelRange : undefined,
    wormholeShiftPeriod: useWormholeShift ? 20 : undefined,
    dynamicSeed: useWormholeShift ? seed : undefined,
  };
}

export function advanceTopologyForTurn(
  topology: SpireTopology | undefined,
  planets: readonly Planet[],
  nextTurn: number
): { topology: SpireTopology | undefined; events: string[] } {
  if (!topology || nextTurn <= 0) {
    return { topology, events: [] };
  }

  let nextTopology: SpireTopology | undefined;
  const events: string[] = [];

  if (topology.asteroidBelt?.orbit && nextTurn % topology.asteroidBelt.orbit.periodTurns === 0) {
    const orbit = topology.asteroidBelt.orbit;
    const nextAngle = orbit.angle + Math.PI / 3;
    nextTopology = {
      ...(nextTopology ?? topology),
      asteroidBelt: {
        ...topology.asteroidBelt,
        cx: orbit.centerX + Math.cos(nextAngle) * orbit.orbitRadius,
        cy: orbit.centerY + Math.sin(nextAngle) * orbit.orbitRadius,
        orbit: {
          ...orbit,
          angle: nextAngle,
        },
      },
    };
    events.push('🌀 陨石风暴发生公转漂移，航道危险区已移动！');
  }

  if (topology.wormholeShiftPeriod && topology.wormholeShiftPeriod > 0 && nextTurn % topology.wormholeShiftPeriod === 0 && planets.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of planets) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const laneCount = Math.max(1, topology.hyperspaceLanes.length);
    const nextLanes = pickHyperspaceLanes(
      planets,
      laneCount,
      cx,
      cy,
      (topology.dynamicSeed ?? 1) + nextTurn * 97,
      topology.blackHole
    );
    nextTopology = {
      ...(nextTopology ?? topology),
      hyperspaceLanes: nextLanes,
    };
    events.push('🌀 虫洞超空间航道已重新配对！');
  }

  return {
    topology: nextTopology ?? topology,
    events,
  };
}

export function assignWonders(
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
  dailyMutator?: DailyMutator,
  ngPlus = 0
): RoguelikeBattleState {
  const clampedStage = Math.max(1, Math.min(MAX_SPIRE_STAGE, stage));
  const stageDef = SPIRE_STAGES.find((s) => s.stage === clampedStage) ?? SPIRE_STAGES[0];
  const safeNgPlus = Math.max(0, Math.floor(ngPlus));
  const rawPlanets = stageDef.planetCount
    ? generateMegaGalaxyMap(seed, stageDef.planetCount, stageDef.coreGrowth ?? 8)
    : getMapByPreset(stageDef.preset, seed);
  const planets = stageDef.space3d ? assign3DElevation(rawPlanets, seed) : rawPlanets;

  const levels = getRelicLevels(relics);

  // Relic: vanguard-fleet (+40 / +75 / +115 ships on P1 starting homeworld)
  const vanguardLv = levels.get('vanguard-fleet') ?? 0;
  if (vanguardLv > 0) {
    const p1Home = planets.find((p) => p.owner === 1);
    if (p1Home) {
      p1Home.ships += getLevelValue(vanguardLv, [40, 75, 115]);
    }
  }

  // Relic: aegis-matrix (+15 / +30 / +50 starting ships on all owned P1 planets)
  const aegisLv = levels.get('aegis-matrix') ?? 0;
  if (aegisLv > 0) {
    const bonus = getLevelValue(aegisLv, [15, 30, 50]);
    for (const p of planets) {
      if (p.owner === 1) {
        p.ships += bonus;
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

  // P2 homeworld starting ships & stage-progressive transparent NG+ / Boss escalation
  const isBoss = !!stageDef.isBoss;
  const stageScale = 0.35 + 0.65 * ((clampedStage - 1) / Math.max(1, MAX_SPIRE_STAGE - 1));
  const p2Home = planets.find((p) => p.owner === 2);
  if (p2Home) {
    const baseShips = stageDef.enemyStartingShips;
    if (dailyMutator?.id === 'boss-headstart-50') {
      p2Home.ships += 50;
    } else if (isBoss) {
      p2Home.ships = Math.round(
        baseShips * (1 + (0.28 * safeNgPlus + 0.04 * safeNgPlus * safeNgPlus) * (0.65 + 0.65 * stageScale))
      );
    } else {
      p2Home.ships = Math.round(baseShips * (1 + 0.14 * safeNgPlus * stageScale));
    }
    const growthBonus = isBoss
      ? (stageDef.enemyHomeGrowthBonus ?? 0) + Math.min(14, Math.ceil(safeNgPlus * 1.4 * stageScale))
      : (stageDef.enemyHomeGrowthBonus ?? 0) + Math.min(6, Math.ceil(safeNgPlus * 0.6 * stageScale));
    if (growthBonus > 0) {
      p2Home.growthRate += growthBonus;
    }
    const neutralPool = planets
      .filter((p) => p.owner === 0)
      .sort((a, b) => Math.hypot(a.x - p2Home.x, a.y - p2Home.y) - Math.hypot(b.x - p2Home.x, b.y - p2Home.y));
    const targetColonies = isBoss
      ? Math.min(10, (stageDef.enemyExtraColonies ?? 0) + Math.ceil((safeNgPlus * (0.5 + 0.5 * stageScale)) / 1.4))
      : clampedStage < 11
        ? (stageDef.enemyExtraColonies ?? 0)
        : Math.min(4, (stageDef.enemyExtraColonies ?? 0) + Math.floor((safeNgPlus * stageScale + 0.35) / 1.8));
    const extraColonies = Math.max(0, Math.min(targetColonies, neutralPool.length - 2));
    if (extraColonies > 0) {
      const candidates = neutralPool.slice(0, extraColonies);
      for (const col of candidates) {
        col.owner = 2;
        if (isBoss) {
          col.ships = Math.round((90 + clampedStage * 3) * (1 + 0.32 * safeNgPlus * stageScale));
          col.growthRate = Math.max(5, col.growthRate + Math.min(8, Math.ceil(safeNgPlus * 0.9 * stageScale)));
        } else {
          col.ships = Math.round((65 + clampedStage * 2) * (1 + 0.14 * safeNgPlus * stageScale));
          col.growthRate = Math.max(3, col.growthRate + Math.min(4, Math.floor((safeNgPlus * stageScale + 1) / 2)));
        }
      }
    }
  }
  if (safeNgPlus >= 1) {
    for (const p of planets) {
      if (p.owner === 0) {
        p.ships = Math.round(p.ships * (1 + 0.05 * safeNgPlus * stageScale));
      }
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

  const botId = resolveStageBotId(stageDef, safeNgPlus, seed);

  const rawTopology = buildStageTopology(clampedStage, planets, seed);
  const radarLv = levels.get('deep-radar') ?? 0;
  const fuelLv = levels.get('fuel-extender') ?? 0;
  const topology: SpireTopology = {
    ...rawTopology,
    ...(rawTopology.fogOfWar && radarLv > 0
      ? {
          fogOfWar: {
            ...rawTopology.fogOfWar,
            sensorRadius: rawTopology.fogOfWar.sensorRadius + getLevelValue(radarLv, [3, 6, 10]),
          },
        }
      : {}),
    ...(rawTopology.fuelRange !== undefined && fuelLv > 0
      ? { fuelRange: rawTopology.fuelRange + getLevelValue(fuelLv, [2, 4, 6]) }
      : {}),
  };
  const capLv = levels.get('tactical-capacitor') ?? 0;
  const startEnergyBonus = getLevelValue(capLv, [20, 40, 60]) + getLevelValue(radarLv, [10, 20, 30]);

  let bountyPlanetIds: number[] | undefined;
  if (stageDef.bountyPlanets && stageDef.bountyPlanets > 0) {
    const neutrals = planets.filter((p) => p.owner === 0);
    if (neutrals.length > 0) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of planets) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      bountyPlanetIds = neutrals
        .sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))
        .slice(0, stageDef.bountyPlanets)
        .map((p) => p.id);
    }
  }

  return {
    game: createInitialState(planets, stageDef.maxTurns ?? DEFAULT_MAX_TURNS, {
      fleetIntercept: Boolean(stageDef.fleetIntercept),
      space3d: Boolean(stageDef.space3d),
    }),
    stage: stageDef.stage,
    botId,
    relicIds: [...relics],
    wonders,
    topology,
    mutator: dailyMutator,
    energy: Math.min(MAX_ENERGY, INITIAL_ENERGY + startEnergyBonus),
    skillCooldowns: {
      'warp-surge': 0,
      'emp-freeze': 0,
      mobilize: 0,
    },
    events: [],
    mercyStreak: 0,
    ngPlus: safeNgPlus,
    darkMatterBoostTurns: 0,
    ...(bountyPlanetIds ? { bountyPlanetIds } : {}),
    ...(stageDef.maxOrdersPerTurn !== undefined ? { maxOrdersPerTurn: stageDef.maxOrdersPerTurn } : {}),
    ...(stageDef.planetShipCap !== undefined ? { planetShipCap: stageDef.planetShipCap } : {}),
    ...(stageDef.solarFlarePeriod !== undefined ? { solarFlarePeriod: stageDef.solarFlarePeriod } : {}),
    ...(stageDef.neutralAwakenPeriod !== undefined ? { neutralAwakenPeriod: stageDef.neutralAwakenPeriod } : {}),
  };
}

export function getEffectiveSkillStats(
  battle: Pick<RoguelikeBattleState, 'relicIds'>,
  skillId: SkillId
): { cost: number; cooldown: number } {
  const skill = COMMANDER_SKILLS.find((s) => s.id === skillId);
  if (!skill) return { cost: 999, cooldown: 99 };
  const levels = getRelicLevels(battle.relicIds);
  const cmdTier = getSynergyTier(battle.relicIds, 'commander');
  const cdLv = levels.get('cooldown-overdrive') ?? 0;
  const empLv = levels.get('emp-amplifier') ?? 0;

  let cost = skill.cost;
  if (cmdTier === 2) cost -= 20;
  else if (cmdTier === 1) cost -= 10;
  if (skillId === 'emp-freeze' && empLv > 0) {
    cost -= getLevelValue(empLv, [10, 18, 25]);
  }
  cost = Math.max(15, cost);

  const cooldown = Math.max(2, skill.cooldown - cdLv);
  return { cost, cooldown };
}

export function applyCommanderSkill(
  battle: RoguelikeBattleState,
  skillId: SkillId
): RoguelikeBattleState {
  if (battle.game.winner !== null) return battle;
  const skill = COMMANDER_SKILLS.find((s) => s.id === skillId);
  if (!skill) return battle;
  const { cost, cooldown } = getEffectiveSkillStats(battle, skillId);
  if (battle.energy < cost) return battle;
  if (battle.skillCooldowns[skillId] > 0) return battle;

  const levels = getRelicLevels(battle.relicIds);
  const planets = clonePlanets(battle.game.planets);
  const fleets = cloneFleets(battle.game.fleets);
  const events = [...battle.events];

  if (skillId === 'warp-surge') {
    let count = 0;
    for (const f of fleets) {
      if (f.owner === 1) {
        f.turnsRemaining = Math.max(1, f.turnsRemaining - 1);
        count++;
      }
    }
    events.push(`指挥官技能【${skill.name}】：推进 ${count} 支我方舰队 1 回合`);
  } else if (skillId === 'emp-freeze') {
    const empLv = levels.get('emp-amplifier') ?? 0;
    const freezeCount = 3 + getLevelValue(empLv, [2, 4, 6]);
    const enemyFleets = fleets
      .filter((f) => f.owner === 2)
      .sort((a, b) => b.ships - a.ships)
      .slice(0, freezeCount);
    for (const f of enemyFleets) {
      f.turnsRemaining += 1;
    }
    events.push(`指挥官技能【${skill.name}】：冻结敌方主力 ${enemyFleets.length} 支舰队 1 回合`);
  } else if (skillId === 'mobilize') {
    const weakPlanets = planets
      .filter((p) => p.owner === 1)
      .sort((a, b) => a.ships - b.ships)
      .slice(0, 3);
    let totalGain = 0;
    for (const p of weakPlanets) {
      const gain = p.growthRate;
      p.ships += gain;
      totalGain += gain;
    }
    events.push(`指挥官技能【${skill.name}】：支援 ${weakPlanets.length} 颗薄弱星球 +${totalGain} 战舰`);
  }

  // Relic: war-drum (reinforce all P1 planets on any skill cast)
  const drumLv = levels.get('war-drum') ?? 0;
  if (drumLv > 0) {
    const bonus = getLevelValue(drumLv, [2, 4, 7]);
    let affected = 0;
    for (const p of planets) {
      if (p.owner === 1) {
        p.ships += bonus;
        affected++;
      }
    }
    if (affected > 0) {
      events.push(`星海战鼓：${affected} 颗我方星球各增援 +${bonus} 战舰`);
    }
  }

  const darkMatterLv = levels.get('dark-matter-core') ?? 0;
  const nextDarkMatterTurns =
    darkMatterLv > 0 ? Math.max(1, battle.darkMatterBoostTurns ?? 0) : (battle.darkMatterBoostTurns ?? 0);
  if (darkMatterLv > 0) {
    events.push(`暗物质反应堆：下回合我方进攻获得 +${getLevelValue(darkMatterLv, [18, 32, 50])}% 攻击力`);
  }

  return {
    ...battle,
    game: {
      ...battle.game,
      planets,
      fleets,
    },
    energy: battle.energy - cost,
    skillCooldowns: {
      ...battle.skillCooldowns,
      [skillId]: cooldown,
    },
    events,
    darkMatterBoostTurns: nextDarkMatterTurns,
  };
}

function applyRoguelikeOrders(
  planets: Planet[],
  fleets: Fleet[],
  orders: readonly Order[],
  player: PlayerId,
  nextFleetIdRef: { value: number },
  relicLevels: Map<string, number>,
  synergyTiers: Record<RelicArchetype, 0 | 1 | 2>,
  wonderByPlanet: Map<number, PlanetWonder>,
  topology?: SpireTopology,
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

    const routeInfo = getSpireRouteInfo(
      { game: { planets } as GameState, topology },
      src.id,
      dst.id
    );
    if (routeInfo.blocked) continue;

    const srcShipsBefore = src.ships;
    src.ships -= ships;
    let launchedShips = ships;
    let dist = planetDistance(src, dst);

    const wonder = wonderByPlanet.get(src.id);
    if (wonder?.type === 'warp-gate') {
      dist = Math.max(1, Math.ceil(dist / 2));
    }

    if (routeInfo.hyperspace) {
      dist = Math.max(1, Math.ceil(dist / 2));
    }

    if (mutator?.id === 'hyper-universe') {
      dist = Math.max(1, Math.ceil(dist * 0.67));
    }

    if (player === 1) {
      const slipLv = relicLevels.get('slipstream-drive') ?? 0;
      if (slipLv > 0 && dist >= 5) {
        dist = Math.max(1, dist - slipLv);
      }

      const fuelLv = relicLevels.get('fuel-extender') ?? 0;
      if (fuelLv > 0 && topology?.fuelRange === undefined && dist >= 6) {
        dist = Math.max(1, dist - getLevelValue(fuelLv, [1, 1, 2]));
      }

      const warpLv = relicLevels.get('warp-core') ?? 0;
      if (warpLv > 0) {
        dist = Math.max(1, dist - warpLv);
      }

      if (synergyTiers.warp === 2 && dist >= 3) {
        dist = Math.max(1, dist - 1);
      }

      if (synergyTiers.navigator === 2 && dst.owner === 1) {
        dist = Math.max(1, dist - 1);
      }

      const rushLv = relicLevels.get('zerg-rush-core') ?? 0;
      if (rushLv > 0 && srcShipsBefore > 0) {
        const threshold = rushLv >= 2 ? 0.5 : 0.6;
        if (ships / srcShipsBefore >= threshold) {
          dist = Math.max(1, dist - (rushLv >= 3 ? 2 : 1));
        }
      }
    }

    if (player === 2 && dst.owner === 1) {
      const phaseLv = relicLevels.get('phase-disruptor') ?? 0;
      if (phaseLv > 0) {
        dist += phaseLv;
      }
    }

    if (routeInfo.asteroidHazard && topology?.asteroidBelt) {
      let delay = topology.asteroidBelt.delayTurns;
      let attrition = topology.asteroidBelt.attritionRate;
      if (player === 1) {
        const shieldLv = relicLevels.get('asteroid-shield') ?? 0;
        if (shieldLv > 0) {
          const reduction = getLevelValue(shieldLv, [0.4, 0.7, 1.0]);
          attrition = attrition * Math.max(0, 1 - reduction);
          if (shieldLv >= 3) delay = Math.max(0, delay - 1);
        }
        if (synergyTiers.navigator === 2) delay = Math.max(0, delay - 2);
        else if (synergyTiers.navigator === 1) delay = Math.max(0, delay - 1);
      }
      dist += delay;
      launchedShips = Math.max(1, Math.floor(launchedShips * (1 - attrition)));
    }

    fleets.push({
      id: nextFleetIdRef.value++,
      owner: player,
      ships: launchedShips,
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

  const relicLevels = getRelicLevels(battle.relicIds);
  const synergyTiers: Record<RelicArchetype, 0 | 1 | 2> = {
    warp: getSynergyTier(battle.relicIds, 'warp'),
    economy: getSynergyTier(battle.relicIds, 'economy'),
    fortress: getSynergyTier(battle.relicIds, 'fortress'),
    sniper: getSynergyTier(battle.relicIds, 'sniper'),
    navigator: getSynergyTier(battle.relicIds, 'navigator'),
    commander: getSynergyTier(battle.relicIds, 'commander'),
    swarm: getSynergyTier(battle.relicIds, 'swarm'),
    singularity: getSynergyTier(battle.relicIds, 'singularity'),
  };
  const planets = clonePlanets(battle.game.planets);
  let fleets = cloneFleets(battle.game.fleets);
  const wonders = battle.wonders.map((w) => ({ ...w }));
  const wonderByPlanet = new Map<number, PlanetWonder>();
  for (const w of wonders) {
    wonderByPlanet.set(w.planetId, w);
  }
  const nextFleetIdRef = { value: battle.game.nextFleetId };
  const events: string[] = [];
  let bonusEnergyFromEvents = 0;
  let nextBountyIds = battle.bountyPlanetIds ? [...battle.bountyPlanetIds] : undefined;

  // 1. Departure (Act VII order bandwidth cap)
  const effectiveP1Orders =
    battle.maxOrdersPerTurn !== undefined ? p1Orders.slice(0, battle.maxOrdersPerTurn) : p1Orders;
  if (battle.maxOrdersPerTurn !== undefined && p1Orders.length > battle.maxOrdersPerTurn) {
    events.push(`📡 电磁静默：已截断超出的 ${p1Orders.length - battle.maxOrdersPerTurn} 条指令（上限 ${battle.maxOrdersPerTurn}/回合）`);
  }
  applyRoguelikeOrders(planets, fleets, effectiveP1Orders, 1, nextFleetIdRef, relicLevels, synergyTiers, wonderByPlanet, battle.topology, battle.mutator);
  applyRoguelikeOrders(planets, fleets, p2Orders, 2, nextFleetIdRef, relicLevels, synergyTiers, wonderByPlanet, battle.topology, battle.mutator);

  // 2. Advancement
  const overclockLv = relicLevels.get('overclock-forge') ?? 0;
  const hiveLv = relicLevels.get('hive-spawner') ?? 0;
  const novaLv = relicLevels.get('nova-harvest') ?? 0;
  const entropyLv = relicLevels.get('entropy-field') ?? 0;
  const hasTopologyHazard = Boolean(
    battle.topology?.blackHole || battle.topology?.asteroidBelt || battle.topology?.fogOfWar
  );
  let bestP1GrowthPlanet: Planet | null = null;
  let p1PlanetCountPre = 0;
  let p2PlanetCountPre = 0;
  for (const p of planets) {
    if (p.owner === 1) p1PlanetCountPre++;
    else if (p.owner === 2) p2PlanetCountPre++;
    if (p.owner !== 0) {
      if (battle.planetShipCap !== undefined && p.ships >= battle.planetShipCap) {
        continue;
      }
      let growth = p.growthRate;
      const wonder = wonderByPlanet.get(p.id);
      if (wonder?.type === 'fortress') {
        growth += 1;
      }
      if (battle.mutator?.id === 'growth-1.5') {
        growth = Math.ceil(growth * 1.5);
      }
      if (p.owner === 1 && overclockLv > 0 && p.growthRate >= 4) {
        growth += overclockLv;
      }
      if (p.owner === 1 && novaLv > 0 && (hasTopologyHazard || (battle.game.turn + 1) % 2 === 0)) {
        growth += novaLv;
      }
      if (p.owner === 1 && (!bestP1GrowthPlanet || p.growthRate > bestP1GrowthPlanet.growthRate)) {
        bestP1GrowthPlanet = p;
      }
      p.ships += growth;
    }
  }
  if (synergyTiers.economy >= 1 && bestP1GrowthPlanet) {
    bestP1GrowthPlanet.ships += 1;
  }
  if (synergyTiers.economy === 2 && (battle.game.turn + 1) % 2 === 1) {
    for (const p of planets) {
      if (p.owner === 1) p.ships += 1;
    }
  }
  if (hiveLv > 0 && p1PlanetCountPre >= 5) {
    const bonus = getLevelValue(hiveLv, [2, 4, 7]);
    const weakP1 = planets
      .filter((p) => p.owner === 1)
      .sort((a, b) => a.ships - b.ships)
      .slice(0, 2);
    for (const p of weakP1) p.ships += bonus;
  }
  if (synergyTiers.swarm >= 1 && p1PlanetCountPre > p2PlanetCountPre && bestP1GrowthPlanet) {
    const cap = synergyTiers.swarm === 2 ? 8 : 4;
    bestP1GrowthPlanet.ships += Math.min(cap, p1PlanetCountPre - p2PlanetCountPre);
  }
  if (entropyLv > 0 && (battle.game.turn + 1) % 3 === 0) {
    const drain = getLevelValue(entropyLv, [2, 4, 7]);
    for (const p of planets) {
      if (p.owner === 2 && p.ships > 1) {
        p.ships = Math.max(1, p.ships - drain);
      }
    }
  }
  if (synergyTiers.singularity >= 1) {
    const strongestP2 = planets
      .filter((p) => p.owner === 2 && p.ships > 1)
      .sort((a, b) => b.ships - a.ships)[0];
    if (strongestP2) {
      const loss = synergyTiers.singularity === 2 ? 7 : 3;
      strongestP2.ships = Math.max(1, strongestP2.ships - loss);
    }
  }
  for (const f of fleets) {
    f.turnsRemaining -= 1;
  }

  let interceptEvents: InterceptEvent[] = [];
  if (battle.game.fleetIntercept) {
    const intercepted = resolveHeadOnInterceptions(fleets, planets);
    fleets = intercepted.fleets;
    interceptEvents = intercepted.events;
    for (const ev of interceptEvents) {
      events.push(`💥 空中截击！双军在航道中段互毁 ${ev.destroyed} 舰`);
    }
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

  const warpImpactLv = relicLevels.get('warp-impact') ?? 0;
  const armorPiercerLv = relicLevels.get('armor-piercer') ?? 0;
  const executionerLv = relicLevels.get('executioner-core') ?? 0;
  const opticsLv = relicLevels.get('long-range-optics') ?? 0;
  const bastionLv = relicLevels.get('bastion-plating') ?? 0;
  const thornsLv = relicLevels.get('thorns-grid') ?? 0;
  const relayLv = relicLevels.get('relay-booster') ?? 0;
  const refundLv = relicLevels.get('colony-refund') ?? 0;
  const extractorLv = relicLevels.get('mineral-extractors') ?? 0;
  const counterLv = relicLevels.get('counter-protocol') ?? 0;
  const fissionLv = relicLevels.get('split-fission') ?? 0;
  const overwhelmLv = relicLevels.get('overwhelm-aura') ?? 0;
  const siphonLv = relicLevels.get('gravity-siphon') ?? 0;
  const darkMatterLv = relicLevels.get('dark-matter-core') ?? 0;
  const darkMatterActive = (battle.darkMatterBoostTurns ?? 0) > 0 && darkMatterLv > 0;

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

    // Relic: split-fission (P1 fleets with >= 15 ships gain +2/+4/+7 bonus on arrival)
    if (fissionLv > 0) {
      const fissionBonus = getLevelValue(fissionLv, [2, 4, 7]);
      let extra = 0;
      for (const f of arriving) {
        if (f.owner === 1 && f.ships >= 15) extra += fissionBonus;
      }
      if (extra > 0) {
        rawForces[1] += extra;
        p1Arrived += extra;
      }
    }

    // Relic: relay-booster (+10% / +20% / +30% bonus ships on friendly reinforcement arrivals)
    if (prevOwner === 1 && p1Arrived > 0 && relayLv > 0) {
      const pct = getLevelValue(relayLv, [0.1, 0.2, 0.3]);
      const bonus = Math.max(relayLv, Math.floor(p1Arrived * pct));
      rawForces[1] += bonus;
      p1Arrived += bonus;
    }

    // Apply relic & wonder combat modifiers
    let p1AtkMult = 1;
    if (p1Arrived > 0 && prevOwner !== 1) {
      if (warpImpactLv > 0) p1AtkMult += getLevelValue(warpImpactLv, [0.15, 0.28, 0.42]);
      if (prevOwner === 0 && armorPiercerLv > 0) p1AtkMult += getLevelValue(armorPiercerLv, [0.25, 0.45, 0.7]);
      if (prevOwner === 2 && executionerLv > 0) p1AtkMult += getLevelValue(executionerLv, [0.2, 0.35, 0.55]);
      if (prevOwner === 2 && synergyTiers.warp >= 1) {
        p1AtkMult += synergyTiers.warp === 2 ? 0.16 : 0.08;
      }
      if (opticsLv > 0 && p1LongRangeArrived > 0) {
        p1AtkMult += getLevelValue(opticsLv, [0.2, 0.35, 0.55]) * (p1LongRangeArrived / p1Arrived);
      }
      if (overwhelmLv > 0 && p1PlanetCountPre > p2PlanetCountPre) {
        p1AtkMult += getLevelValue(overwhelmLv, [0.12, 0.22, 0.35]);
      }
      if (darkMatterActive) {
        p1AtkMult += getLevelValue(darkMatterLv, [0.18, 0.32, 0.5]);
      }
    }

    let p1DefMult = 1;
    if (prevOwner === 1 && p2Arrived > 0) {
      if (bastionLv > 0) p1DefMult += getLevelValue(bastionLv, [0.25, 0.45, 0.7]);
      if (synergyTiers.fortress >= 1) {
        p1DefMult += synergyTiers.fortress === 2 ? 0.22 : 0.1;
      }
      if (wonder?.type === 'fortress') p1DefMult += 0.25;
    }

    let p2AtkMult = 1;
    if (prevOwner === 1 && p2Arrived > 0 && thornsLv > 0) {
      p2AtkMult *= 1 - getLevelValue(thornsLv, [0.15, 0.26, 0.38]);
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

    // Post-combat relic & synergy triggers
    if (prevOwner === 0 && planet.owner === 1 && refundLv > 0) {
      const refund = getLevelValue(refundLv, [12, 22, 35]);
      planet.ships += refund;
      events.push(`殖民返还：星球 #${planet.id} 获得 +${refund} 战舰`);
    }

    if (prevOwner === 0 && planet.owner === 1 && extractorLv > 0) {
      planet.growthRate += extractorLv;
      events.push(`深度采矿机：星球 #${planet.id} 产能永久 +${extractorLv}`);
    }

    if (prevOwner === 2 && planet.owner === 1 && synergyTiers.sniper >= 1) {
      const refund = synergyTiers.sniper === 2 ? 18 : 8;
      planet.ships += refund;
      if (synergyTiers.sniper === 2) bonusEnergyFromEvents += 10;
      events.push(`狙击羁绊：攻占敌星 #${planet.id} 返还 +${refund} 战舰`);
    }

    if (prevOwner === 1 && p2Arrived > 0 && planet.owner === 1 && counterLv > 0) {
      const reward = getLevelValue(counterLv, [15, 28, 45]);
      planet.ships += reward;
      events.push(`反击协议：星球 #${planet.id} 击退敌军，获得 +${reward} 战舰`);
    }
    if (prevOwner === 1 && p2Arrived > 0 && planet.owner === 1 && synergyTiers.fortress === 2) {
      bonusEnergyFromEvents += 5;
    }

    if (prevOwner === 2 && planet.owner === 1 && siphonLv > 0) {
      const strongestEnemy = planets
        .filter((p) => p.owner === 2 && p.id !== planet.id && p.ships > 1)
        .sort((a, b) => b.ships - a.ships)[0];
      if (strongestEnemy) {
        const pct = getLevelValue(siphonLv, [0.05, 0.09, 0.14]);
        const stolen = Math.min(strongestEnemy.ships - 1, Math.max(3, Math.floor(strongestEnemy.ships * pct)));
        strongestEnemy.ships -= stolen;
        planet.ships += stolen;
        events.push(`引力虹吸：从敌星 #${strongestEnemy.id} 虹吸 ${stolen} 战舰`);
      }
    }

    if (prevOwner !== 1 && planet.owner === 1 && synergyTiers.swarm === 2) {
      const nearestAlly = planets
        .filter((p) => p.owner === 1 && p.id !== planet.id)
        .sort((a, b) => Math.hypot(a.x - planet.x, a.y - planet.y) - Math.hypot(b.x - planet.x, b.y - planet.y))[0];
      if (nearestAlly) {
        nearestAlly.ships += 6;
      }
    }

    // Act VII: Golden Bounty Planet capture
    if (nextBountyIds && prevOwner === 0 && (planet.owner === 1 || planet.owner === 2)) {
      const bIdx = nextBountyIds.indexOf(planet.id);
      if (bIdx >= 0) {
        nextBountyIds.splice(bIdx, 1);
        const captor = planet.owner;
        for (const p of planets) {
          if (p.owner === captor) {
            p.ships += Math.max(5, Math.floor(p.ships * 0.15));
          }
        }
        if (captor === 1) {
          bonusEnergyFromEvents += 40;
          events.push(`🏆 抢下赏金星 #${planet.id}！全军增援 +15% 并恢复 +40 能量`);
        } else {
          events.push(`⚠️ 敌军夺取赏金星 #${planet.id}，敌方全军增援 +15%！`);
        }
      }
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
  const bankLv = relicLevels.get('stellar-bank') ?? 0;
  const energyGain =
    ENERGY_PER_TURN +
    getLevelValue(bankLv, [4, 7, 10]) +
    (synergyTiers.commander === 2 ? 3 : 0) +
    (synergyTiers.singularity === 2 ? 3 : 0) +
    bonusEnergyFromEvents;
  const nextEnergy = Math.min(MAX_ENERGY, battle.energy + energyGain);
  const nextCooldowns: Record<SkillId, number> = {
    'warp-surge': Math.max(0, battle.skillCooldowns['warp-surge'] - 1),
    'emp-freeze': Math.max(0, battle.skillCooldowns['emp-freeze'] - 1),
    mobilize: Math.max(0, battle.skillCooldowns.mobilize - 1),
  };

  // 6. Endgame check & dynamic topology/law progression
  const nextTurn = battle.game.turn + 1;
  if (battle.solarFlarePeriod && battle.solarFlarePeriod > 0 && nextTurn % battle.solarFlarePeriod === 0) {
    const targets = planets
      .filter((p) => p.owner !== 0 && p.ships > 1)
      .sort((a, b) => b.ships - a.ships)
      .slice(0, 2);
    for (const p of targets) {
      p.ships = Math.max(1, Math.floor(p.ships * 0.85));
    }
    if (targets.length > 0) {
      events.push(`☀️ 太阳耀斑爆发！星球 ${targets.map((p) => `#${p.id}`).join('、')} 损兵 15%`);
    }
  }
  if (battle.neutralAwakenPeriod && battle.neutralAwakenPeriod > 0 && nextTurn % battle.neutralAwakenPeriod === 0) {
    let awakened = 0;
    for (const p of planets) {
      if (p.owner === 0) {
        p.ships += 5;
        awakened++;
      }
    }
    if (awakened > 0) {
      events.push(`🛡️ 边境中立星苏醒：${awakened} 颗未占领中立星各增援 +5 守军`);
    }
  }
  const { topology: nextTopology, events: topoEvents } = advanceTopologyForTurn(battle.topology, planets, nextTurn);
  if (topoEvents.length > 0) {
    events.push(...topoEvents);
  }
  const stats = computeStats(planets, remainingFleets);

  let winner: MatchWinner = null;
  let nextMercy = battle.mercyStreak ?? 0;
  if (stats.p1Ships === 0 && stats.p2Ships === 0) {
    winner = 'draw';
  } else if (stats.p1Ships === 0) {
    winner = 2;
  } else if (stats.p2Ships === 0) {
    winner = 1;
  } else {
    const p1Dominant =
      stats.p2Ships > 0 &&
      stats.p1Ships >= stats.p2Ships * 5 &&
      planets.length > 0 &&
      stats.p1Planets / planets.length >= 0.8;
    nextMercy = p1Dominant ? nextMercy + 1 : 0;
    if (nextMercy >= 5) {
      winner = 1;
      events.push('🏳️ 敌军全线溃散！达成压倒性优势，提前获胜！');
    } else if (nextTurn >= battle.game.maxTurns) {
      if (stats.p1Ships > stats.p2Ships) winner = 1;
      else if (stats.p2Ships > stats.p1Ships) winner = 2;
      else winner = 'draw';
    }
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
      ...(battle.game.fleetIntercept ? { fleetIntercept: true } : {}),
      ...(battle.game.space3d ? { space3d: true } : {}),
      ...(interceptEvents.length > 0 ? { interceptEvents } : {}),
    },
    topology: nextTopology,
    wonders,
    energy: nextEnergy,
    skillCooldowns: nextCooldowns,
    events,
    mercyStreak: nextMercy,
    darkMatterBoostTurns: Math.max(0, (battle.darkMatterBoostTurns ?? 0) - 1),
    ...(nextBountyIds !== undefined ? { bountyPlanetIds: nextBountyIds } : {}),
  };
}

export const stepSpireTurn = stepRoguelikeTurn;

const EMPTY_RELIC_LEVELS = new Map<string, number>();
const EMPTY_SYNERGY_TIERS: Record<RelicArchetype, 0 | 1 | 2> = {
  warp: 0,
  economy: 0,
  fortress: 0,
  sniper: 0,
  navigator: 0,
  commander: 0,
  swarm: 0,
  singularity: 0,
};
const EMPTY_WONDER_MAP = new Map<number, PlanetWonder>();

export function stepTurnWithTopology(
  state: GameState,
  p1Orders: readonly Order[],
  p2Orders: readonly Order[],
  topology?: SpireTopology
): GameState {
  if (!topology) {
    return stepTurn(state, p1Orders, p2Orders);
  }
  if (state.winner !== null) {
    return state;
  }

  const planets = clonePlanets(state.planets);
  let fleets = cloneFleets(state.fleets);
  const nextFleetIdRef = { value: state.nextFleetId };

  // 1. Departure (filters blocked orders, applies hyperspace half-time and asteroid delay/attrition)
  applyRoguelikeOrders(planets, fleets, p1Orders, 1, nextFleetIdRef, EMPTY_RELIC_LEVELS, EMPTY_SYNERGY_TIERS, EMPTY_WONDER_MAP, topology);
  applyRoguelikeOrders(planets, fleets, p2Orders, 2, nextFleetIdRef, EMPTY_RELIC_LEVELS, EMPTY_SYNERGY_TIERS, EMPTY_WONDER_MAP, topology);

  // 2. Advancement
  for (const p of planets) {
    if (p.owner !== 0) {
      p.ships += p.growthRate;
    }
  }
  for (const f of fleets) {
    f.turnsRemaining -= 1;
  }

  let interceptEvents: InterceptEvent[] = [];
  if (state.fleetIntercept) {
    const intercepted = resolveHeadOnInterceptions(fleets, planets);
    fleets = intercepted.fleets;
    interceptEvents = intercepted.events;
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

    const forces: Record<Owner, number> = { 0: 0, 1: 0, 2: 0 };
    forces[planet.owner] += planet.ships;
    for (const f of arriving) {
      forces[f.owner] += f.ships;
    }

    const entries: Array<{ owner: Owner; ships: number }> = [
      { owner: 0 as Owner, ships: forces[0] },
      { owner: 1 as Owner, ships: forces[1] },
      { owner: 2 as Owner, ships: forces[2] },
    ]
      .filter((e) => e.ships > 0)
      .sort((a, b) => b.ships - a.ships);

    if (entries.length === 0) {
      planet.ships = 0;
    } else if (entries.length === 1) {
      planet.owner = entries[0].owner;
      planet.ships = entries[0].ships;
    } else if (entries[0].ships === entries[1].ships) {
      planet.ships = 0;
    } else {
      planet.owner = entries[0].owner;
      planet.ships = entries[0].ships - entries[1].ships;
    }
  }

  // 4. Endgame check
  const nextTurn = state.turn + 1;
  const stats = computeStats(planets, remainingFleets);

  let winner: MatchWinner = null;
  if (stats.p1Ships === 0 && stats.p2Ships === 0) {
    winner = 'draw';
  } else if (stats.p1Ships === 0) {
    winner = 2;
  } else if (stats.p2Ships === 0) {
    winner = 1;
  } else if (nextTurn >= state.maxTurns) {
    if (stats.p1Ships > stats.p2Ships) winner = 1;
    else if (stats.p2Ships > stats.p1Ships) winner = 2;
    else winner = 'draw';
  }

  return {
    turn: nextTurn,
    maxTurns: state.maxTurns,
    planets,
    fleets: remainingFleets,
    nextFleetId: nextFleetIdRef.value,
    winner,
    ...(state.fleetIntercept ? { fleetIntercept: true } : {}),
    ...(state.space3d ? { space3d: true } : {}),
    ...(interceptEvents.length > 0 ? { interceptEvents } : {}),
  };
}
