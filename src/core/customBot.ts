import type { Bot, BotGameView, Order, Planet } from './types';
import type { UploadedScript } from '../utils/workerApi';

export interface StrategyConfig {
  aggression: number; // 0..1: preference for attacking enemy planets
  expansion: number; // 0..1: preference for capturing neutral planets
  defense: number; // 0..1: reserve garrison & reinforce threatened allies
  sniping: number; // 0..1: opportunistic sniping of recently contested/weak targets
  frontline: number; // 0..1: forward-deploying rear ships toward frontline planets
  sendRatio: number; // 0.25..0.95: fraction of safe surplus willing to send per order
}

export interface StrategyPreset {
  id: string;
  name: string;
  description: string;
  config: StrategyConfig;
}

export const STRATEGY_PRESETS: StrategyPreset[] = [
  {
    id: 'blitz-rush',
    name: '闪电快攻',
    description: '高侵略性、高出兵比例，前期全力抢占并压制敌方核心星系。',
    config: {
      aggression: 0.92,
      expansion: 0.55,
      defense: 0.2,
      sniping: 0.75,
      frontline: 0.8,
      sendRatio: 0.85,
    },
  },
  {
    id: 'mining-tycoon',
    name: '矿业大亨',
    description: '优先扩张高产中立星球，稳扎稳打积累产能优势后碾压对手。',
    config: {
      aggression: 0.35,
      expansion: 0.95,
      defense: 0.65,
      sniping: 0.4,
      frontline: 0.6,
      sendRatio: 0.6,
    },
  },
  {
    id: 'iron-bastion',
    name: '铁桶防反',
    description: '重兵驻防与前线增援，等待敌军消耗殆尽后发起精准反击。',
    config: {
      aggression: 0.45,
      expansion: 0.5,
      defense: 0.95,
      sniping: 0.65,
      frontline: 0.85,
      sendRatio: 0.48,
    },
  },
  {
    id: 'ghost-sniper',
    name: '幽灵狙击',
    description: '紧盯交战残血与低防目标，以最小代价摘取关键星球果实。',
    config: {
      aggression: 0.65,
      expansion: 0.6,
      defense: 0.45,
      sniping: 0.96,
      frontline: 0.7,
      sendRatio: 0.7,
    },
  },
  {
    id: 'balanced-star',
    name: '星海均衡',
    description: '攻防兼备的全面型指挥官，根据战场局势动态调整扩张与进攻节奏。',
    config: {
      aggression: 0.68,
      expansion: 0.72,
      defense: 0.6,
      sniping: 0.65,
      frontline: 0.72,
      sendRatio: 0.65,
    },
  },
];

const SCI_FI_PREFIXES = [
  '量子',
  '脉冲',
  '暗物质',
  '超新星',
  '零点',
  '引力波',
  '星环',
  '曲率',
  '反物质',
  '光子',
];

const SCI_FI_SUFFIXES = [
  '猎手',
  '执政官',
  '收割者',
  '先驱',
  '矩阵',
  '铁骑',
  '幽灵',
  '统帅',
  '核心',
  '蜂群',
];

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export const STRATEGY_WEIGHT_KEYS = [
  'aggression',
  'expansion',
  'defense',
  'sniping',
  'frontline',
] as const;

export const STRATEGY_BUDGET = 3.4; // 340 tactical attribute points across the 5 core attributes

export function enforceStrategyBudget(
  rawCfg: StrategyConfig,
  changedKey?: (typeof STRATEGY_WEIGHT_KEYS)[number]
): StrategyConfig {
  const cfg: StrategyConfig = {
    aggression: Math.round(clamp(rawCfg.aggression, 0, 1) * 100) / 100,
    expansion: Math.round(clamp(rawCfg.expansion, 0, 1) * 100) / 100,
    defense: Math.round(clamp(rawCfg.defense, 0, 1) * 100) / 100,
    sniping: Math.round(clamp(rawCfg.sniping, 0, 1) * 100) / 100,
    frontline: Math.round(clamp(rawCfg.frontline, 0, 1) * 100) / 100,
    sendRatio: Math.round(clamp(rawCfg.sendRatio, 0.25, 0.95) * 100) / 100,
  };

  const sum = STRATEGY_WEIGHT_KEYS.reduce((acc, k) => acc + cfg[k], 0);
  if (sum <= STRATEGY_BUDGET + 1e-6) {
    return cfg;
  }

  if (changedKey) {
    const othersSum = sum - cfg[changedKey];
    cfg[changedKey] = Math.round(clamp(STRATEGY_BUDGET - othersSum, 0, 1) * 100) / 100;
    return cfg;
  }

  const scale = STRATEGY_BUDGET / sum;
  for (const k of STRATEGY_WEIGHT_KEYS) {
    cfg[k] = Math.round(clamp(cfg[k] * scale, 0, 1) * 100) / 100;
  }
  let adjustedSum = STRATEGY_WEIGHT_KEYS.reduce((acc, k) => acc + cfg[k], 0);
  if (adjustedSum > STRATEGY_BUDGET + 1e-6) {
    const excess = Math.round((adjustedSum - STRATEGY_BUDGET) * 100) / 100;
    const largest = [...STRATEGY_WEIGHT_KEYS].sort((a, b) => cfg[b] - cfg[a])[0];
    cfg[largest] = Math.round(clamp(cfg[largest] - excess, 0, 1) * 100) / 100;
  }
  return cfg;
}

export function normalizeStrategyConfig(raw: Partial<StrategyConfig>): StrategyConfig {
  return enforceStrategyBudget({
    aggression: clamp(raw.aggression ?? 0.6, 0, 1),
    expansion: clamp(raw.expansion ?? 0.6, 0, 1),
    defense: clamp(raw.defense ?? 0.5, 0, 1),
    sniping: clamp(raw.sniping ?? 0.5, 0, 1),
    frontline: clamp(raw.frontline ?? 0.6, 0, 1),
    sendRatio: clamp(raw.sendRatio ?? 0.65, 0.25, 0.95),
  });
}

export function rollRandomStrategy(): {
  name: string;
  description: string;
  config: StrategyConfig;
} {
  const prefix = SCI_FI_PREFIXES[Math.floor(Math.random() * SCI_FI_PREFIXES.length)];
  const suffix = SCI_FI_SUFFIXES[Math.floor(Math.random() * SCI_FI_SUFFIXES.length)];
  const rand = (min: number, max: number) =>
    Math.round((min + Math.random() * (max - min)) * 100) / 100;

  let aggression = rand(0.2, 0.72);
  let expansion = rand(0.2, 0.72);
  let defense = rand(0.2, 0.72);
  let sniping = rand(0.2, 0.72);
  let frontline = rand(0.2, 0.72);

  const sum = aggression + expansion + defense + sniping + frontline;
  if (sum > 2.4) {
    const scale = 2.4 / sum;
    aggression = Math.round(aggression * scale * 100) / 100;
    expansion = Math.round(expansion * scale * 100) / 100;
    defense = Math.round(defense * scale * 100) / 100;
    sniping = Math.round(sniping * scale * 100) / 100;
    frontline = Math.round(frontline * scale * 100) / 100;
  }

  const config: StrategyConfig = {
    aggression,
    expansion,
    defense,
    sniping,
    frontline,
    sendRatio: rand(0.38, 0.72),
  };

  const traits: string[] = [];
  if (config.aggression > 0.72) traits.push('高侵略');
  if (config.expansion > 0.72) traits.push('狂热扩张');
  if (config.defense > 0.72) traits.push('铜墙铁壁');
  if (config.sniping > 0.72) traits.push('精准狙击');
  if (traits.length === 0) traits.push('灵活多变');

  return {
    name: `${prefix}${suffix}`,
    description: `随机生成战术模块（${traits.join(' / ')}）`,
    config,
  };
}

export function createStrategyBot(
  id: string,
  name: string,
  rawConfig: StrategyConfig
): Bot {
  const cfg = normalizeStrategyConfig(rawConfig);

  return {
    info: {
      id,
      name,
      level: 5,
      tagline: '可视化策略 AI（上限 T5）',
      description: `侵略 ${Math.round(cfg.aggression * 100)}% | 扩张 ${Math.round(cfg.expansion * 100)}% | 防御 ${Math.round(cfg.defense * 100)}%`,
      color: '#a78bfa',
    },
    decideOrders(view: BotGameView): Order[] {
      const orders: Order[] = [];
      if (view.myPlanets.length === 0) return orders;

      const availableByPlanet = new Map<number, number>();
      const incomingEnemyByPlanet = new Map<number, number>();

      for (const f of view.enemyFleets) {
        incomingEnemyByPlanet.set(
          f.destinationId,
          (incomingEnemyByPlanet.get(f.destinationId) ?? 0) + f.ships
        );
      }

      for (const p of view.myPlanets) {
        const incomingEnemy = incomingEnemyByPlanet.get(p.id) ?? 0;
        const reserve = Math.floor(p.growthRate * (0.8 + cfg.defense * 1.8)) + 2;
        const usable = Math.max(0, p.ships - incomingEnemy - reserve);
        availableByPlanet.set(p.id, usable);
      }

      // 1. Basic allied defense: reinforce only if direct incoming enemy ships > p.ships + p.growthRate * 2
      if (cfg.defense >= 0.5 && orders.length < 2 && view.myPlanets.length > 1) {
        for (const p of view.myPlanets) {
          if (orders.length >= 2) break;
          const incomingEnemy = incomingEnemyByPlanet.get(p.id) ?? 0;
          if (incomingEnemy <= p.ships + p.growthRate * 2) continue;

          const needed = incomingEnemy - (p.ships + p.growthRate * 2) + 2;
          const helper = view.myPlanets
            .filter((h) => h.id !== p.id && (availableByPlanet.get(h.id) ?? 0) > 4)
            .sort((a, b) => view.distance(a.id, p.id) - view.distance(b.id, p.id))[0];

          if (helper) {
            const avail = availableByPlanet.get(helper.id) ?? 0;
            const maxSend = Math.floor(avail * cfg.sendRatio);
            const send = Math.min(needed, maxSend);
            if (send >= 3) {
              orders.push({ sourceId: helper.id, destinationId: p.id, ships: send });
              availableByPlanet.set(helper.id, avail - send);
              break;
            }
          }
        }
      }

      // 2. Basic target scoring using immediate stats
      const targets: Array<{ planet: Planet; score: number }> = [];
      for (const target of view.notMyPlanets) {
        const isEnemy = target.owner === 2;

        let minDist = Infinity;
        for (const myP of view.myPlanets) {
          const d = view.distance(myP.id, target.id);
          if (d < minDist) minDist = d;
        }
        if (!Number.isFinite(minDist)) continue;

        let score =
          (((target.growthRate + 1) * 12) / (target.ships + 8)) * (12 / (minDist + 4));

        if (isEnemy) {
          score *= 0.6 + cfg.aggression * 1.4;
        } else {
          score *= 0.5 + cfg.expansion * 1.5;
        }

        if (target.ships <= 10) {
          score *= 1 + cfg.sniping * 0.35;
        }

        targets.push({ planet: target, score });
      }

      targets.sort((a, b) => b.score - a.score);

      // 3. Dispatch cap: top 2 scored targets, at most 1 closest source planet per target
      for (const { planet: target } of targets.slice(0, 2)) {
        if (orders.length >= 3) break;

        const src = view.myPlanets
          .filter((p) => (availableByPlanet.get(p.id) ?? 0) >= 4)
          .sort((a, b) => view.distance(a.id, target.id) - view.distance(b.id, target.id))[0];

        if (!src) continue;

        const avail = availableByPlanet.get(src.id) ?? 0;
        const dist = view.distance(src.id, target.id);
        const isEnemy = target.owner === 2;
        const needed =
          target.ships + 5 + (isEnemy ? Math.floor(dist * target.growthRate * 0.75) : 0);

        const cap = Math.floor(avail * cfg.sendRatio);
        if (cap >= needed) {
          const send = Math.min(avail, needed);
          if (send >= 1) {
            orders.push({ sourceId: src.id, destinationId: target.id, ships: send });
            availableByPlanet.set(src.id, avail - send);
          }
        }
      }

      // 4. At most 1 light rear-to-frontline hop per turn when a rear planet has surplus >= 36
      if (
        cfg.frontline >= 0.55 &&
        orders.length < 3 &&
        view.myPlanets.length > 1 &&
        view.enemyPlanets.length > 0
      ) {
        const distToNearestEnemy = (p: Planet) => {
          let best = Infinity;
          for (const e of view.enemyPlanets) {
            const d = view.distance(p.id, e.id);
            if (d < best) best = d;
          }
          return best;
        };

        for (const rear of view.myPlanets) {
          const avail = availableByPlanet.get(rear.id) ?? 0;
          if (avail < 36) continue;

          const rearDist = distToNearestEnemy(rear);
          let bestForward: Planet | null = null;
          let bestScore = -Infinity;

          for (const ally of view.myPlanets) {
            if (ally.id === rear.id) continue;
            const allyDist = distToNearestEnemy(ally);
            if (allyDist < rearDist - 2) {
              const hopDist = view.distance(rear.id, ally.id);
              const s = (rearDist - allyDist) / (hopDist + 1);
              if (s > bestScore) {
                bestScore = s;
                bestForward = ally;
              }
            }
          }

          if (bestForward) {
            const send = Math.floor(avail * cfg.frontline * 0.45);
            if (send >= 4) {
              orders.push({ sourceId: rear.id, destinationId: bestForward.id, ships: send });
              availableByPlanet.set(rear.id, avail - send);
              break;
            }
          }
        }
      }

      return orders;
    },
  };
}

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
] as const;

const MAX_SCRIPT_LENGTH = 12000;
const CONTROL_CHAR_PATTERN = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

export function validateCustomScript(code: string): { ok: boolean; error: string | null } {
  if (typeof code !== 'string' || code.trim().length === 0) {
    return { ok: false, error: '脚本内容不能为空。' };
  }
  if (code.length > MAX_SCRIPT_LENGTH) {
    return {
      ok: false,
      error: `脚本长度超出限制（${code.length}/${MAX_SCRIPT_LENGTH} 字符）。`,
    };
  }
  if (CONTROL_CHAR_PATTERN.test(code)) {
    return {
      ok: false,
      error: '脚本包含非法控制字符或空字节。',
    };
  }

  for (const ident of BLOCKED_IDENTIFIERS) {
    const pattern = new RegExp(`\\b${ident}\\b`);
    if (pattern.test(code)) {
      return {
        ok: false,
        error: `检测到被禁用的安全关键字 "${ident}"，自定义脚本仅允许纯逻辑计算。`,
      };
    }
  }

  return { ok: true, error: null };
}

export interface StarterScriptTemplate {
  id: string;
  name: string;
  description: string;
  code: string;
}

export const STARTER_SCRIPT_TEMPLATES: StarterScriptTemplate[] = [
  {
    id: 'starter-nearest',
    name: '最近扩张模板',
    description: '每回合从兵力充足的己方星球向最近的中立或敌方星球派兵。',
    code: `function decideOrders(view) {
  const orders = [];
  if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) {
    return orders;
  }

  for (const src of view.myPlanets) {
    if (src.ships < 14) continue;

    let bestTarget = null;
    let bestScore = -Infinity;

    for (const dst of view.notMyPlanets) {
      const dist = view.distance(src.id, dst.id);
      const score = (dst.growthRate + 1) * 10 - dst.ships - dist * 1.6;
      if (score > bestScore) {
        bestScore = score;
        bestTarget = dst;
      }
    }

    if (bestTarget) {
      const send = Math.floor(src.ships * 0.55);
      if (send > 0) {
        orders.push({
          sourceId: src.id,
          destinationId: bestTarget.id,
          ships: send,
        });
      }
    }
  }

  return orders;
}`,
  },
  {
    id: 'starter-swarm',
    name: '集火突击模板',
    description: '锁定全图最弱的敌方或高产星球，调动多颗己方星球协同集火。',
    code: `function decideOrders(view) {
  const orders = [];
  if (view.myPlanets.length === 0) return orders;

  const targets = view.notMyPlanets
    .slice()
    .sort((a, b) => (a.ships - a.growthRate * 3) - (b.ships - b.growthRate * 3));

  const primary = targets[0];
  if (!primary) return orders;

  for (const src of view.myPlanets) {
    if (src.ships < 12) continue;
    const send = Math.floor(src.ships * 0.6);
    if (send > 0) {
      orders.push({
        sourceId: src.id,
        destinationId: primary.id,
        ships: send,
      });
    }
  }

  return orders;
}`,
  },
  {
    id: 'starter-econ',
    name: '产能优先模板',
    description: '优先抢占高产出中立矿星，同时保留一定基础守军防御偷袭。',
    code: `function decideOrders(view) {
  const orders = [];
  const neutrals = view.neutralPlanets
    .slice()
    .sort((a, b) => (b.growthRate / (b.ships + 1)) - (a.growthRate / (a.ships + 1)));

  const pool = neutrals.length > 0 ? neutrals : view.enemyPlanets;
  if (pool.length === 0) return orders;

  for (const src of view.myPlanets) {
    const reserve = src.growthRate * 2 + 4;
    const surplus = src.ships - reserve;
    if (surplus <= 4) continue;

    let closest = pool[0];
    let minDist = view.distance(src.id, closest.id);
    for (let i = 1; i < Math.min(pool.length, 5); i++) {
      const d = view.distance(src.id, pool[i].id);
      if (d < minDist) {
        minDist = d;
        closest = pool[i];
      }
    }

    orders.push({
      sourceId: src.id,
      destinationId: closest.id,
      ships: Math.floor(surplus * 0.75),
    });
  }

  return orders;
}`,
  },
];

export const COMMUNITY_DEMO_SCRIPTS: UploadedScript[] = [
  {
    id: 'demo-archon-relay',
    userId: 'bot_demo_archon_v9',
    isBot: true,
    authorName: 'Archon_V9',
    name: '星门中继矩阵',
    description: '高前线调度与精准狙击结合，利用后方产能持续向前线星球输血。',
    mode: 'config',
    strategyConfig: {
      aggression: 0.78,
      expansion: 0.82,
      defense: 0.72,
      sniping: 0.9,
      frontline: 0.95,
      sendRatio: 0.68,
    },
    wins: 31,
    losses: 6,
    draws: 2,
    elo: 1440,
    updatedAt: 1735040000000,
  },
  {
    id: 'demo-js-sniper',
    userId: 'bot_demo_ghost_vector',
    isBot: true,
    authorName: 'GhostVector',
    name: '幽灵斩首 JS',
    description: '计算敌方高产星球的实时兵力缺口，集中多星突袭一击致命。',
    mode: 'js',
    code: `function decideOrders(view) {
  const orders = [];
  if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return orders;

  const targets = view.notMyPlanets
    .slice()
    .sort((a, b) => (b.growthRate * 4 - b.ships) - (a.growthRate * 4 - a.ships));
  const primary = targets[0];
  if (!primary) return orders;

  const attackers = view.myPlanets
    .filter((p) => p.ships > p.growthRate * 2 + 8)
    .sort((a, b) => view.distance(a.id, primary.id) - view.distance(b.id, primary.id));

  let needed = primary.ships + (primary.owner === 2 ? primary.growthRate * 4 : 4);
  for (const src of attackers) {
    if (needed <= 0) break;
    const avail = Math.floor((src.ships - (src.growthRate * 2 + 4)) * 0.8);
    if (avail <= 3) continue;
    const send = Math.min(avail, needed);
    orders.push({ sourceId: src.id, destinationId: primary.id, ships: send });
    needed -= send;
  }
  return orders;
}`,
    wins: 27,
    losses: 9,
    draws: 1,
    elo: 1385,
    updatedAt: 1735050000000,
  },
  {
    id: 'demo-js-econ-lord',
    userId: 'bot_demo_kestrel_ops',
    isBot: true,
    authorName: 'Kestrel_Ops',
    name: '矿脉霸主 JS',
    description: '前期优先抢占高产中立矿星，稳固后方后再向敌阵推进。',
    mode: 'js',
    code: STARTER_SCRIPT_TEMPLATES[2].code,
    wins: 22,
    losses: 10,
    draws: 3,
    elo: 1330,
    updatedAt: 1735060000000,
  },
  {
    id: 'demo-nova-blitz',
    userId: 'bot_demo_nova_commander',
    isBot: true,
    authorName: 'NovaCommander',
    name: '超新星快攻',
    description: '极具侵略性的前压策略，前期不断用小股精锐部队抢点。',
    mode: 'config',
    strategyConfig: {
      aggression: 0.9,
      expansion: 0.65,
      defense: 0.25,
      sniping: 0.8,
      frontline: 0.85,
      sendRatio: 0.8,
    },
    wins: 18,
    losses: 9,
    draws: 1,
    elo: 1285,
    updatedAt: 1735000000000,
  },
  {
    id: 'demo-void-raider',
    userId: 'bot_demo_shadow_pulse',
    isBot: true,
    authorName: 'ShadowPulse',
    name: '虚空游骑兵',
    description: '偏重偷袭敌方薄弱后方星球的机动打法，迫使对手回防。',
    mode: 'config',
    strategyConfig: {
      aggression: 0.82,
      expansion: 0.58,
      defense: 0.35,
      sniping: 0.92,
      frontline: 0.62,
      sendRatio: 0.74,
    },
    wins: 17,
    losses: 11,
    draws: 2,
    elo: 1255,
    updatedAt: 1735070000000,
  },
  {
    id: 'demo-turtle-king',
    userId: 'bot_demo_bastion_ai',
    isBot: true,
    authorName: 'BastionAI',
    name: '星环铁壁',
    description: '高防御与前线调度结合，擅长消耗战与后期反推。',
    mode: 'config',
    strategyConfig: {
      aggression: 0.42,
      expansion: 0.75,
      defense: 0.92,
      sniping: 0.6,
      frontline: 0.9,
      sendRatio: 0.52,
    },
    wins: 15,
    losses: 11,
    draws: 3,
    elo: 1230,
    updatedAt: 1735010000000,
  },
  {
    id: 'demo-js-hunter',
    userId: 'bot_demo_zeroday_js',
    isBot: true,
    authorName: 'ZeroDay_JS',
    name: '贪婪猎手 JS',
    description: '纯 JS 编写的性价比猎手，专挑低防高产星球下手。',
    mode: 'js',
    code: STARTER_SCRIPT_TEMPLATES[0].code,
    wins: 14,
    losses: 12,
    draws: 2,
    elo: 1210,
    updatedAt: 1735020000000,
  },
  {
    id: 'demo-js-swarm',
    userId: 'bot_demo_hivemind',
    isBot: true,
    authorName: 'HiveMind',
    name: '虫群集火 JS',
    description: '所有富裕星球集中火力突破敌方最薄弱防线。',
    mode: 'js',
    code: STARTER_SCRIPT_TEMPLATES[1].code,
    wins: 11,
    losses: 13,
    draws: 1,
    elo: 1175,
    updatedAt: 1735030000000,
  },
  {
    id: 'demo-nebula-guard',
    userId: 'bot_demo_aegiscore',
    isBot: true,
    authorName: 'AegisCore',
    name: '星云哨卫',
    description: '稳健保守的阵地推进流，优先确保己方核心星域不被渗透。',
    mode: 'config',
    strategyConfig: {
      aggression: 0.35,
      expansion: 0.68,
      defense: 0.88,
      sniping: 0.4,
      frontline: 0.72,
      sendRatio: 0.45,
    },
    wins: 9,
    losses: 14,
    draws: 4,
    elo: 1135,
    updatedAt: 1735080000000,
  },
  {
    id: 'demo-js-cadet',
    userId: 'bot_demo_rook_pilot',
    isBot: true,
    authorName: 'RookPilot',
    name: '新兵冲锋 JS',
    description: '简洁直白的近距离扩张脚本，适合作为自定义 AI 的入门靶机。',
    mode: 'js',
    code: `function decideOrders(view) {
  const orders = [];
  if (view.notMyPlanets.length === 0) return orders;
  for (const src of view.myPlanets) {
    if (src.ships < 18) continue;
    const nearest = view.notMyPlanets
      .slice()
      .sort((a, b) => view.distance(src.id, a.id) - view.distance(src.id, b.id))[0];
    if (nearest) {
      orders.push({
        sourceId: src.id,
        destinationId: nearest.id,
        ships: Math.floor(src.ships * 0.55),
      });
    }
  }
  return orders;
}`,
    wins: 6,
    losses: 17,
    draws: 2,
    elo: 1080,
    updatedAt: 1735090000000,
  },
];
