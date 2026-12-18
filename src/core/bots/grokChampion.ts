import { getSafeSurplus, shipsNeededToCapture, simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Planet } from '../types';
import { OrderBuilder, nearestEnemyDistance } from './utils';

export const grokChampionBot: Bot = {
  info: {
    id: 'grok-champion',
    name: 'Nova-X 渊星',
    level: 7,
    tagline: '高机动多线压制与动态ROI夺星算法',
    description: '侧翼包抄、前线压迫与残局收割的高阶对抗AI',
    color: '#a855f7',
  },
  decideOrders(view: BotGameView) {
    if (view.myPlanets.length === 0) return [];

    const remainingTurns = Math.max(1, view.maxTurns - view.turn);
    const isEndgame = remainingTurns <= 14;
    const isEarlyGame = view.turn <= 14;

    // Precompute global strength metrics
    let myTotalShips = 0;
    let myGrowth = 0;
    for (const p of view.myPlanets) {
      myTotalShips += p.ships;
      myGrowth += p.growthRate;
    }
    for (const f of view.myFleets) myTotalShips += f.ships;

    let enemyTotalShips = 0;
    let enemyGrowth = 0;
    for (const p of view.enemyPlanets) {
      enemyTotalShips += p.ships;
      enemyGrowth += p.growthRate;
    }
    for (const f of view.enemyFleets) enemyTotalShips += f.ships;

    const shipRatio = enemyTotalShips > 0 ? myTotalShips / enemyTotalShips : 2.0;
    const growthAdvantage = myGrowth - enemyGrowth;

    // Track enemy fleets in flight per source and destination
    const enemyInFlightFrom = new Map<number, number>();
    const enemyArrivalsByDest = new Map<number, number[]>();
    for (const f of view.enemyFleets) {
      enemyInFlightFrom.set(f.sourceId, (enemyInFlightFrom.get(f.sourceId) ?? 0) + f.ships);
      const list = enemyArrivalsByDest.get(f.destinationId);
      if (list) list.push(f.turnsRemaining);
      else enemyArrivalsByDest.set(f.destinationId, [f.turnsRemaining]);
    }

    // 1. Compute safe surplus and dynamic frontline threat buffer
    const surplusLimits = new Map<number, number>();
    const doomedPlanets = new Set<number>();

    for (const p of view.myPlanets) {
      const timeline = simulatePlanetFuture(p, view.fleets, 24);
      const fallsWithoutHelp = timeline.some((s) => s.turnOffset > 0 && s.owner !== 1);
      const safe = getSafeSurplus(p, view.fleets, 24);

      if (fallsWithoutHelp && safe === 0) {
        doomedPlanets.add(p.id);
      }

      let threatBuffer = 0;
      if (!isEndgame) {
        for (const e of view.enemyPlanets) {
          const d = view.distance(p.id, e.id);
          if (d <= 5) {
            const pressureScale = shipRatio > 1.25 ? 0.05 : 0.08;
            threatBuffer += Math.ceil(e.ships * Math.max(0.12, (6 - d) * pressureScale));
          }
        }
        const maxReserveFrac = isEarlyGame ? 0.28 : 0.42;
        threatBuffer = Math.min(threatBuffer, Math.floor(p.ships * maxReserveFrac));
      }

      surplusLimits.set(p.id, Math.max(0, safe - threatBuffer));
    }

    const builder = new OrderBuilder(view, surplusLimits);

    // 2. Proactive defense of threatened friendly planets
    for (const p of view.myPlanets) {
      const timeline = simulatePlanetFuture(p, view.fleets, 22);
      const fallStep = timeline.find((s) => s.turnOffset > 0 && s.owner !== 1);
      if (!fallStep) continue;

      const deficitNeeded = fallStep.ships + 3;
      const planetValue = p.growthRate * Math.min(28, remainingTurns) + 12;

      // Only defend if it's worth saving and we have helpers within reach
      const helpers = view.myPlanets
        .filter((h) => h.id !== p.id && builder.getAvailable(h.id) > 0)
        .map((h) => ({ planet: h, dist: view.distance(h.id, p.id) }))
        .filter((h) => h.dist <= fallStep.turnOffset)
        .sort((a, b) => a.dist - b.dist);

      const totalHelpAvail = helpers.reduce((acc, h) => acc + builder.getAvailable(h.planet.id), 0);

      if (totalHelpAvail >= deficitNeeded && deficitNeeded <= planetValue * 1.4) {
        let rem = deficitNeeded;
        for (const h of helpers) {
          if (rem <= 0) break;
          rem -= builder.send(h.planet.id, p.id, rem);
        }
      } else if (doomedPlanets.has(p.id) && p.ships > 0 && fallStep.turnOffset <= 2) {
        // Evacuate ships from a planet that is guaranteed to fall next turn so they aren't wasted
        let evacTarget: Planet | null = null;
        let bestDist = Infinity;
        for (const ally of view.myPlanets) {
          if (ally.id === p.id || doomedPlanets.has(ally.id)) continue;
          const d = view.distance(p.id, ally.id);
          if (d < bestDist && d < remainingTurns) {
            bestDist = d;
            evacTarget = ally;
          }
        }
        if (evacTarget) {
          // Temporarily bypass surplus limit for evacuation by using direct knowledge?
          // OrderBuilder caps by surplusLimits, so we only evacuate what's in builder;
          // that's safe and clean.
          builder.send(p.id, evacTarget.id, builder.getAvailable(p.id));
        }
      }
    }

    // 3. Evaluate offensive & expansion targets with dynamic ROI and snipe timing
    interface StrikePlan {
      target: Planet;
      arrivalTurn: number;
      score: number;
      isSnipe: boolean;
      sources: Array<{ planet: Planet; dist: number }>;
    }

    const plans: StrikePlan[] = [];
    const enemyCenterDist = new Map<number, number>();
    for (const dst of view.notMyPlanets) {
      enemyCenterDist.set(dst.id, nearestEnemyDistance(dst, view));
    }

    for (const dst of view.notMyPlanets) {
      const srcOptions = view.myPlanets
        .filter((s) => builder.getAvailable(s.id) > 0)
        .map((s) => ({ planet: s, dist: view.distance(s.id, dst.id) }))
        .filter((x) => x.dist < remainingTurns)
        .sort((a, b) => a.dist - b.dist);

      if (srcOptions.length === 0) continue;

      // Candidate arrival turns:
      // - Immediate arrival from each prefix of nearest sources
      // - Plus 1 turn after any enemy fleet arrives at a neutral planet (coordinated snipe!)
      const enemyArrivals = enemyArrivalsByDest.get(dst.id) ?? [];
      const candidateTurns = new Set<number>();

      let pool = 0;
      const prefixSources: Array<{ planet: Planet; dist: number }> = [];
      for (const opt of srcOptions.slice(0, 5)) {
        pool += builder.getAvailable(opt.planet.id);
        prefixSources.push(opt);

        const needed = shipsNeededToCapture(dst, view.fleets, opt.dist);
        if (needed === null) {
          // Already ours at this turn
          break;
        }
        if (pool >= needed) {
          candidateTurns.add(opt.dist);
          break;
        }
      }

      // Also check snipe window: 1 turn after enemy clears a neutral planet
      if (dst.owner === 0 && enemyArrivals.length > 0) {
        for (const ea of enemyArrivals) {
          const snipeTurn = ea + 1;
          if (snipeTurn < remainingTurns && snipeTurn >= srcOptions[0].dist) {
            candidateTurns.add(snipeTurn);
          }
        }
      }

      let bestPlanForTarget: StrikePlan | null = null;

      for (const arrivalTurn of candidateTurns) {
        const needed = shipsNeededToCapture(dst, view.fleets, arrivalTurn);
        if (needed === null) continue;

        const eligibleSources = srcOptions.filter((s) => s.dist <= arrivalTurn).slice(0, 5);
        const eligiblePool = eligibleSources.reduce(
          (sum, s) => sum + builder.getAvailable(s.planet.id),
          0
        );
        if (eligiblePool < needed) continue;

        const timeline = simulatePlanetFuture(dst, view.fleets, arrivalTurn);
        const ownerAtArrival = timeline[arrivalTurn]?.owner ?? dst.owner;
        const isEnemy = ownerAtArrival === 2;
        const paybackTurns = remainingTurns - arrivalTurn;

        if (isEndgame && !isEnemy && dst.growthRate * paybackTurns <= needed + 2) {
          continue;
        }

        // Dynamic ROI calculation
        const horizon = Math.min(38, paybackTurns);
        const growthMultiplier = isEnemy ? 2.1 : isEarlyGame ? 1.25 : 1.05;
        const counterPunchBonus =
          isEnemy && (enemyInFlightFrom.get(dst.id) ?? 0) >= 16 ? 20 : 0;
        const isSnipe = dst.owner === 0 && enemyArrivals.some((ea) => arrivalTurn === ea + 1);
        const snipeBonus = isSnipe ? 22 : 0;

        // Pressure bonus: reward attacking enemy planets or contesting frontline neutrals
        const eDist = enemyCenterDist.get(dst.id) ?? 10;
        const frontPressureBonus =
          isEnemy ? 16 : eDist <= 6 && growthAdvantage >= 0 ? 6 : 0;

        const value =
          dst.growthRate * horizon * growthMultiplier +
          frontPressureBonus +
          counterPunchBonus +
          snipeBonus;

        const netGain = value - needed;
        if (netGain <= 0) continue;

        // ROI efficiency + tempo weighting (without squaring netGain)
        const efficiencyBonus = Math.min(0.5, (dst.growthRate / Math.max(1, needed)) * 2.0);
        const tempoScore = netGain / (arrivalTurn + 3.4);
        const score = tempoScore * (1 + efficiencyBonus);

        if (score > 1.6 && (!bestPlanForTarget || score > bestPlanForTarget.score)) {
          bestPlanForTarget = {
            target: dst,
            arrivalTurn,
            score,
            isSnipe,
            sources: eligibleSources,
          };
        }
      }

      if (bestPlanForTarget) {
        plans.push(bestPlanForTarget);
      }
    }

    plans.sort((a, b) => b.score - a.score);

    // 4. Execute top plans with synchronized launch timing
    for (const plan of plans) {
      const needed = shipsNeededToCapture(plan.target, view.fleets, plan.arrivalTurn);
      if (needed === null) continue;

      const currentPool = plan.sources.reduce(
        (sum, s) => sum + builder.getAvailable(s.planet.id),
        0
      );
      if (currentPool < needed) continue;

      let rem = needed;
      const ordered = [...plan.sources].sort((a, b) => b.dist - a.dist);

      for (const s of ordered) {
        if (rem <= 0) break;
        const gap = plan.arrivalTurn - s.dist;

        // For neutral snipes, hold closer sources if they would arrive before the enemy clears the neutral
        if (plan.isSnipe && gap > 1) {
          continue;
        }
        rem -= builder.send(s.planet.id, plan.target.id, rem);
      }
    }

    // 5. Rear-to-frontline logistics (disabled in endgame)
    if (!isEndgame && view.myPlanets.length >= 2 && view.enemyPlanets.length > 0) {
      const enemyDists = new Map<number, number>();
      for (const p of view.myPlanets) {
        enemyDists.set(p.id, nearestEnemyDistance(p, view));
      }

      for (const rear of view.myPlanets) {
        const avail = builder.getAvailable(rear.id);
        if (avail < 7) continue;

        const rearDist = enemyDists.get(rear.id) ?? Infinity;
        let bestFront: Planet | null = null;
        let bestScore = -Infinity;

        for (const front of view.myPlanets) {
          if (front.id === rear.id || doomedPlanets.has(front.id)) continue;
          const frontDist = enemyDists.get(front.id) ?? Infinity;
          if (frontDist >= rearDist - 2) continue;

          const hopDist = view.distance(rear.id, front.id);
          if (hopDist >= remainingTurns - 3) continue;

          const score = (rearDist - frontDist) * 3.4 - hopDist * 1.25;
          if (score > bestScore) {
            bestScore = score;
            bestFront = front;
          }
        }

        if (bestFront && bestScore > 2) {
          builder.send(rear.id, bestFront.id, Math.floor(avail * 0.85));
        }
      }
    }

    return builder.build();
  },
};
