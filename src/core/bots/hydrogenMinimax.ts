import { getSafeSurplus, simulatePlanetFuture, type FutureStep } from '../future';
import type { Bot, BotGameView, Order, Planet } from '../types';
import { OrderBuilder, nearestEnemyDistance } from './utils';

interface TargetCandidate {
  planet: Planet;
  score: number;
  arrivalTurn: number;
  needed: number;
  sources: Array<{ planet: Planet; send: number }>;
}

export const hydrogenMinimaxBot: Bot = {
  info: {
    id: 'hydrogen-minimax',
    name: 'Hydrogen-4 · 时空棋圣',
    level: 9,
    tagline: '视野前瞻推演与反狙击均衡算法',
    description: '由 Gemini-4-Hydrogen 编写的威胁预判、多目标动态规划与残局收割宗师AI',
    color: '#06b6d4',
  },

  decideOrders(view: BotGameView): Order[] {
    if (view.myPlanets.length === 0) return [];

    const remainingTurns = Math.max(1, view.maxTurns - view.turn);
    const horizon = Math.min(34, Math.max(10, remainingTurns));

    // Precompute future timelines for all planets once per turn
    const timelines = new Map<number, FutureStep[]>();
    for (const p of view.planets) {
      timelines.set(p.id, simulatePlanetFuture(p, view.fleets, horizon));
    }

    // Compute safe surplus and anti-snipe reserves
    const safeMap = new Map<number, number>();
    let myTotalShips = 0;
    let myGrowth = 0;
    for (const p of view.myPlanets) {
      myTotalShips += p.ships;
      myGrowth += p.growthRate;
      safeMap.set(p.id, getSafeSurplus(p, view.fleets, horizon));
    }
    for (const f of view.myFleets) myTotalShips += f.ships;

    let enemyTotalShips = 0;
    let enemyGrowth = 0;
    for (const p of view.enemyPlanets) {
      enemyTotalShips += p.ships;
      enemyGrowth += p.growthRate;
    }
    for (const f of view.enemyFleets) enemyTotalShips += f.ships;

    const isEndgame =
      remainingTurns <= 22 ||
      (view.neutralPlanets.length === 0 && view.turn > 10) ||
      (myTotalShips > enemyTotalShips * 1.4 && myGrowth >= enemyGrowth && view.turn > 15);

    const isLeadingLate =
      remainingTurns <= 16 && myTotalShips > enemyTotalShips && myGrowth >= enemyGrowth;

    // Anti-snipe reserve for frontline planets
    const builderLimits = new Map<number, number>();
    for (const p of view.myPlanets) {
      const safe = safeMap.get(p.id) ?? 0;
      const eDist = nearestEnemyDistance(p, view);
      let reserve = 0;
      if (eDist <= 8 && view.enemyPlanets.length > 0 && !isLeadingLate) {
        // Keep a small anti-snipe buffer on exposed frontline planets
        reserve = Math.min(safe, Math.max(2, Math.floor(p.growthRate * 1.5)));
      }
      builderLimits.set(p.id, Math.max(0, safe - reserve));
    }

    const builder = new OrderBuilder(view, builderLimits);

    // 1. Immediate Defense: reinforce any owned planet projected to fall
    const threatened: Array<{ planet: Planet; fallTurn: number; deficit: number }> = [];
    for (const p of view.myPlanets) {
      const tl = timelines.get(p.id);
      if (!tl) continue;
      for (let t = 1; t < tl.length; t++) {
        if (tl[t].owner !== 1) {
          threatened.push({ planet: p, fallTurn: t, deficit: tl[t].ships + 1 });
          break;
        }
      }
    }

    threatened.sort((a, b) => a.fallTurn - b.fallTurn || b.planet.growthRate - a.planet.growthRate);

    for (const th of threatened) {
      let stillNeeded = th.deficit;
      const helpers = view.myPlanets
        .filter((s) => s.id !== th.planet.id && builder.getAvailable(s.id) > 0)
        .map((s) => ({ planet: s, dist: view.distance(s.id, th.planet.id) }))
        .filter((s) => s.dist <= th.fallTurn + 3 && s.dist < remainingTurns)
        .sort((a, b) => a.dist - b.dist);

      for (const h of helpers) {
        if (stillNeeded <= 0) break;
        const avail = builder.getAvailable(h.planet.id);
        if (avail <= 0) continue;
        const toSend = Math.min(avail, stillNeeded);
        const sent = builder.send(h.planet.id, th.planet.id, toSend);
        stillNeeded -= sent;
      }
    }

    // 2. If leading late game with safe growth, hold & only snipe ultra-cheap targets
    const targetCandidates: TargetCandidate[] = [];

    for (const target of view.notMyPlanets) {
      const tl = timelines.get(target.id);
      if (!tl) continue;

      // Sort our planets by distance to this target
      const sources = view.myPlanets
        .filter((s) => builder.getAvailable(s.id) > 0)
        .map((s) => ({ planet: s, dist: view.distance(s.id, target.id) }))
        .filter((s) => s.dist > 0 && s.dist < remainingTurns && s.dist <= horizon)
        .sort((a, b) => a.dist - b.dist);

      if (sources.length === 0) continue;

      // Check if an enemy fleet is about to capture this neutral (poach opportunity)
      let enemyArrivalTurn = -1;
      if (target.owner === 0) {
        for (const f of view.enemyFleets) {
          if (f.destinationId === target.id && f.turnsRemaining < horizon) {
            if (enemyArrivalTurn === -1 || f.turnsRemaining < enemyArrivalTurn) {
              enemyArrivalTurn = f.turnsRemaining;
            }
          }
        }
      }

      // Evaluate single-source and tight-wave multi-source options
      let bestForTarget: TargetCandidate | null = null;

      // Try single-source or synchronized window starting from each feasible arrival turn
      const maxWindowCheck = Math.min(sources.length, 4);
      for (let i = 0; i < maxWindowCheck; i++) {
        const anchorDist = sources[i].dist;
        // If poaching a neutral, prefer arriving at enemyArrivalTurn + 1 if possible
        const effectiveDist =
          enemyArrivalTurn > 0 && anchorDist === enemyArrivalTurn + 1
            ? anchorDist
            : anchorDist;

        const step = tl[effectiveDist];
        if (!step || step.owner === 1) continue; // Already ours at that turn

        const needed = step.ships + 1;
        if (needed <= 0) continue;

        // Gather ships from sources within [anchorDist - 1, anchorDist] (so they land together or before)
        let gathered = 0;
        const chosenSources: Array<{ planet: Planet; send: number }> = [];
        for (const s of sources) {
          if (s.dist > effectiveDist) break;
          if (effectiveDist - s.dist > 2 && target.owner === 0) continue; // Don't trickle into neutrals
          const avail = builder.getAvailable(s.planet.id);
          if (avail <= 0) continue;
          const take = Math.min(avail, needed - gathered);
          if (take > 0) {
            chosenSources.push({ planet: s.planet, send: take });
            gathered += take;
          }
          if (gathered >= needed) break;
        }

        if (gathered < needed) continue;

        const usefulTurns = Math.max(0, Math.min(40, remainingTurns) - effectiveDist);
        let roi = 0;

        if (target.owner === 0) {
          const payback = target.growthRate * usefulTurns - needed;
          if (payback <= 0 && !isEndgame) continue;
          if (isLeadingLate && payback < 10) continue;

          // Anti-poach check: is an enemy planet dangerously close?
          const eDist = nearestEnemyDistance(target, view);
          const poachPenalty =
            enemyArrivalTurn > 0 && effectiveDist === enemyArrivalTurn + 1
              ? 1.55 // We are the poacher!
              : eDist <= effectiveDist
                ? 0.65
                : 1.15;

          roi =
            ((payback * 1.3 + target.growthRate * 7) / (needed + 4)) *
            (1 / (1 + effectiveDist * 0.08)) *
            poachPenalty;
        } else {
          // Enemy planet: capturing swings 2 * growthRate
          const swingGain = 2 * target.growthRate * usefulTurns - needed;
          if (isLeadingLate && needed > target.growthRate * 3) continue;
          roi =
            ((Math.max(0, swingGain) * 1.1 + target.growthRate * 11) / (needed + 3)) *
            (1 / (1 + effectiveDist * 0.07));
          if (step.ships <= 8) roi *= 1.35; // Cheap snipe bonus
        }

        if (!bestForTarget || roi > bestForTarget.score) {
          bestForTarget = {
            planet: target,
            score: roi,
            arrivalTurn: effectiveDist,
            needed,
            sources: chosenSources,
          };
        }
      }

      if (bestForTarget && bestForTarget.score > 0) {
        targetCandidates.push(bestForTarget);
      }
    }

    targetCandidates.sort((a, b) => b.score - a.score);

    for (const cand of targetCandidates) {
      // Re-verify availability before dispatching
      let totalAvail = 0;
      for (const s of cand.sources) {
        totalAvail += Math.min(builder.getAvailable(s.planet.id), s.send);
      }
      if (totalAvail < cand.needed) continue;

      let remaining = cand.needed;
      for (const s of cand.sources) {
        if (remaining <= 0) break;
        const avail = builder.getAvailable(s.planet.id);
        const toSend = Math.min(avail, s.send, remaining);
        if (toSend > 0) {
          remaining -= builder.send(s.planet.id, cand.planet.id, toSend);
        }
      }
    }

    // 3. Frontline Logistics: route surplus from safe rear planets toward frontline
    if (view.enemyPlanets.length > 0 && view.myPlanets.length > 1) {
      const distToEnemy = new Map<number, number>();
      let minFrontDist = Infinity;
      for (const p of view.myPlanets) {
        const d = nearestEnemyDistance(p, view);
        distToEnemy.set(p.id, d);
        if (d < minFrontDist) minFrontDist = d;
      }

      for (const p of view.myPlanets) {
        const myEDist = distToEnemy.get(p.id) ?? Infinity;
        if (myEDist <= minFrontDist + 3) continue; // Already frontline

        const avail = builder.getAvailable(p.id);
        if (avail < 8) continue;

        // Find closest friendly planet that is strictly closer to the enemy
        let bestRelay: Planet | null = null;
        let bestRelayScore = Infinity;
        for (const ally of view.myPlanets) {
          if (ally.id === p.id) continue;
          const allyEDist = distToEnemy.get(ally.id) ?? Infinity;
          if (allyEDist >= myEDist - 1) continue;
          const hop = view.distance(p.id, ally.id);
          if (hop >= remainingTurns) continue;
          const score = hop + allyEDist * 0.8;
          if (score < bestRelayScore) {
            bestRelayScore = score;
            bestRelay = ally;
          }
        }

        if (bestRelay) {
          builder.send(p.id, bestRelay.id, Math.floor(avail * 0.65));
        }
      }
    }

    return builder.build();
  },
};
