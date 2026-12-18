import { getSafeSurplus, shipsNeededToCapture, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Planet } from '../types';
import { OrderBuilder, nearestEnemyDistance } from './utils';

export const overlordBot: Bot = {
  info: {
    id: 'overlord',
    name: 'Lv.6 Overlord · 星海统帅',
    level: 6,
    tagline: '动态威胁缓冲、多星同步合击、反击抓弱与残局保全',
    description:
      'Grandmaster AI featuring proximity threat buffers, synchronized multi-planet strikes, counter-punching exposed enemy worlds, and endgame ship preservation.',
    color: '#a855f7',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0) return [];

    const remainingTurns = Math.max(1, view.maxTurns - view.turn);
    const isEndgame = remainingTurns <= 12;

    // 1. Compute safe surplus minus a dynamic proximity threat buffer on frontline planets
    const surplusLimits = new Map<number, number>();
    for (const p of view.myPlanets) {
      const safe = getSafeSurplus(p, view.fleets, 26);

      let threatBuffer = 0;
      for (const e of view.enemyPlanets) {
        const d = view.distance(p.id, e.id);
        if (d <= 5) {
          // Reserve a fraction of nearby enemy's immediate strike capacity
          threatBuffer += Math.ceil(e.ships * Math.max(0.15, (6 - d) * 0.08));
        }
      }
      // Cap threat buffer so we don't freeze completely when ahead
      threatBuffer = Math.min(threatBuffer, Math.floor(p.ships * 0.45));
      surplusLimits.set(p.id, Math.max(0, safe - threatBuffer));
    }

    const builder = new OrderBuilder(view, surplusLimits);

    // 2. Proactive defense of threatened planets (including 1-turn buffer)
    for (const p of view.myPlanets) {
      const timeline = simulatePlanetFuture(p, view.fleets, 22);
      const fallStep = timeline.find((s) => s.turnOffset > 0 && s.owner !== 1);
      if (!fallStep) continue;

      let deficit = fallStep.ships + 4;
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

    // 3. Detect counter-punch opportunities: enemy planets weakened by large outgoing fleets
    const enemyInFlightFrom = new Map<number, number>();
    for (const f of view.enemyFleets) {
      enemyInFlightFrom.set(f.sourceId, (enemyInFlightFrom.get(f.sourceId) ?? 0) + f.ships);
    }

    // 4. Score targets with synchronized multi-planet strike planning
    interface StrikePlan {
      target: Planet;
      arrivalTurn: number;
      score: number;
      sources: Array<{ planet: Planet; dist: number }>;
    }

    const plans: StrikePlan[] = [];
    for (const dst of view.notMyPlanets) {
      const srcOptions = view.myPlanets
        .filter((s) => builder.getAvailable(s.id) > 0)
        .map((s) => ({ planet: s, dist: view.distance(s.id, dst.id) }))
        .filter((x) => x.dist < remainingTurns)
        .sort((a, b) => a.dist - b.dist);

      if (srcOptions.length === 0) continue;

      let pool = 0;
      const chosen: Array<{ planet: Planet; dist: number }> = [];

      for (const opt of srcOptions.slice(0, 5)) {
        pool += builder.getAvailable(opt.planet.id);
        chosen.push(opt);

        const needed = shipsNeededToCapture(dst, view.fleets, opt.dist);
        if (needed === null) break;

        if (pool >= needed) {
          const timeline = simulatePlanetFuture(dst, view.fleets, opt.dist);
          const ownerAtArrival = timeline[opt.dist]?.owner ?? dst.owner;
          const isEnemy = ownerAtArrival === 2;

          // Endgame preservation: only take targets that pay back before maxTurns or flip enemy planets cheaply
          const paybackTurns = remainingTurns - opt.dist;
          if (isEndgame && !isEnemy && dst.growthRate * paybackTurns <= needed + 2) {
            break;
          }

          const counterPunchBonus = isEnemy && (enemyInFlightFrom.get(dst.id) ?? 0) >= 20 ? 18 : 0;
          const horizon = Math.min(40, paybackTurns);
          const value =
            dst.growthRate * horizon * (isEnemy ? 2.0 : 1.0) +
            (isEnemy ? 16 : 0) +
            counterPunchBonus;

          const netGain = value - needed;
          const score = netGain / (opt.dist + 3.5);

          if (score > 1.8) {
            plans.push({
              target: dst,
              arrivalTurn: opt.dist,
              score,
              sources: chosen.map((c) => ({ ...c })),
            });
          }
          break;
        }
      }
    }

    plans.sort((a, b) => b.score - a.score);

    for (const plan of plans) {
      const needed = shipsNeededToCapture(plan.target, view.fleets, plan.arrivalTurn);
      if (needed === null) continue;

      const currentPool = plan.sources.reduce((s, x) => s + builder.getAvailable(x.planet.id), 0);
      if (currentPool < needed) continue;

      // Synchronized launch:
      // Sources whose dist === arrivalTurn launch now; closer sources wait unless needed immediately
      // Wait: if we wait for closer sources, enemy might reinforce, OR if we launch all together when
      // maxDist - minDist <= 2, they land almost simultaneously. For larger gaps, hold closer sources
      // if the farthest source is launching now and the target is an enemy planet, OR launch all if
      // total ships from immediate-launchers aren't wasted.
      // Actually, in Planet Wars, if we only launch the farthest source(s) at `dist === arrivalTurn`,
      // we need to make sure the closer sources will still be ready later. Even simpler & super effective:
      // launch now from all sources within `arrivalTurn - 2 <= dist <= arrivalTurn`, and if all sources
      // are needed, launch together so the target is overwhelmed in a tight 1-2 turn window.
      let rem = needed;
      // Prefer launching farthest sources first so closer sources can follow or stay flexible
      const ordered = [...plan.sources].sort((a, b) => b.dist - a.dist);
      for (const s of ordered) {
        if (rem <= 0) break;
        const gap = plan.arrivalTurn - s.dist;
        // If this is a multi-source strike on an enemy planet and a closer source is >2 turns faster,
        // wait until `plan.arrivalTurn` shrinks to `s.dist + 2` so fleets arrive together!
        if (ordered.length > 1 && plan.target.owner === 2 && gap > 2) {
          continue;
        }
        rem -= builder.send(s.planet.id, plan.target.id, rem);
      }
    }

    // 5. Rear-to-frontline forwarding (disabled in late endgame to preserve ships)
    if (!isEndgame && view.myPlanets.length >= 2 && view.enemyPlanets.length > 0) {
      const enemyDists = new Map<number, number>();
      for (const p of view.myPlanets) {
        enemyDists.set(p.id, nearestEnemyDistance(p, view));
      }

      for (const rear of view.myPlanets) {
        const avail = builder.getAvailable(rear.id);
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
