import { simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Order, Planet } from '../types';
import { OrderBuilder } from './utils';

interface TimelineInfo {
  safeSurplus: number;
  firstLossTurn: number;
  rescueNeed: number;
}

function analyzeFriendlyPlanet(
  planet: Planet,
  view: BotGameView,
  horizon: number,
  nearestEnemyDist: number,
  maxEnemyShipsNear: number
): TimelineInfo {
  const timeline = simulatePlanetFuture(planet, view.fleets, horizon);
  let minShips = planet.ships;
  let firstLossTurn = Infinity;
  let maxDeficit = 0;

  for (let t = 1; t < timeline.length; t++) {
    const step = timeline[t];
    if (step.owner !== 1) {
      if (firstLossTurn === Infinity) firstLossTurn = t;
      // Approximate deficit if we stayed owner
      maxDeficit = Math.max(maxDeficit, step.ships + 1);
    } else {
      minShips = Math.min(minShips, step.ships);
    }
  }

  if (firstLossTurn < Infinity) {
    return {
      safeSurplus: 0,
      firstLossTurn,
      rescueNeed: maxDeficit,
    };
  }

  // Reserve a small frontline buffer against nearby enemy raids
  const threatBuffer =
    nearestEnemyDist <= 12
      ? Math.min(
          Math.floor(planet.ships * 0.45),
          Math.max(0, Math.ceil(maxEnemyShipsNear * (0.35 / (1 + nearestEnemyDist * 0.15))))
        )
      : 0;

  return {
    safeSurplus: Math.max(0, minShips - threatBuffer),
    firstLossTurn: Infinity,
    rescueNeed: 0,
  };
}

function decideOrders(view: BotGameView): Order[] {
  const turnsLeft = view.maxTurns - view.turn;
  if (turnsLeft <= 0 || view.myPlanets.length === 0) return [];

  const horizon = Math.min(24, turnsLeft);
  const myCount = view.myPlanets.length;

  // Precompute nearest enemy distance & local enemy pressure for each planet
  const nearestEnemyDist = new Map<number, number>();
  const nearestEnemyShips = new Map<number, number>();
  const nearestFriendlyDist = new Map<number, number>();

  for (const p of view.planets) {
    let bestE = Infinity;
    let bestEShips = 0;
    for (const e of view.enemyPlanets) {
      const d = view.distance(p.id, e.id);
      if (d < bestE) {
        bestE = d;
        bestEShips = e.ships;
      }
    }
    nearestEnemyDist.set(p.id, bestE);
    nearestEnemyShips.set(p.id, bestEShips);

    let bestF = Infinity;
    for (const m of view.myPlanets) {
      if (m.id === p.id) continue;
      const d = view.distance(p.id, m.id);
      if (d < bestF) bestF = d;
    }
    nearestFriendlyDist.set(p.id, bestF);
  }

  const timelineByMine = new Map<number, TimelineInfo>();
  const limits = new Map<number, number>();

  for (const m of view.myPlanets) {
    const info = analyzeFriendlyPlanet(
      m,
      view,
      horizon,
      nearestEnemyDist.get(m.id) ?? Infinity,
      nearestEnemyShips.get(m.id) ?? 0
    );
    timelineByMine.set(m.id, info);
    limits.set(m.id, info.safeSurplus);
  }

  const builder = new OrderBuilder(view, limits);

  // 1. Rescue threatened friendly planets
  const threatened = view.myPlanets
    .filter((m) => (timelineByMine.get(m.id)?.rescueNeed ?? 0) > 0)
    .sort((a, b) => {
      const ta = timelineByMine.get(a.id)!.firstLossTurn;
      const tb = timelineByMine.get(b.id)!.firstLossTurn;
      return ta - tb || b.growthRate - a.growthRate;
    });

  for (const target of threatened) {
    const info = timelineByMine.get(target.id)!;
    const candidates = view.myPlanets
      .filter((m) => m.id !== target.id && builder.getAvailable(m.id) > 0)
      .map((m) => ({ planet: m, dist: view.distance(m.id, target.id) }))
      .filter((c) => c.dist <= info.firstLossTurn)
      .sort((a, b) => a.dist - b.dist);

    const totalAvail = candidates.reduce((s, c) => s + builder.getAvailable(c.planet.id), 0);
    if (totalAvail < info.rescueNeed) continue;

    let need = info.rescueNeed + 1;
    for (const c of candidates) {
      if (need <= 0) break;
      need -= builder.send(c.planet.id, target.id, need);
    }
  }

  // 2. Continuous knapsack + timeline sniping on neutral & enemy targets
  interface TargetCandidate {
    planet: Planet;
    eta: number;
    need: number;
    roi: number;
    sources: Array<{ id: number; dist: number }>;
  }

  const candidates: TargetCandidate[] = [];

  for (const target of view.notMyPlanets) {
    const maxDist = Math.min(20, turnsLeft - 1);
    if (maxDist <= 1) continue;

    const timeline = simulatePlanetFuture(target, view.fleets, maxDist);

    // If our existing fleets already capture and hold this target, skip it
    let alreadyWon = false;
    for (let t = 1; t < timeline.length; t++) {
      if (timeline[t].owner === 1) {
        alreadyWon = true;
      } else {
        alreadyWon = false;
      }
    }
    if (alreadyWon) continue;

    // Group friendly sources by distance
    const sources = view.myPlanets
      .filter((m) => builder.getAvailable(m.id) > 0)
      .map((m) => ({ id: m.id, dist: view.distance(m.id, target.id) }))
      .filter((s) => s.dist <= maxDist)
      .sort((a, b) => a.dist - b.dist);

    if (sources.length === 0) continue;

    let bestCandidate: TargetCandidate | null = null;

    // Evaluate distinct arrival ETAs
    const seenEta = new Set<number>();
    for (let i = 0; i < sources.length; i++) {
      const eta = sources[i].dist;
      if (seenEta.has(eta)) continue;
      seenEta.add(eta);

      const step = timeline[eta];
      if (!step || step.owner === 1) continue;

      let need = step.ships + 1;
      // Check post-arrival enemy fleets already in flight
      let futureMargin = 1;
      for (let t = eta + 1; t < timeline.length; t++) {
        // Approximate: if timeline[t].owner === 2 and grew from incoming, add buffer
        if (timeline[t].owner === 2 && timeline[t - 1].owner !== 2) {
          futureMargin = Math.max(futureMargin, timeline[t].ships + 2);
        }
      }
      if (futureMargin > 1) {
        need += futureMargin - 1;
      }

      // Available ships from sources with dist <= eta (allowing slight stagger or exact arrival)
      let availAtOrBefore = 0;
      const validSources: Array<{ id: number; dist: number }> = [];
      for (const s of sources) {
        if (s.dist <= eta && s.dist >= eta - 2) {
          availAtOrBefore += builder.getAvailable(s.id);
          validSources.push(s);
        }
      }

      if (availAtOrBefore < need) continue;

      const rem = Math.min(45, turnsLeft - eta);
      if (rem <= 2) continue;

      const eDist = nearestEnemyDist.get(target.id) ?? 20;
      const fDist = eta;
      const voronoiBias = eDist === Infinity ? 1.2 : Math.max(0.45, Math.min(1.6, (eDist + 2) / (fDist + 2)));

      let value: number;
      if (step.owner === 2) {
        // Enemy planet or sniping right after enemy takes a neutral!
        const snipeBonus = target.owner === 0 ? 1.35 : 1.0;
        value = (target.growthRate * 2 * rem + 14) * snipeBonus;
      } else {
        // Neutral planet: only expand if ROI pays off in remaining turns
        if (target.growthRate === 0) continue;
        if (target.growthRate * rem <= need * 0.85 && myCount >= 2) continue;
        value = (target.growthRate * rem + 6) * voronoiBias;
      }

      const roi = (value / (need + 5)) * (10 / (10 + eta));
      if (!bestCandidate || roi > bestCandidate.roi) {
        bestCandidate = {
          planet: target,
          eta,
          need,
          roi,
          sources: validSources.sort((a, b) => b.dist - a.dist), // exact ETA first
        };
      }
    }

    if (bestCandidate) {
      candidates.push(bestCandidate);
    }
  }

  // Greedy continuous knapsack by ROI
  candidates.sort((a, b) => b.roi - a.roi);

  for (const cand of candidates) {
    let totalNow = 0;
    for (const s of cand.sources) {
      totalNow += builder.getAvailable(s.id);
    }
    if (totalNow < cand.need) continue;

    let remaining = cand.need;
    for (const s of cand.sources) {
      if (remaining <= 0) break;
      remaining -= builder.send(s.id, cand.planet.id, remaining);
    }
  }

  // 3. Frontline redistribution: safe rear planets feed frontline staging planets
  if (view.enemyPlanets.length > 0 && turnsLeft > 6) {
    const frontline = [...view.myPlanets].sort(
      (a, b) => (nearestEnemyDist.get(a.id) ?? 99) - (nearestEnemyDist.get(b.id) ?? 99)
    );
    const primaryFront = frontline[0];

    for (const src of view.myPlanets) {
      if (src.id === primaryFront.id) continue;
      const avail = builder.getAvailable(src.id);
      if (avail < 8) continue;

      const srcEnemyDist = nearestEnemyDist.get(src.id) ?? Infinity;
      if (srcEnemyDist <= 5) continue; // Already at the front

      // Find a closer-to-enemy friendly planet that is strictly closer to enemy
      let bestRelay: Planet | null = null;
      let bestScore = Infinity;
      for (const dst of view.myPlanets) {
        if (dst.id === src.id) continue;
        const dstEnemyDist = nearestEnemyDist.get(dst.id) ?? Infinity;
        if (dstEnemyDist >= srcEnemyDist - 1) continue;
        const hop = view.distance(src.id, dst.id);
        if (hop + dstEnemyDist > srcEnemyDist + 4) continue;
        const score = hop * 1.2 + dstEnemyDist;
        if (score < bestScore) {
          bestScore = score;
          bestRelay = dst;
        }
      }

      if (bestRelay) {
        builder.send(src.id, bestRelay.id, Math.floor(avail * 0.85));
      }
    }
  }

  return builder.build();
}

export const deepseekBocsimackoBot: Bot = {
  info: {
    id: 'deepseek-bocsimacko',
    name: 'DeepSeek V4 · 波奇马科',
    level: 9,
    tagline: '2010 Bocsimacko 连续背包 + 时间线狙击 + 前线再分配',
    description:
      '基于 2010 年 Google AI Challenge 冠军 Bocsimacko 核心思想：精确推演星球未来时间线，执行高 ROI 连续背包扩张、敌后截胡狙击与纵深兵力调度。',
    color: '#3b82f6',
  },
  decideOrders,
};
