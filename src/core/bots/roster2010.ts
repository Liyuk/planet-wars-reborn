import { getSafeSurplus, shipsNeededToCapture, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Planet } from '../types';
import {
  OrderBuilder,
  incomingEnemyTo,
  incomingFriendlyTo,
  nearestEnemyDistance,
} from './utils';

function weakestPlanet(planets: readonly Planet[]): Planet | null {
  if (planets.length === 0) return null;
  let best = planets[0];
  for (let i = 1; i < planets.length; i++) {
    if (planets[i].ships < best.ships) best = planets[i];
  }
  return best;
}

function strongestPlanet(planets: readonly Planet[]): Planet | null {
  if (planets.length === 0) return null;
  let best = planets[0];
  for (let i = 1; i < planets.length; i++) {
    if (planets[i].ships > best.ships) best = planets[i];
  }
  return best;
}

function safeLimits(view: BotGameView, horizon = 20, keepReserve = 0): Map<number, number> {
  const limits = new Map<number, number>();
  for (const p of view.myPlanets) {
    const safe = getSafeSurplus(p, view.fleets, horizon);
    limits.set(p.id, Math.max(0, safe - keepReserve));
  }
  return limits;
}

function reinforceThreatened(view: BotGameView, builder: OrderBuilder, horizon = 18): void {
  for (const p of view.myPlanets) {
    const tl = simulatePlanetFuture(p, view.fleets, horizon);
    let fallTurn = -1;
    let deficit = 0;
    for (let t = 1; t < tl.length; t++) {
      if (tl[t].owner !== 1) {
        fallTurn = t;
        deficit = tl[t].ships + 1;
        break;
      }
    }
    if (fallTurn === -1) continue;

    const helpers = view.myPlanets
      .filter((s) => s.id !== p.id && builder.getAvailable(s.id) > 0)
      .map((s) => ({ planet: s, dist: view.distance(s.id, p.id) }))
      .filter((s) => s.dist <= fallTurn + 2)
      .sort((a, b) => a.dist - b.dist);

    for (const h of helpers) {
      if (deficit <= 0) break;
      const sent = builder.send(h.planet.id, p.id, Math.min(builder.getAvailable(h.planet.id), deficit));
      deficit -= sent;
    }
  }
}

// 1. Lv.1: pacifist-turtle
const pacifistTurtle: Bot = {
  info: {
    id: 'pacifist-turtle',
    name: '龟缩和平派',
    level: 1,
    tagline: '深挖洞广积粮，绝不主动出击',
    description: '极其保守的防守型入门AI，只在兵力溢出时才极谨慎地派兵支援或扩张。',
    color: '#94a3b8',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view);
    reinforceThreatened(view, builder, 15);

    for (const src of view.myPlanets) {
      const avail = builder.getAvailable(src.id);
      if (avail < 40) continue;
      // Only expand if overwhelming surplus and target is super cheap
      const target = weakestPlanet(view.neutralPlanets);
      if (target && target.ships + 5 < avail * 0.4 && incomingFriendlyTo(target.id, view) === 0) {
        builder.send(src.id, target.id, target.ships + 2);
      }
    }
    return builder.build();
  },
};

// 2. Lv.2: bully-2010
const bully2010: Bot = {
  info: {
    id: 'bully-2010',
    name: '2010 BullyBot 复刻',
    level: 2,
    tagline: '经典欺软怕硬流：最强星球半兵出击',
    description: '复刻 2010 Google AI Challenge 经典示例 BullyBot，总是由己方最强星球向最弱非己方星球派兵一半。',
    color: '#f97316',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    if (view.myFleets.length >= 2) return [];
    const src = strongestPlanet(view.myPlanets);
    const dst = weakestPlanet(view.notMyPlanets);
    if (!src || !dst || src.ships < 4) return [];
    const builder = new OrderBuilder(view);
    builder.send(src.id, dst.id, Math.floor(src.ships / 2));
    return builder.build();
  },
};

// 3. Lv.2: dual-2010
const dual2010: Bot = {
  info: {
    id: 'dual-2010',
    name: '2010 DualBot 复刻',
    level: 2,
    tagline: '攻防交替：一回合扩张，一回合进攻',
    description: '复刻 2010 经典 DualBot，根据当前局势或奇偶回合在扩张中立星与进攻敌星间切换。',
    color: '#fb923c',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    if (view.myFleets.length >= 2) return [];
    const src = strongestPlanet(view.myPlanets);
    if (!src || src.ships < 4) return [];

    const attackMode = view.turn % 2 === 1 || view.neutralPlanets.length === 0;
    const pool = attackMode && view.enemyPlanets.length > 0 ? view.enemyPlanets : view.notMyPlanets;
    const dst = weakestPlanet(pool);
    if (!dst) return [];

    const builder = new OrderBuilder(view);
    builder.send(src.id, dst.id, Math.floor(src.ships / 2));
    return builder.build();
  },
};

// 4. Lv.2: expand-2010
const expand2010: Bot = {
  info: {
    id: 'expand-2010',
    name: '2010 ExpandBot 复刻',
    level: 2,
    tagline: '经典扩张流：优先吞并最弱中立星',
    description: '复刻 2010 经典 ExpandBot，专注寻找兵力最少的中立星球进行扩张，中立星耗尽后转攻敌星。',
    color: '#22c55e',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    if (view.myFleets.length >= 2) return [];
    const src = strongestPlanet(view.myPlanets);
    if (!src || src.ships < 4) return [];

    const pool = view.neutralPlanets.length > 0 ? view.neutralPlanets : view.enemyPlanets;
    const dst = weakestPlanet(pool);
    if (!dst) return [];

    const builder = new OrderBuilder(view);
    builder.send(src.id, dst.id, Math.floor(src.ships / 2));
    return builder.build();
  },
};

// 5. Lv.3: greed-miner
const greedMiner: Bot = {
  info: {
    id: 'greed-miner',
    name: '贪婪矿工',
    level: 3,
    tagline: '眼里只有高产星球，不计距离远程奔袭',
    description: '优先锁定产能（growthRate）最高的中立星球，只要兵力足够便不顾路途遥远全速奔袭。',
    color: '#eab308',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 15, 2));

    const targets = [...view.neutralPlanets].sort(
      (a, b) => b.growthRate - a.growthRate || a.ships - b.ships
    );

    for (const target of targets) {
      if (incomingFriendlyTo(target.id, view) > target.ships) continue;
      const needed = target.ships + 1;
      for (const src of view.myPlanets) {
        if (builder.getAvailable(src.id) >= needed) {
          builder.send(src.id, target.id, needed);
          break;
        }
      }
    }

    if (view.neutralPlanets.length === 0 && view.enemyPlanets.length > 0) {
      const target = [...view.enemyPlanets].sort((a, b) => b.growthRate - a.growthRate)[0];
      const src = strongestPlanet(view.myPlanets);
      if (src && target) {
        builder.send(src.id, target.id, Math.floor(builder.getAvailable(src.id) * 0.7));
      }
    }
    return builder.build();
  },
};

// 6. Lv.3: swarm-rusher
const swarmRusher: Bot = {
  info: {
    id: 'swarm-rusher',
    name: '虫群快攻',
    level: 3,
    tagline: '全星系高频小股多波次持续骚扰',
    description: '每回合从所有拥有余力的星球派出小股快速舰队，对最近目标发动连绵不绝的虫群突袭。',
    color: '#ef4444',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0 || view.notMyPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 12, 1));

    for (const src of view.myPlanets) {
      const avail = builder.getAvailable(src.id);
      if (avail < 4) continue;

      let bestTarget: Planet | null = null;
      let bestScore = Infinity;
      for (const t of view.notMyPlanets) {
        const d = view.distance(src.id, t.id);
        const cost = t.ships + (t.owner === 2 ? d * t.growthRate : 0);
        const score = d * 2 + cost * 0.35;
        if (score < bestScore) {
          bestScore = score;
          bestTarget = t;
        }
      }

      if (bestTarget) {
        const sendAmt = Math.max(3, Math.floor(avail * 0.55));
        builder.send(src.id, bestTarget.id, sendAmt);
      }
    }
    return builder.build();
  },
};

// 7. Lv.4: fortress-keeper
const fortressKeeper: Bot = {
  info: {
    id: 'fortress-keeper',
    name: '要塞守护者',
    level: 4,
    tagline: '高额驻防储备，专治过度扩张的对手',
    description: '保留高额本土防御兵力，优先回防受威胁星球，只用绝对安全的盈余兵力反击虚弱敌星。',
    color: '#64748b',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 20, 6));
    reinforceThreatened(view, builder, 20);

    const targets = [...view.notMyPlanets]
      .filter((t) => incomingFriendlyTo(t.id, view) === 0)
      .sort((a, b) => a.ships - b.ships);

    for (const target of targets) {
      let bestSrc: Planet | null = null;
      let bestDist = Infinity;
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, target.id);
        const needed = shipsNeededToCapture(target, view.fleets, d);
        if (needed !== null && builder.getAvailable(src.id) >= needed && d < bestDist) {
          bestDist = d;
          bestSrc = src;
        }
      }
      if (bestSrc) {
        const needed = shipsNeededToCapture(target, view.fleets, bestDist);
        if (needed !== null) {
          builder.send(bestSrc.id, target.id, needed);
        }
      }
    }
    return builder.build();
  },
};

// 8. Lv.4: vulture-sniper
const vultureSniper: Bot = {
  info: {
    id: 'vulture-sniper',
    name: '秃鹫狙击手',
    level: 4,
    tagline: '潜伏等待，专捡刚被削弱或易主的残血星球',
    description: '像秃鹫一样盘旋在战场外围，优先狙击低兵力星球以及即将发生交战的脆弱据点。',
    color: '#a855f7',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 18, 2));
    reinforceThreatened(view, builder, 15);

    const scoredTargets: Array<{ target: Planet; src: Planet; needed: number; score: number }> = [];
    for (const target of view.notMyPlanets) {
      const hasEnemyAction = incomingEnemyTo(target.id, view) > 0;
      for (const src of view.myPlanets) {
        const avail = builder.getAvailable(src.id);
        if (avail <= 0) continue;
        const d = view.distance(src.id, target.id);
        const needed = shipsNeededToCapture(target, view.fleets, d);
        if (needed === null || needed > avail) continue;
        if (needed > 18 && !hasEnemyAction && view.neutralPlanets.length > 0) continue;

        const poachBonus = hasEnemyAction ? 2.2 : 1.0;
        const score = ((target.growthRate * 6 + 10) / (needed + 2)) * poachBonus / (1 + d * 0.1);
        scoredTargets.push({ target, src, needed, score });
      }
    }

    scoredTargets.sort((a, b) => b.score - a.score);
    const targeted = new Set<number>();
    for (const item of scoredTargets) {
      if (targeted.has(item.target.id)) continue;
      if (builder.getAvailable(item.src.id) >= item.needed) {
        builder.send(item.src.id, item.target.id, item.needed);
        targeted.add(item.target.id);
      }
    }
    return builder.build();
  },
};

// 9. Lv.4: flank-raider
const flankRaider: Bot = {
  info: {
    id: 'flank-raider',
    name: '侧翼奇袭者',
    level: 4,
    tagline: '绕过正面绞肉机，直插敌方空虚后方腹地',
    description: '专门寻找敌方防御薄弱且远离主战场的后方星球进行长途奔袭，打乱对手后勤节奏。',
    color: '#ec4899',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 18, 2));

    // Prefer weak enemy planets first, then neutrals
    const enemyTargets = [...view.enemyPlanets].sort((a, b) => a.ships - b.ships);
    const usedTargets = new Set<number>();

    for (const target of enemyTargets) {
      if (incomingFriendlyTo(target.id, view) > target.ships) continue;
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, target.id);
        const needed = shipsNeededToCapture(target, view.fleets, d);
        if (needed !== null && builder.getAvailable(src.id) >= needed) {
          builder.send(src.id, target.id, needed);
          usedTargets.add(target.id);
          break;
        }
      }
    }

    for (const target of view.neutralPlanets) {
      if (usedTargets.has(target.id) || incomingFriendlyTo(target.id, view) > 0) continue;
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, target.id);
        const needed = shipsNeededToCapture(target, view.fleets, d);
        if (needed !== null && needed <= 15 && builder.getAvailable(src.id) >= needed) {
          builder.send(src.id, target.id, needed);
          break;
        }
      }
    }
    return builder.build();
  },
};

// 10. Lv.5: knapsack-econ
const knapsackEcon: Bot = {
  info: {
    id: 'knapsack-econ',
    name: '背包经济学家',
    level: 5,
    tagline: '精算每颗中立星的产出/成本性价比',
    description: '把每次扩张视为背包最优化问题，严格计算剩余回合的净产出收益（ROI），只拿高回报星球。',
    color: '#10b981',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 20, 2));
    reinforceThreatened(view, builder, 18);

    const remaining = Math.max(1, view.maxTurns - view.turn);
    const candidates: Array<{ src: Planet; target: Planet; needed: number; roi: number }> = [];

    for (const target of view.notMyPlanets) {
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, target.id);
        if (d >= remaining) continue;
        const needed = shipsNeededToCapture(target, view.fleets, d);
        if (needed === null || needed > builder.getAvailable(src.id)) continue;

        const effectiveGrowth = target.owner === 2 ? target.growthRate * 2 : target.growthRate;
        const netGain = effectiveGrowth * Math.min(35, remaining - d) - needed;
        if (netGain <= 0) continue;

        const roi = netGain / (needed + 2) / (1 + d * 0.06);
        candidates.push({ src, target, needed, roi });
      }
    }

    candidates.sort((a, b) => b.roi - a.roi);
    const claimed = new Set<number>();
    for (const c of candidates) {
      if (claimed.has(c.target.id)) continue;
      if (builder.getAvailable(c.src.id) >= c.needed) {
        builder.send(c.src.id, c.target.id, c.needed);
        claimed.add(c.target.id);
      }
    }
    return builder.build();
  },
};

// 11. Lv.5: frontline-relay
const frontlineRelay: Bot = {
  info: {
    id: 'frontline-relay',
    name: '前线补给线',
    level: 5,
    tagline: '后方兵力源源不断向前线集结输血',
    description: '注重后勤调度的战术大师，自动将安全后方的冗余兵力中继输送至距离敌人最近的前线堡垒。',
    color: '#0ea5e9',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 20, 2));
    reinforceThreatened(view, builder, 18);

    // Opportunistic local captures
    for (const src of view.myPlanets) {
      const sortedTargets = [...view.notMyPlanets].sort(
        (a, b) => view.distance(src.id, a.id) - view.distance(src.id, b.id)
      );
      for (const t of sortedTargets) {
        const d = view.distance(src.id, t.id);
        if (d > 10) break;
        const needed = shipsNeededToCapture(t, view.fleets, d);
        if (needed !== null && builder.getAvailable(src.id) >= needed) {
          builder.send(src.id, t.id, needed);
        }
      }
    }

    // Relay rear surplus to closest frontline planet
    if (view.enemyPlanets.length > 0 && view.myPlanets.length > 1) {
      let minFrontDist = Infinity;
      const eDists = new Map<number, number>();
      for (const p of view.myPlanets) {
        const ed = nearestEnemyDistance(p, view);
        eDists.set(p.id, ed);
        if (ed < minFrontDist) minFrontDist = ed;
      }

      for (const p of view.myPlanets) {
        const myEd = eDists.get(p.id) ?? Infinity;
        if (myEd <= minFrontDist + 2) continue;
        const avail = builder.getAvailable(p.id);
        if (avail < 5) continue;

        let bestHub: Planet | null = null;
        let bestScore = Infinity;
        for (const ally of view.myPlanets) {
          if (ally.id === p.id) continue;
          const allyEd = eDists.get(ally.id) ?? Infinity;
          if (allyEd >= myEd) continue;
          const hop = view.distance(p.id, ally.id);
          if (hop + allyEd * 0.7 < bestScore) {
            bestScore = hop + allyEd * 0.7;
            bestHub = ally;
          }
        }
        if (bestHub) {
          builder.send(p.id, bestHub.id, Math.floor(avail * 0.75));
        }
      }
    }
    return builder.build();
  },
};

// 12. Lv.5: shadow-poacher
const shadowPoacher: Bot = {
  info: {
    id: 'shadow-poacher',
    name: '暗影偷鸡王',
    level: 5,
    tagline: '精准追踪敌方舰队落点，到达后+1回合摘桃子',
    description: '实时监控所有敌方进攻中立星的舰队，精确计算并在其登陆后的下一回合发兵低成本收割。',
    color: '#6366f1',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 22, 2));
    reinforceThreatened(view, builder, 18);

    // Track enemy fleets targeting neutrals and snipe at arrival + 1
    for (const f of view.enemyFleets) {
      const target = view.planets.find((p) => p.id === f.destinationId);
      if (!target || target.owner !== 0) continue;

      const snipeTurn = f.turnsRemaining + 1;
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, target.id);
        if (d === snipeTurn || d === snipeTurn + 1) {
          const needed = shipsNeededToCapture(target, view.fleets, d);
          if (needed !== null && builder.getAvailable(src.id) >= needed) {
            builder.send(src.id, target.id, needed);
            break;
          }
        }
      }
    }

    // Standard safe expansion for remaining surplus
    const neutrals = [...view.neutralPlanets].sort((a, b) => a.ships - b.ships);
    for (const t of neutrals) {
      if (incomingEnemyTo(t.id, view) > 0) continue; // Wait to poach instead!
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, t.id);
        const needed = shipsNeededToCapture(t, view.fleets, d);
        if (needed !== null && builder.getAvailable(src.id) >= needed && t.growthRate * 18 > needed) {
          builder.send(src.id, t.id, needed);
          break;
        }
      }
    }
    return builder.build();
  },
};

// 13. Lv.6: tempo-crusher
const tempoCrusher: Bot = {
  info: {
    id: 'tempo-crusher',
    name: '节奏压制者',
    level: 6,
    tagline: '扩张与压迫并重，不给对手喘息空间',
    description: '在快速抢占高性价比中立星的同时，持续对敌方前线星球施压，保持全场主动权。',
    color: '#f43f5e',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 22, 2));
    reinforceThreatened(view, builder, 20);

    const remaining = Math.max(1, view.maxTurns - view.turn);
    const options: Array<{ src: Planet; dst: Planet; needed: number; score: number }> = [];

    for (const dst of view.notMyPlanets) {
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, dst.id);
        if (d >= remaining) continue;
        const needed = shipsNeededToCapture(dst, view.fleets, d);
        if (needed === null || needed > builder.getAvailable(src.id)) continue;

        const weight = dst.owner === 2 ? dst.growthRate * 2.1 : dst.growthRate * 1.15;
        const score = (weight * 12) / (needed + 3) / (1 + d * 0.08);
        options.push({ src, dst, needed, score });
      }
    }

    options.sort((a, b) => b.score - a.score);
    const picked = new Set<number>();
    for (const opt of options) {
      if (picked.has(opt.dst.id)) continue;
      if (builder.getAvailable(opt.src.id) >= opt.needed) {
        builder.send(opt.src.id, opt.dst.id, opt.needed);
        picked.add(opt.dst.id);
      }
    }
    return builder.build();
  },
};

// 14. Lv.6: iron-counter
const ironCounter: Bot = {
  info: {
    id: 'iron-counter',
    name: '铁壁反击手',
    level: 6,
    tagline: '绝对安全盈余 + 精准反打敌方出兵空档',
    description: '严格依据未来推演计算安全盈余，绝不因贪功而丢星；一旦敌方主力倾巢而出便立刻反击其空虚老家。',
    color: '#3b82f6',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 25, 3));
    reinforceThreatened(view, builder, 22);

    const targets = [...view.notMyPlanets]
      .map((t) => {
        let bestSrc: Planet | null = null;
        let bestDist = Infinity;
        let bestNeeded = 0;
        for (const src of view.myPlanets) {
          const d = view.distance(src.id, t.id);
          const needed = shipsNeededToCapture(t, view.fleets, d);
          if (needed !== null && builder.getAvailable(src.id) >= needed && d < bestDist) {
            bestDist = d;
            bestSrc = src;
            bestNeeded = needed;
          }
        }
        const value = (t.owner === 2 ? t.growthRate * 2 : t.growthRate) / Math.max(1, bestNeeded);
        return { t, bestSrc, bestNeeded, value };
      })
      .filter((x) => x.bestSrc !== null)
      .sort((a, b) => b.value - a.value);

    for (const item of targets) {
      if (item.bestSrc && builder.getAvailable(item.bestSrc.id) >= item.bestNeeded) {
        builder.send(item.bestSrc.id, item.t.id, item.bestNeeded);
      }
    }
    return builder.build();
  },
};

// 15. Lv.7: voronoi-warden
const voronoiWarden: Bot = {
  info: {
    id: 'voronoi-warden',
    name: '泰森守望者',
    level: 7,
    tagline: '激烈争夺星图边界中线星球，寸土必争',
    description: '基于泰森多边形（Voronoi）领土划分思想，优先抢占处于双方等距边界线上的关键战略中继星。',
    color: '#14b8a6',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 24, 2));
    reinforceThreatened(view, builder, 22);

    const candidates: Array<{ src: Planet; dst: Planet; needed: number; score: number }> = [];
    for (const dst of view.notMyPlanets) {
      const eDist = nearestEnemyDistance(dst, view);
      for (const src of view.myPlanets) {
        const myDist = view.distance(src.id, dst.id);
        const needed = shipsNeededToCapture(dst, view.fleets, myDist);
        if (needed === null || needed > builder.getAvailable(src.id)) continue;

        // Voronoi border bonus when myDist is close to eDist
        const borderCloseness = 1 / (1 + Math.abs(myDist - eDist));
        const ownershipMult = dst.owner === 2 ? 1.9 : 1.0;
        const score =
          ((dst.growthRate * 8 * ownershipMult) / (needed + 3)) *
          (0.8 + borderCloseness * 1.4) *
          (1 / (1 + myDist * 0.06));
        candidates.push({ src, dst, needed, score });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const targeted = new Set<number>();
    for (const c of candidates) {
      if (targeted.has(c.dst.id)) continue;
      if (builder.getAvailable(c.src.id) >= c.needed) {
        builder.send(c.src.id, c.dst.id, c.needed);
        targeted.add(c.dst.id);
      }
    }
    return builder.build();
  },
};

// 16. Lv.7: wave-synchronizer
const waveSynchronizer: Bot = {
  info: {
    id: 'wave-synchronizer',
    name: '波次同步者',
    level: 7,
    tagline: '多星协同集火，攻克单星无法撼动的重兵要塞',
    description: '擅长组织多颗星球联合出击，通过距离排序与波次集火，一举拔除敌方高防核心或高产中立巨星。',
    color: '#8b5cf6',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const builder = new OrderBuilder(view, safeLimits(view, 25, 2));
    reinforceThreatened(view, builder, 22);

    const rankedTargets = [...view.notMyPlanets].sort((a, b) => {
      const valA = (a.owner === 2 ? a.growthRate * 2 : a.growthRate) / (a.ships + 5);
      const valB = (b.owner === 2 ? b.growthRate * 2 : b.growthRate) / (b.ships + 5);
      return valB - valA;
    });

    for (const dst of rankedTargets) {
      const sources = view.myPlanets
        .filter((s) => builder.getAvailable(s.id) > 0)
        .map((s) => ({ planet: s, dist: view.distance(s.id, dst.id) }))
        .sort((a, b) => a.dist - b.dist);

      if (sources.length === 0) continue;

      // Try to gather enough ships across closest k planets arriving within tight window
      let gathered = 0;
      const maxDist = sources[Math.min(sources.length - 1, 3)].dist;
      const needed = shipsNeededToCapture(dst, view.fleets, maxDist);
      if (needed === null) continue;

      const plan: Array<{ id: number; send: number }> = [];
      for (const s of sources) {
        if (s.dist > maxDist) break;
        const avail = builder.getAvailable(s.planet.id);
        const take = Math.min(avail, needed - gathered);
        if (take > 0) {
          plan.push({ id: s.planet.id, send: take });
          gathered += take;
        }
        if (gathered >= needed) break;
      }

      if (gathered >= needed) {
        for (const step of plan) {
          builder.send(step.id, dst.id, step.send);
        }
      }
    }
    return builder.build();
  },
};

// 17. Lv.8: endgame-reaper
const endgameReaper: Bot = {
  info: {
    id: 'endgame-reaper',
    name: '残局收割者',
    level: 8,
    tagline: '后期自动切换残局模式：保领先、断回本、绝杀偷星',
    description: '结合前瞻推演与残局计分规则，进入游戏后期或兵力领先时自动停止无效扩张，专注保住兵力优势并收割残血敌星。',
    color: '#0284c7',
  },
  decideOrders(view) {
    if (view.myPlanets.length === 0) return [];
    const remaining = Math.max(1, view.maxTurns - view.turn);
    const horizon = Math.min(28, remaining);

    const builder = new OrderBuilder(view, safeLimits(view, horizon, 2));
    reinforceThreatened(view, builder, horizon);

    let myTotal = 0;
    let enemyTotal = 0;
    for (const p of view.myPlanets) myTotal += p.ships;
    for (const f of view.myFleets) myTotal += f.ships;
    for (const p of view.enemyPlanets) enemyTotal += p.ships;
    for (const f of view.enemyFleets) enemyTotal += f.ships;

    const lateLead = remaining <= 20 && myTotal > enemyTotal;

    const options: Array<{ src: Planet; dst: Planet; needed: number; score: number }> = [];
    for (const dst of view.notMyPlanets) {
      if (lateLead && dst.owner === 0) continue; // Don't waste ships on neutrals in late lead
      for (const src of view.myPlanets) {
        const d = view.distance(src.id, dst.id);
        if (d >= remaining) continue;
        const needed = shipsNeededToCapture(dst, view.fleets, d);
        if (needed === null || needed > builder.getAvailable(src.id)) continue;

        const useful = remaining - d;
        const gain = (dst.owner === 2 ? 2 * dst.growthRate : dst.growthRate) * useful - needed;
        if (gain <= 0) continue;
        if (lateLead && needed > dst.growthRate * 4) continue;

        const score = gain / (needed + 2) / (1 + d * 0.06);
        options.push({ src, dst, needed, score });
      }
    }

    options.sort((a, b) => b.score - a.score);
    const targeted = new Set<number>();
    for (const opt of options) {
      if (targeted.has(opt.dst.id)) continue;
      if (builder.getAvailable(opt.src.id) >= opt.needed) {
        builder.send(opt.src.id, opt.dst.id, opt.needed);
        targeted.add(opt.dst.id);
      }
    }
    return builder.build();
  },
};

export const ROSTER_2010_BOTS: Bot[] = [
  pacifistTurtle,
  bully2010,
  dual2010,
  expand2010,
  greedMiner,
  swarmRusher,
  fortressKeeper,
  vultureSniper,
  flankRaider,
  knapsackEcon,
  frontlineRelay,
  shadowPoacher,
  tempoCrusher,
  ironCounter,
  voronoiWarden,
  waveSynchronizer,
  endgameReaper,
];
