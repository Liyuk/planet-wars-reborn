import { getSafeSurplus, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Order, Planet } from '../types';
import { OrderBuilder, nearestEnemyDistance } from './utils';

interface TimelineEntry {
  turnOffset: number;
  owner: 0 | 1 | 2;
  ships: number;
}

interface StrikePlan {
  target: Planet;
  arrivalTurn: number;
  needed: number;
  score: number;
  waitTurns: number;
  sources: Array<{ planet: Planet; dist: number }>;
}

/**
 * Computes exact ships Player 1 needs to land at `arrivalTurn` to own `planet`
 * at the end of `arrivalTurn`, avoiding the 3-way neutral battle trap.
 */
function exactShipsNeeded(
  planet: Planet,
  timeline: readonly TimelineEntry[],
  fleets: BotGameView['fleets'],
  arrivalTurn: number
): number | null {
  if (arrivalTurn <= 0 || arrivalTurn >= timeline.length) return null;

  const atArrival = timeline[arrivalTurn];
  if (!atArrival || atArrival.owner === 1) return null;

  const prev = timeline[arrivalTurn - 1];
  if (prev && prev.owner === 0 && atArrival.owner === 2) {
    let enemyArrivingAtT = 0;
    for (const f of fleets) {
      if (f.destinationId === planet.id && f.owner === 2 && f.turnsRemaining === arrivalTurn) {
        enemyArrivingAtT += f.ships;
      }
    }
    const neutralShips = prev.ships;
    if (enemyArrivingAtT > neutralShips) {
      if (neutralShips > planet.growthRate + 1) {
        return null;
      }
      return enemyArrivingAtT + 1;
    }
  }

  return atArrival.ships + 1;
}

export const hydrogenChampionBot: Bot = {
  info: {
    id: 'hydrogen-champion',
    name: 'Hydrogen-4 光矛',
    level: 7,
    tagline: 'Gemini Hydrogen 独立设计的时空推演算法',
    description:
      '由 Gemini-4-Hydrogen 独立编写的未来时间线精准狙击与协同集火AI',
    color: '#06b6d4',
  },

  decideOrders(view: BotGameView): Order[] {
    if (view.myPlanets.length === 0) return [];

    const remainingTurns = Math.max(1, view.maxTurns - view.turn);
    const horizon = Math.min(38, remainingTurns);
    const isEndgame = remainingTurns <= 15;

    // 0. Global strength & timeline precomputation
    let myTotalShips = 0;
    let enemyTotalShips = 0;
    let myGrowth = 0;
    let enemyGrowth = 0;

    for (const p of view.myPlanets) {
      myTotalShips += p.ships;
      myGrowth += p.growthRate;
    }
    for (const p of view.enemyPlanets) {
      enemyTotalShips += p.ships;
      enemyGrowth += p.growthRate;
    }
    for (const f of view.myFleets) myTotalShips += f.ships;
    for (const f of view.enemyFleets) enemyTotalShips += f.ships;

    const isAhead = myTotalShips > enemyTotalShips * 1.2 && myGrowth >= enemyGrowth;

    const timelines = new Map<number, TimelineEntry[]>();
    for (const p of view.planets) {
      timelines.set(p.id, simulatePlanetFuture(p, view.fleets, horizon));
    }

    const enemyInFlightFrom = new Map<number, number>();
    for (const f of view.enemyFleets) {
      enemyInFlightFrom.set(f.sourceId, (enemyInFlightFrom.get(f.sourceId) ?? 0) + f.ships);
    }

    // 1. Safe surplus with light, targeted proximity threat buffer
    const surplusLimits = new Map<number, number>();
    for (const p of view.myPlanets) {
      const safe = getSafeSurplus(p, view.fleets, Math.min(24, remainingTurns));

      let threatBuffer = 0;
      if (!isAhead && view.turn >= 6) {
        for (const e of view.enemyPlanets) {
          const d = view.distance(p.id, e.id);
          if (d <= 4 && d < remainingTurns) {
            const netThreat = Math.max(0, e.ships - d * p.growthRate);
            if (netThreat > 0) {
              threatBuffer += Math.ceil(netThreat * (d <= 2 ? 0.55 : 0.25));
            }
          }
        }
        threatBuffer = Math.min(threatBuffer, Math.floor(p.ships * 0.28));
      }

      surplusLimits.set(p.id, Math.max(0, safe - threatBuffer));
    }

    const builder = new OrderBuilder(view, surplusLimits);

    // 2. Proactive defense — only reinforce if the planet is actually saveable!
    const doomedPlanetIds = new Set<number>();
    for (const p of view.myPlanets) {
      const timeline = timelines.get(p.id);
      if (!timeline) continue;

      const fallStep = timeline.find((s) => s.turnOffset > 0 && s.owner !== 1);
      if (!fallStep) continue;

      const margin = fallStep.turnOffset <= 4 ? 2 : 1;
      const deficit = fallStep.ships + margin;

      const helpers = view.myPlanets
        .filter((h) => h.id !== p.id && builder.getAvailable(h.id) > 0)
        .map((h) => ({ planet: h, dist: view.distance(h.id, p.id) }))
        .filter((h) => h.dist <= fallStep.turnOffset)
        .sort((a, b) => a.dist - b.dist);

      const totalHelp = helpers.reduce((sum, h) => sum + builder.getAvailable(h.planet.id), 0);
      if (totalHelp < deficit) {
        doomedPlanetIds.add(p.id);
        continue;
      }

      let rem = deficit;
      for (const h of helpers) {
        if (rem <= 0) break;
        rem -= builder.send(h.planet.id, p.id, rem);
      }
    }

    // 3. Iterative dynamic allocation for timeline-aware sniping, poaching & multi-planet strikes
    // Re-evaluating with live availability ensures spending source S1 on target #1
    // immediately lets target #2 use source S2 instead of failing!
    const reserved = new Map<number, number>();
    const targetedIds = new Set<number>();

    const effectiveAvailable = (id: number) =>
      Math.max(0, builder.getAvailable(id) - (reserved.get(id) ?? 0));

    const candidateTargets = view.planets.filter(
      (dst) => dst.owner !== 1 || doomedPlanetIds.has(dst.id)
    );

    for (let iter = 0; iter < candidateTargets.length; iter++) {
      let bestPlan: StrikePlan | null = null;

      for (const dst of candidateTargets) {
        if (targetedIds.has(dst.id)) continue;
        const timeline = timelines.get(dst.id);
        if (!timeline) continue;

        const srcOptions = view.myPlanets
          .filter((s) => s.id !== dst.id && effectiveAvailable(s.id) > 0)
          .map((s) => ({ planet: s, dist: view.distance(s.id, dst.id) }))
          .filter((x) => x.dist < remainingTurns)
          .sort((a, b) => a.dist - b.dist);

        if (srcOptions.length === 0) continue;

        const candidateTurns = new Set<number>();
        for (const opt of srcOptions.slice(0, 7)) {
          candidateTurns.add(opt.dist);
        }
        for (const f of view.myFleets) {
          if (
            f.destinationId === dst.id &&
            f.turnsRemaining < remainingTurns &&
            f.turnsRemaining >= srcOptions[0].dist
          ) {
            candidateTurns.add(f.turnsRemaining);
          }
        }
        for (let t = 1; t < timeline.length - 1; t++) {
          if (timeline[t - 1].owner !== 2 && timeline[t].owner === 2) {
            const poachTurn = t + 1;
            if (poachTurn < remainingTurns && poachTurn >= srcOptions[0].dist) {
              candidateTurns.add(poachTurn);
            }
          }
        }

        for (const T of candidateTurns) {
          const needed = exactShipsNeeded(dst, timeline, view.fleets, T);
          if (needed === null) continue;

          const eligible = srcOptions.filter((s) => s.dist <= T).slice(0, 7);
          if (eligible.length === 0) continue;

          let pool = 0;
          const chosen: Array<{ planet: Planet; dist: number }> = [];
          for (const opt of eligible) {
            pool += effectiveAvailable(opt.planet.id);
            chosen.push(opt);
            if (pool >= needed) break;
          }

          if (pool < needed) continue;

          const atT = timeline[T];
          const isEnemy = atT.owner === 2;
          const paybackTurns = remainingTurns - T;
          if (paybackTurns <= 0) continue;

          if (isEndgame && !isEnemy && dst.growthRate * paybackTurns <= needed + 2) {
            continue;
          }

          const maxChosenDist = chosen[chosen.length - 1].dist;
          const waitTurns = Math.max(0, T - maxChosenDist);
          const isPoachTurn =
            T >= 2 && timeline[T - 2]?.owner !== 2 && timeline[T - 1]?.owner === 2;
          if (waitTurns > 0 && (!isPoachTurn || waitTurns > 2)) continue;

          const overkill = isEnemy && T <= 5 ? 1 : 0;
          const totalNeeded = needed + overkill;
          if (pool < totalNeeded) continue;

          const evalHorizon = Math.min(36, paybackTurns);
          const counterPunchBonus =
            isEnemy && (enemyInFlightFrom.get(dst.id) ?? 0) >= 15 ? 16 : 0;
          const poachBonus = isPoachTurn ? 14 : 0;

          const value =
            dst.growthRate * evalHorizon * (isEnemy ? 2.0 : 1.0) +
            (isEnemy ? 16 : 0) +
            counterPunchBonus +
            poachBonus;

          const effectiveCost = totalNeeded;
          const netGain = value - effectiveCost;
          const score = netGain / (T + 3.2);

          if (score > 1.2 && (!bestPlan || score > bestPlan.score)) {
            bestPlan = {
              target: dst,
              arrivalTurn: T,
              needed: totalNeeded,
              score,
              waitTurns,
              sources: chosen,
            };
          }
        }
      }

      if (!bestPlan) break;

      targetedIds.add(bestPlan.target.id);

      if (bestPlan.waitTurns > 0) {
        let rem = bestPlan.needed;
        for (const s of bestPlan.sources) {
          if (rem <= 0) break;
          const take = Math.min(rem, effectiveAvailable(s.planet.id));
          if (take > 0) {
            reserved.set(s.planet.id, (reserved.get(s.planet.id) ?? 0) + take);
            rem -= take;
          }
        }
        continue;
      }

      let rem = bestPlan.needed;
      const ordered = [...bestPlan.sources].sort((a, b) => b.dist - a.dist);
      for (const s of ordered) {
        if (rem <= 0) break;
        const gap = bestPlan.arrivalTurn - s.dist;
        const availForPlan = effectiveAvailable(s.planet.id);
        if (availForPlan <= 0) continue;
        if (ordered.length > 1 && bestPlan.target.owner === 2 && gap > 2) {
          // Hold closer source so fleets land together, and reserve its share so later iterations don't spend it
          const hold = Math.min(rem, availForPlan);
          reserved.set(s.planet.id, (reserved.get(s.planet.id) ?? 0) + hold);
          rem -= hold;
          continue;
        }
        const maxCanSend = Math.min(rem, availForPlan);
        if (maxCanSend > 0) {
          rem -= builder.send(s.planet.id, bestPlan.target.id, maxCanSend);
        }
      }
    }

    // 4. Rear-to-frontline logistics (disabled in endgame to preserve ships)
    if (!isEndgame && view.myPlanets.length >= 2 && view.enemyPlanets.length > 0) {
      const enemyDists = new Map<number, number>();
      for (const p of view.myPlanets) {
        enemyDists.set(p.id, nearestEnemyDistance(p, view));
      }

      for (const rear of view.myPlanets) {
        const avail = effectiveAvailable(rear.id);
        if (avail < 8) continue;

        const rearDist = enemyDists.get(rear.id) ?? Infinity;
        let bestFront: Planet | null = null;
        let bestScore = -Infinity;

        for (const front of view.myPlanets) {
          if (front.id === rear.id) continue;
          const frontDist = enemyDists.get(front.id) ?? Infinity;
          if (frontDist >= rearDist - 2) continue;

          const hopDist = view.distance(rear.id, front.id);
          if (hopDist >= remainingTurns - 3) continue;

          const score = (rearDist - frontDist) * 3.2 - hopDist * 1.3;
          if (score > bestScore) {
            bestScore = score;
            bestFront = front;
          }
        }

        if (bestFront && bestScore > 2) {
          builder.send(rear.id, bestFront.id, Math.floor(avail * 0.8));
        }
      }
    }

    return builder.build();
  },
};
