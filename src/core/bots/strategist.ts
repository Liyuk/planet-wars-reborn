import { getSafeSurplus, shipsNeededToCapture, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Planet } from '../types';
import { OrderBuilder, nearestEnemyDistance } from './utils';

export const strategistBot: Bot = {
  info: {
    id: 'strategist',
    name: 'Strategist · 运营调度',
    level: 5,
    tagline: '全局 ROI 评估、多星联合集火与后方兵力前送',
    description:
      'Combines multi-planet ship pooling, horizon ROI scoring, and rear-to-frontline logistics so interior production never sits idle.',
    color: '#06b6d4',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0) return [];

    const remainingTurns = Math.max(1, view.maxTurns - view.turn);
    const myTotalShips =
      view.myPlanets.reduce((s, p) => s + p.ships, 0) +
      view.myFleets.reduce((s, f) => s + f.ships, 0);
    const enemyTotalShips =
      view.enemyPlanets.reduce((s, p) => s + p.ships, 0) +
      view.enemyFleets.reduce((s, f) => s + f.ships, 0);
    const crushingAdvantage =
      view.enemyPlanets.length > 0 &&
      view.enemyPlanets.length <= 2 &&
      myTotalShips > enemyTotalShips * 3;

    const surplusLimits = new Map<number, number>();
    for (const p of view.myPlanets) {
      surplusLimits.set(p.id, getSafeSurplus(p, view.fleets, 24));
    }
    const builder = new OrderBuilder(view, surplusLimits);

    // 1. Urgent defense of threatened planets
    for (const p of view.myPlanets) {
      const timeline = simulatePlanetFuture(p, view.fleets, 20);
      const fallStep = timeline.find((s) => s.turnOffset > 0 && s.owner !== 1);
      if (!fallStep) continue;

      let deficit = fallStep.ships + 3;
      const helpers = view.myPlanets
        .filter((h) => h.id !== p.id && builder.getAvailable(h.id) > 0)
        .map((h) => ({ planet: h, dist: view.distance(h.id, p.id) }))
        .filter((h) => h.dist <= fallStep.turnOffset)
        .sort((a, b) => a.dist - b.dist);

      for (const h of helpers) {
        if (deficit <= 0) break;
        deficit -= builder.send(h.planet.id, p.id, deficit);
      }
    }

    // 2. Rank non-owned planets by global ROI and allow multi-planet pooling
    interface TargetCandidate {
      target: Planet;
      score: number;
      needOverride?: number;
      sources: Array<{ planet: Planet; dist: number; need: number }>;
    }

    const candidates: TargetCandidate[] = [];
    for (const dst of view.notMyPlanets) {
      const srcOptions = view.myPlanets
        .filter((s) => builder.getAvailable(s.id) > 0)
        .map((s) => ({ s, dist: view.distance(s.id, dst.id) }))
        .filter((x) => x.dist < remainingTurns)
        .sort((a, b) => a.dist - b.dist);

      if (srcOptions.length === 0) continue;

      // Evaluate single-source or pooled capture at the max distance of top-k sources
      let bestPlan: TargetCandidate | null = null;
      let poolShips = 0;
      const selected: Array<{ planet: Planet; dist: number; need: number }> = [];

      for (const opt of srcOptions.slice(0, 4)) {
        const avail = builder.getAvailable(opt.s.id);
        if (avail <= 0) continue;
        poolShips += avail;
        selected.push({ planet: opt.s, dist: opt.dist, need: avail });

        const rawNeeded = shipsNeededToCapture(dst, view.fleets, opt.dist);
        if (rawNeeded === null) {
          if (crushingAdvantage && dst.owner === 2) {
            const enRoute = view.myFleets
              .filter((f) => f.destinationId === dst.id)
              .reduce((sum, f) => sum + f.ships, 0);
            const overwhelmTarget = dst.ships * 3 + 30;
            if (enRoute < overwhelmTarget) {
              const finishNeed = Math.min(
                poolShips,
                Math.max(25, Math.ceil((dst.ships + dst.growthRate * opt.dist * 2) * 1.5))
              );
              bestPlan = {
                target: dst,
                score: 1000 - opt.dist,
                needOverride: finishNeed,
                sources: selected.map((x) => ({ ...x })),
              };
            }
          }
          break; // Already ours at that turn
        }

        const timeline = simulatePlanetFuture(dst, view.fleets, opt.dist);
        const ownerAtArrival = timeline[opt.dist]?.owner ?? dst.owner;
        const isEnemy = ownerAtArrival === 2 || dst.owner === 2;
        const baseMargin = isEnemy ? Math.max(2, Math.ceil(dst.growthRate * opt.dist * 0.6)) : 0;
        const margin = crushingAdvantage && isEnemy
          ? Math.max(baseMargin, Math.ceil(rawNeeded * 0.6) + 10)
          : baseMargin;
        const needed = rawNeeded + margin;

        if (poolShips >= needed) {
          const horizon = Math.min(36, remainingTurns - opt.dist);
          const value = dst.growthRate * horizon * (isEnemy ? 1.8 : 1.0) + (isEnemy ? 12 : 0);
          const roi = (value - needed) / (opt.dist + 4);
          if (roi > 2.0 || (crushingAdvantage && isEnemy)) {
            bestPlan = {
              target: dst,
              score: crushingAdvantage && isEnemy ? 1000 + roi : roi,
              needOverride: needed,
              sources: selected.map((x) => ({ ...x })),
            };
          }
          break;
        }
      }

      if (bestPlan) candidates.push(bestPlan);
    }

    candidates.sort((a, b) => b.score - a.score);

    for (const plan of candidates) {
      const maxDist = plan.sources[plan.sources.length - 1].dist;
      const needed = plan.needOverride ?? shipsNeededToCapture(plan.target, view.fleets, maxDist);
      if (needed === null) continue;

      // Check current availability still covers needed
      const currentPool = plan.sources.reduce((sum, s) => sum + builder.getAvailable(s.planet.id), 0);
      if (currentPool < needed) continue;

      let rem = needed;
      for (const s of plan.sources) {
        if (rem <= 0) break;
        rem -= builder.send(s.planet.id, plan.target.id, rem);
      }
    }

    // 3. Rear-to-frontline forwarding
    if (view.myPlanets.length >= 2 && view.enemyPlanets.length > 0 && remainingTurns > 10) {
      const enemyDists = new Map<number, number>();
      for (const p of view.myPlanets) {
        enemyDists.set(p.id, nearestEnemyDistance(p, view));
      }

      for (const rear of view.myPlanets) {
        const avail = builder.getAvailable(rear.id);
        if (avail < 10) continue;

        const rearDist = enemyDists.get(rear.id) ?? Infinity;
        // Find a friendly planet meaningfully closer to the enemy
        let bestFront: Planet | null = null;
        let bestScore = -Infinity;

        for (const front of view.myPlanets) {
          if (front.id === rear.id) continue;
          const frontDist = enemyDists.get(front.id) ?? Infinity;
          if (frontDist >= rearDist - 2) continue;

          const hopDist = view.distance(rear.id, front.id);
          if (hopDist >= remainingTurns - 2) continue;

          const score = (rearDist - frontDist) * 3 - hopDist * 1.4;
          if (score > bestScore) {
            bestScore = score;
            bestFront = front;
          }
        }

        if (bestFront && bestScore > 2) {
          builder.send(rear.id, bestFront.id, Math.floor(avail * 0.75));
        }
      }
    }

    return builder.build();
  },
};
