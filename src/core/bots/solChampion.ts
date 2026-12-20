import { simulatePlanetFuture } from '../future';
import type { Bot, BotGameView, Fleet, Order, Owner, Planet } from '../types';
import { OrderBuilder } from './utils';

type Arrival = { turn: number; us: number; them: number };
type Leg = { from: number; turn: number; ships: number };

interface Forecast {
  planet: Planet;
  events: Arrival[];
  steps: ReturnType<typeof simulatePlanetFuture>;
  firstGain: number;
  firstLoss: number;
  lastHostile: number;
}

interface Route {
  from: number;
  turn: number;
}

interface Window {
  turn: number;
  need: number;
  score: number;
}

// The added force arrives after growth, alongside (not after) the other fleets.
function landingNeed(f: Forecast, turn: number, hold: number): number {
  const before = f.steps[turn - 1];
  let ours = before.owner === 1 ? before.ships + f.planet.growthRate : 0;
  let theirs = before.owner === 2 ? before.ships + f.planet.growthRate : 0;
  const neutral = before.owner === 0 ? before.ships : 0;
  let i = 0;
  while (i < f.events.length && f.events[i].turn < turn) i++;
  if (f.events[i]?.turn === turn) {
    ours += f.events[i].us;
    theirs += f.events[i++].them;
  }
  let balance = ours - Math.max(neutral, theirs);
  let need = (before.owner === 1 ? 0 : 1) - balance;
  let last = turn;
  for (; i < f.events.length && f.events[i].turn <= hold; i++) {
    const e = f.events[i];
    balance += (e.turn - last) * f.planet.growthRate + e.us - e.them;
    need = Math.max(need, -balance);
    last = e.turn;
  }
  return Math.max(0, need);
}

// Replay a proposed wave at its actual ETAs. In particular, a small early fleet
// can be erased by a scheduled arrival before the rest of the wave lands.
function holds(f: Forecast, legs: Leg[], from: number, through: number): boolean {
  let owner: Owner = f.planet.owner;
  let ships = f.planet.ships;
  let last = 0;
  let i = 0;
  let j = 0;
  while (i < f.events.length || j < legs.length) {
    const turn = Math.min(f.events[i]?.turn ?? Infinity, legs[j]?.turn ?? Infinity);
    if (turn > through) break;
    if (turn > from && owner !== 1) return false;
    if (owner !== 0) ships += (turn - last) * f.planet.growthRate;
    let us = owner === 1 ? ships : 0;
    let them = owner === 2 ? ships : 0;
    const neutral = owner === 0 ? ships : 0;
    if (f.events[i]?.turn === turn) {
      us += f.events[i].us;
      them += f.events[i++].them;
    }
    while (legs[j]?.turn === turn) us += legs[j++].ships;
    if (us > Math.max(them, neutral)) {
      owner = 1;
      ships = us - Math.max(them, neutral);
    } else if (them > Math.max(us, neutral)) {
      owner = 2;
      ships = them - Math.max(us, neutral);
    } else if (neutral > Math.max(us, them)) {
      owner = 0;
      ships = neutral - Math.max(us, them);
    } else {
      ships = 0;
    }
    if (turn >= from && owner !== 1) return false;
    last = turn;
  }
  return owner === 1;
}

function decideOrders(view: BotGameView): Order[] {
  const left = view.maxTurns - view.turn;
  if (left <= 0 || !view.myPlanets.length) return [];

  const { planets } = view;
  const n = planets.length;
  const index = new Map(planets.map((p, i) => [p.id, i]));
  const mine = view.myPlanets.map(p => index.get(p.id)!);
  const enemies = view.enemyPlanets.map(p => index.get(p.id)!);
  const incoming: Fleet[][] = Array.from({ length: n }, () => []);
  for (const f of view.fleets) {
    const dst = index.get(f.destinationId);
    if (dst !== undefined && f.turnsRemaining > 0 && f.turnsRemaining <= left) {
      incoming[dst].push(f);
    }
  }

  const routes: Route[][] = [];
  const enemyETA: number[] = [];
  const friendlyETA: number[] = [];
  const pressure: number[] = [];
  const suddenStrike: number[] = [];
  for (const p of planets) {
    const options: Route[] = [];
    for (const from of mine) {
      if (planets[from].id === p.id) continue;
      const turn = Math.max(1, view.distance(planets[from].id, p.id));
      if (Number.isFinite(turn)) options.push({ from, turn });
    }
    options.sort((a, b) => a.turn - b.turn);
    routes.push(options);
    friendlyETA.push(p.owner === 1 ? 0 : options[0]?.turn ?? Infinity);
    let eta = Infinity;
    let local = 0;
    let rush = 0;
    for (const enemy of enemies) {
      const e = planets[enemy];
      if (e.id === p.id) continue;
      const t = Math.max(1, view.distance(e.id, p.id));
      if (t > left) continue;
      eta = Math.min(t, eta);
      const strikingPower = Math.max(0, e.ships - t * p.growthRate);
      local += strikingPower / (2 + t * t * 0.18);
      if (p.owner === 1 && mine.length === 1) rush = Math.max(rush, strikingPower);
      else if (t <= 14) rush = Math.max(rush, strikingPower * Math.min(0.92, (17 - t) / 12));
    }
    enemyETA.push(eta);
    pressure.push(local);
    suddenStrike.push(rush);
  }

  const forecasts = planets.map((planet, i): Forecast => {
    const grouped = new Map<number, Arrival>();
    let lastHostile = 0;
    let horizon = Math.min(left, routes[i].at(-1)?.turn ?? 0);
    for (const f of incoming[i]) {
      const turn = f.turnsRemaining;
      let event = grouped.get(turn);
      if (!event) grouped.set(turn, event = { turn, us: 0, them: 0 });
      if (f.owner === 1) event.us += f.ships;
      else {
        event.them += f.ships;
        lastHostile = Math.max(lastHostile, turn);
      }
      horizon = Math.max(horizon, turn);
    }
    const steps = simulatePlanetFuture(planet, incoming[i], horizon);
    const firstGain = steps.findIndex(s => s.owner === 1);
    return {
      planet,
      events: [...grouped.values()].sort((a, b) => a.turn - b.turn),
      steps,
      firstGain,
      firstLoss: firstGain < 0 ? Infinity : steps.find(s => s.turnOffset > firstGain && s.owner !== 1)?.turnOffset ?? Infinity,
      lastHostile,
    };
  });

  const builder = new OrderBuilder(view);
  const free = new Float64Array(n);
  const exposed = new Float64Array(n);
  for (const i of mine) {
    const { planet, events, steps, firstLoss } = forecasts[i];
    let surplus = planet.ships;
    for (const e of events) {
      if (e.them > 0) surplus = Math.min(surplus, steps[e.turn].ships);
    }
    // Keep a modest local counterattack reserve, separate from the hard reserve
    // required by fleets already on the board.
    exposed[i] = Math.ceil(Math.max(pressure[i] * 1.4, suddenStrike[i] * (mine.length === 1 ? 1 : 0.36)));
    let available = Math.min(surplus, planet.ships - exposed[i]);
    if (mine.length === 1 && firstLoss === Infinity) {
      // While we only have a homeworld, price a fresh strike on top of known
      // attacks; losing that production before our first landings is costly.
      for (const j of enemies) {
        const enemy = planets[j];
        const t = Math.max(1, view.distance(enemy.id, planet.id));
        if (t > left || t * planet.growthRate >= planet.ships + enemy.ships) continue;
        let residual = t < steps.length ? steps[t].ships : steps.at(-1)!.ships + (t - steps.length + 1) * planet.growthRate;
        for (const e of events) {
          if (e.turn > t && e.them > 0) residual = Math.min(residual, steps[e.turn].ships);
        }
        available = Math.min(available, residual - Math.floor(enemy.ships * 0.94));
      }
    }
    free[i] = firstLoss < Infinity ? 0 : Math.max(0, available);
  }

  function commit(to: number, legs: Leg[]): void {
    for (const leg of legs) {
      free[leg.from] -= builder.send(planets[leg.from].id, planets[to].id, leg.ships);
    }
  }

  function wave(to: number, turn: number, need: number, far: boolean): Leg[] | undefined {
    const eligible = routes[to].filter(r => r.turn <= turn && free[r.from] > 0);
    if (far) eligible.reverse();
    const legs: Leg[] = [];
    for (const { from, turn: eta } of eligible) {
      const ships = Math.min(free[from], need);
      legs.push({ from, turn: eta, ships });
      need -= ships;
      if (need <= 0) return far ? legs.reverse() : legs;
    }
    return undefined;
  }

  function verifiedWave(to: number, turn: number, need: number, hold: number): Leg[] | undefined {
    const f = forecasts[to];
    // Try a truly synchronous landing first, then check staggered waves at
    // their real ETAs. Never rely on a nearer donor launching on a later turn.
    if (f.events.length || f.planet.owner === 2) {
      let remaining = need;
      const together: Leg[] = [];
      for (const r of routes[to]) {
        if (r.turn !== turn || free[r.from] <= 0) continue;
        const ships = Math.min(remaining, free[r.from]);
        together.push({ from: r.from, turn, ships });
        remaining -= ships;
        if (remaining === 0) {
          if (holds(f, together, turn, hold)) return together;
          break;
        }
      }
    }
    const close = wave(to, turn, need, false);
    if (!close || holds(f, close, turn, hold)) return close;
    const late = wave(to, turn, need, true);
    if (late && holds(f, late, turn, hold)) return late;
    const padded = wave(to, turn, need + Math.max(2, Math.ceil(need * 0.12)), true);
    if (padded && holds(f, padded, turn, hold)) return padded;
    return undefined;
  }

  const covered = new Uint8Array(n);

  // Head-on lane counter-interception when fleetIntercept rule is active
  if (view.rules?.fleetIntercept) {
    const interceptedIds = new Set<number>();
    for (const i of mine) {
      const m = planets[i];
      const f = forecasts[i];
      const threats = incoming[i]
        .filter((ef) => ef.owner === 2 && ef.turnsRemaining >= 1 && !interceptedIds.has(ef.id))
        .sort((a, b) => a.turnsRemaining - b.turnsRemaining || b.ships - a.ships);
      for (const ef of threats) {
        const dist = view.distance(m.id, ef.sourceId);
        if (!Number.isFinite(dist) || dist <= 0) continue;
        const avail = builder.getAvailable(m.id);
        if (avail <= 0) break;
        const preservesPlanet = f.firstLoss < Infinity && avail >= ef.ships;
        const favorableTrade = free[i] >= ef.ships && ef.ships >= 6;
        if (preservesPlanet || favorableTrade) {
          const sent = builder.send(m.id, ef.sourceId, Math.min(avail, ef.ships));
          if (sent > 0) {
            interceptedIds.add(ef.id);
            free[i] = Math.max(0, free[i] - sent);
            if (preservesPlanet) {
              covered[i] = 1;
            }
          }
        }
      }
    }
  }

  const rescues = forecasts.flatMap((f, i) => f.firstLoss < Infinity && f.firstGain <= 8 ? [i] : []).sort((a, b) => {
    const priority = (i: number) => forecasts[i].firstLoss / (2 + planets[i].growthRate);
    return priority(a) - priority(b);
  });
  for (const i of rescues) {
    const f = forecasts[i];
    const need = Math.max(1, landingNeed(f, f.firstLoss, f.lastHostile));
    if (f.firstGain > 0 && need > 10 + 5 * planets[i].growthRate) continue;
    const extra = Math.min(18, Math.ceil(pressure[i] * 0.65) + 2 * planets[i].growthRate);
    const legs = verifiedWave(i, f.firstLoss, need + extra, f.lastHostile)
      ?? verifiedWave(i, f.firstLoss, need, f.lastHostile);
    if (legs) {
      commit(i, legs);
      covered[i] = 1;
    } else if (f.firstGain === 0 && f.firstLoss <= 2) {
      // An imminent, unsalvageable garrison can escape while it still can.
      free[i] = builder.getAvailable(planets[i].id);
    }
  }

  const expansion = view.neutralPlanets.length / n;
  function windows(to: number): Window[] {
    const f = forecasts[to];
    const result: Window[] = [];
    const options = routes[to];
    let pool = 0;
    for (let k = 0; k < options.length;) {
      const turn = options[k].turn;
      if (turn > left) break;
      const previousPool = pool;
      do { pool += free[options[k++].from]; } while (options[k]?.turn === turn);
      if (pool === previousPool) continue;
      const step = f.steps[turn];
      if (step.owner === 1) continue;
      const minimum = landingNeed(f, turn, f.lastHostile);
      if (minimum > pool) continue;
      const enemy = step.owner === 2;
      const payback = left - turn;
      const growth = f.planet.growthRate;
      const reaction = Math.max(0, turn - enemyETA[to] + 1);
      const contested = f.lastHostile > 0 || reaction > 0;
      const margin = contested && payback > 3
        ? Math.ceil(Math.min(38, growth * (1.8 + reaction * 0.68) + pressure[to] * 0.32)) : 0;
      const need = Math.min(pool, minimum + margin);
      if (!enemy && growth * payback <= step.ships) continue;

      // Judge the marginal economy, not just fleet size. Neutral conquest
      // burns ships; fighting an enemy usually trades them one for one.
      const investment = need * (enemy ? Math.min(0.86, 0.06 * payback) : 0.18);
      const attrition = enemy ? 0 : Math.min(step.ships, need);
      const value = growth * Math.min(enemy ? 21 : 32, payback) * (enemy ? 1.60 : 1);
      const reach = friendlyETA[to];
      const rival = enemyETA[to];
      const isolation = Number.isFinite(rival) ? Math.max(0, reach - rival) : 0;
      const contest = Math.min(80, pressure[to]) * (enemy ? 0.90 : 0.85)
        + isolation * (enemy ? 2.7 : 5.0) + Math.max(0, turn - (enemy ? 6 : 9)) * (enemy ? 5.2 : 2.9)
        + reaction * (enemy ? 2.2 : 1.8);
      const fight = f.planet.owner === 0 && f.lastHostile > 0 && !enemy ? reaction * 1.5 : 0;
      const frontier = Number.isFinite(rival) ? Math.max(0, 10 - rival) * Math.min(growth, 3) * 0.36 : 0;
      const harvest = enemy ? Math.min(16, need * 0.14) + (f.planet.owner === 0 ? 9 : 4) : 0;
      const score = (value - investment - attrition - contest - fight + frontier + harvest)
        / ((3.5 + turn) * (1 + need / (60 + 60 * (1 - expansion))));
      if (score > 0.65) result.push({ turn, need, score });
    }
    return result.sort((a, b) => b.score - a.score);
  }

  const targets: { to: number; score: number }[] = [];
  for (let to = 0; to < n; to++) {
    if (covered[to] || (planets[to].owner === 1 && forecasts[to].firstLoss === Infinity)) continue;
    const best = windows(to)[0];
    if (best) targets.push({ to, score: best.score });
  }
  targets.sort((a, b) => b.score - a.score);
  for (const { to } of targets) {
    const f = forecasts[to];
    for (const w of windows(to)) {
      const legs = verifiedWave(to, w.turn, w.need, Math.max(w.turn, f.lastHostile));
      if (!legs) continue;
      commit(to, legs);
      covered[to] = 1;
      break;
    }
  }

  // Let nearby stockpiles combine at a useful staging world. During expansion,
  // unclaimed growth also attracts reinforcements; once the map is settled,
  // allocate to fronts with reachable (and relatively weak) enemy garrisons.
  const demand = new Float64Array(n);
  const frontETA = new Float64Array(n).fill(Infinity);
  const supplied = new Float64Array(n);
  for (const i of mine) {
    if (enemyETA[i] + 2 < left) {
      frontETA[i] = enemyETA[i];
      demand[i] = 9 / (3 + enemyETA[i]) + Math.min(90, pressure[i]) / 65;
    }
    for (let j = 0; j < n; j++) {
      const dst = planets[j];
      if (dst.owner === 1 || covered[j]) continue;
      const t = Math.max(1, view.distance(planets[i].id, dst.id));
      if (t + 2 >= left) continue;
      const f = forecasts[j];
      const step = f.steps[t];
      if (!step || step.owner === 1) continue;
      if (step.owner === 0 && dst.growthRate * Math.min(25, left - t) < step.ships) continue;
      const value = (3 + dst.growthRate * (step.owner === 2 ? 3 : 2)) / (7 + step.ships * 0.14);
      demand[i] += value * 36 / ((3 + t) * (3 + t));
      frontETA[i] = Math.min(t, frontETA[i]);
    }
    supplied[i] = builder.getAvailable(planets[i].id) + incoming[i].reduce((sum, f) =>
      sum + (f.owner === 1 ? f.ships / (1 + f.turnsRemaining * 0.10) : 0), 0);
  }

  for (const i of mine) {
    const evac = forecasts[i].firstLoss <= 2 && !covered[i];
    if (free[i] < (evac ? 1 : 10)) continue;
    let best = -1;
    let bestScore = evac ? -Infinity : 0;
    for (const route of routes[i]) {
      const j = route.from;
      const hop = route.turn;
      if (forecasts[j].firstLoss < Infinity || hop > left) continue;
      if (!evac && (frontETA[j] + 1 >= frontETA[i] || hop + frontETA[j] + 2 >= left)) continue;
      const pull = demand[j] / (1 + supplied[j] / (110 + 6 * planets[j].growthRate));
      const progress = Math.min(14, frontETA[i] - frontETA[j]);
      const score = evac ? pull - hop * 0.14 : (pull - demand[i] * 0.70) * 2 + progress * 0.42 - hop * 0.23;
      if (score > bestScore) {
        best = j;
        bestScore = score;
      }
    }
    if (best >= 0) {
      const ships = evac ? free[i] : Math.floor(free[i] * 0.9);
      free[i] -= builder.send(planets[i].id, planets[best].id, ships);
      supplied[best] += ships;
    }
  }

  return builder.build();
}

export const solChampionBot: Bot = {
  info: {
    id: 'sol-champion',
    name: 'GPT-6.2 Sol 恒星',
    level: 7,
    tagline: 'Sol 独立设计的博弈均衡与前线调度算法',
    description: '由 GPT-6.2-Sol 独立编写的全局兵力势能场与同步打击AI',
    color: '#f59e0b',
  },
  decideOrders,
};
