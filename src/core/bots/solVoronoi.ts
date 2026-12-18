import type { Bot, BotGameView, Order, Owner, Planet } from '../types';
import { OrderBuilder } from './utils';

interface Arrival {
  eta: number;
  friendly: number;
  hostile: number;
  ownerAfter: Owner;
  shipsAfter: number;
}

interface Route {
  from: number;
  eta: number;
}

interface Landing {
  need: number;
  hostile: boolean;
  friendlyAlready: number;
}

interface Window {
  eta: number;
  need: number;
  immediate: number;
  spread: number;
  score: number;
}

const WAVE_LEAD = 4;

function forecast(planet: Planet, arrivals: Arrival[]): void {
  let owner = planet.owner;
  let ships = planet.ships;
  let last = 0;
  for (const event of arrivals) {
    if (owner !== 0) ships += (event.eta - last) * planet.growthRate;
    const us = event.friendly + (owner === 1 ? ships : 0);
    const them = event.hostile + (owner === 2 ? ships : 0);
    const neutral = owner === 0 ? ships : 0;
    // At a tie the incumbent keeps the planet with zero ships, as in stepTurn.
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
    event.ownerAfter = owner;
    event.shipsAfter = ships;
    last = event.eta;
  }
}

function landing(planet: Planet, arrivals: Arrival[], eta: number): Landing {
  let owner = planet.owner;
  let ships = planet.ships;
  let last = 0;
  let i = 0;
  for (; i < arrivals.length && arrivals[i].eta < eta; i++) {
    ({ ownerAfter: owner, shipsAfter: ships, eta: last } = arrivals[i]);
  }
  if (owner !== 0) ships += (eta - last) * planet.growthRate;
  let us = owner === 1 ? ships : 0;
  let them = owner === 2 ? ships : 0;
  let friendlyAlready = 0;
  if (arrivals[i]?.eta === eta) {
    friendlyAlready = arrivals[i].friendly;
    us += friendlyAlready;
    them += arrivals[i++].hostile;
  }
  // Simultaneous three-way combat subtracts the largest rival, not their sum.
  let margin = us - Math.max(them, owner === 0 ? ships : 0);
  let need = (owner === 1 ? 0 : 1) - margin;
  last = eta;
  for (; i < arrivals.length; i++) {
    const e = arrivals[i];
    margin += (e.eta - last) * planet.growthRate + e.friendly - e.hostile;
    need = Math.max(need, -margin);
    last = e.eta;
  }
  return { need: Math.max(0, need), hostile: owner === 2, friendlyAlready };
}

function decideOrders(view: BotGameView): Order[] {
  const left = view.maxTurns - view.turn;
  if (left <= 0 || view.myPlanets.length === 0) return [];

  const { planets } = view;
  const n = planets.length;
  const index = new Map(planets.map((p, i) => [p.id, i]));
  const mine: number[] = [];
  const enemies: number[] = [];
  const targets: number[] = [];
  for (let i = 0; i < n; i++) {
    if (planets[i].owner === 1) mine.push(i);
    else {
      targets.push(i);
      if (planets[i].owner === 2) enemies.push(i);
    }
  }

  const distance = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      distance[i][j] = distance[j][i] = Math.max(1, view.distance(planets[i].id, planets[j].id));
    }
  }

  const grouped = planets.map(() => new Map<number, Arrival>());
  for (const f of view.fleets) {
    const to = index.get(f.destinationId);
    const eta = f.turnsRemaining;
    if (to === undefined || eta <= 0 || eta > left) continue;
    let event = grouped[to].get(eta);
    if (!event) {
      event = { eta, friendly: 0, hostile: 0, ownerAfter: 0, shipsAfter: 0 };
      grouped[to].set(eta, event);
    }
    if (f.owner === 1) event.friendly += f.ships;
    else event.hostile += f.ships;
  }
  const arrivals = grouped.map((g, i) => {
    const events = [...g.values()].sort((a, b) => a.eta - b.eta);
    forecast(planets[i], events);
    return events;
  });

  const routes: Route[][] = [];
  const frontETA = new Float64Array(n);
  const edge = new Float64Array(n);
  const pressure = new Float64Array(n);
  const threat = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = distance[i];
    let ours = Infinity;
    let theirs = Infinity;
    let otherEnemy = Infinity;
    const options: Route[] = [];
    for (const j of mine) {
      const eta = d[j];
      ours = Math.min(ours, eta);
      if (j !== i && eta <= left) options.push({ from: j, eta });
    }
    options.sort((a, b) => a.eta - b.eta || planets[b.from].ships - planets[a.from].ships);
    routes.push(options);
    for (const j of enemies) {
      const eta = d[j];
      theirs = Math.min(theirs, eta);
      if (j === i || eta > left) continue;
      otherEnemy = Math.min(otherEnemy, eta);
      const surplus = Math.max(0, planets[j].ships - planets[i].growthRate * eta);
      // Discount speculative raids across wide cells; real inbound fleets are priced separately.
      pressure[i] = Math.max(pressure[i], surplus / (1 + eta * 0.22));
      threat[i] = Math.max(threat[i], surplus);
    }
    frontETA[i] = otherEnemy;
    // Positive inside our travel-time Voronoi cell, near zero on the seam.
    edge[i] = theirs === Infinity ? 1 : (theirs - ours) / (3 + theirs + ours);
  }

  const limits = new Map<number, number>();
  const firstLoss = new Float64Array(n).fill(Infinity);
  const rescueNeed = new Float64Array(n);
  for (const i of mine) {
    const p = planets[i];
    let balance = p.ships;
    let minimum = balance;
    let last = 0;
    // As long as this planet stays ours, the signed garrison is linear in departures.
    for (const e of arrivals[i]) {
      balance += (e.eta - last) * p.growthRate + e.friendly - e.hostile;
      minimum = Math.min(minimum, balance);
      if (balance < 0 && firstLoss[i] === Infinity) firstLoss[i] = e.eta;
      last = e.eta;
    }
    rescueNeed[i] = Math.max(0, -minimum);
    const speculative = mine.length === 1 ? threat[i] * 0.9 : pressure[i] * 0.8;
    limits.set(p.id, Math.max(0, Math.min(minimum, p.ships - Math.ceil(speculative))));
  }
  const builder = new OrderBuilder(view, limits);
  const pledged = new Float64Array(n);
  const room = (i: number) => builder.getAvailable(planets[i].id) - pledged[i];
  const reinforced = new Uint8Array(n);
  const inboundRelay = new Float64Array(n);
  const threatened = mine.filter(i => rescueNeed[i] > 0);
  threatened.sort((a, b) => firstLoss[a] - firstLoss[b] || planets[b].growthRate - planets[a].growthRate);
  for (const i of threatened) {
    let need = rescueNeed[i] + Math.min(3, planets[i].growthRate);
    let capacity = 0;
    for (const r of routes[i]) {
      if (r.eta > firstLoss[i]) break;
      capacity += room(r.from);
    }
    if (capacity < rescueNeed[i]) continue;
    need = Math.min(capacity, need);
    for (const r of routes[i]) {
      if (need <= 0 || r.eta > firstLoss[i]) break;
      need -= builder.send(planets[r.from].id, planets[i].id, Math.min(need, room(r.from)));
    }
    reinforced[i] = 1;
  }

  function bestWindow(i: number): Window | undefined {
    const p = planets[i];
    const events = arrivals[i];
    let best: Window | undefined;
    let previous = -1;
    let alreadyWon = -1;
    // If an existing expedition wins and then holds, don't buy the same planet twice.
    for (const e of events) {
      if (e.ownerAfter === 1) {
        if (alreadyWon < 0) alreadyWon = e.eta;
      } else alreadyWon = -1;
    }
    if (alreadyWon >= 0) return undefined;

    const options = routes[i];
    for (let k = 0; k < options.length; k++) {
      const eta = options[k].eta;
      if (eta === previous) continue;
      previous = eta;
      let immediate = 0;
      let capacity = 0;
      for (let j = k; j < options.length && options[j].eta === eta; j++) immediate += room(options[j].from);
      if (immediate <= 0) continue;
      for (let j = k - 1; j >= 0 && options[j].eta >= eta - WAVE_LEAD; j--) capacity += room(options[j].from);
      const pick = landing(p, events, eta);
      if (pick.need <= 0 || pick.need > immediate + capacity) continue;
      const contested = 1 - Math.abs(edge[i]);
      const response = frontETA[i];
      const remaining = left - eta;
      const cushion = response <= remaining
        ? Math.ceil(Math.min(24, pressure[i] * (pick.hostile ? 1.05 : 0.6)) * contested)
        : 0;
      const need = pick.need + cushion;
      if (need > immediate + capacity) continue;
      const income = p.growthRate * Math.min(remaining, 42);
      const foothold = (remaining > 10 ? 6 : 0) * contested;
      let value: number;
      if (pick.hostile) {
        // Hostile garrison casualties trade one for one, unlike neutral casualties,
        // but concentrate on targets we can hold against a local response.
        value = (2 * income + foothold + 5) / (13 + need * 0.78 + pressure[i]);
      } else {
        const affinity = 1 + 0.6 * edge[i] + 0.13 * contested;
        if (income + foothold <= need && remaining < 35) continue;
        value = (income + foothold) * affinity / (4 + need);
      }
      value *= 8 / (8 + eta);
      value *= 1 + Math.min(1, pick.friendlyAlready / need) * 0.95;
      const delayed = Math.max(0, need - immediate);
      // Shorter routes wait to launch. Only credit current surplus, not future growth.
      if (delayed === 0 || immediate + pick.friendlyAlready >= need * 0.32) {
        const score = value * (1 - 0.55 * delayed / need);
        if (!best || score > best.score) best = { eta, need, immediate, spread: 0, score };
      }
      // Fallback: if nothing else lands between our volleys, damage dealt one
      // or two turns early carries forward. A simultaneous third force on a
      // neutral can break that equivalence, so keep those waves exact.
      if (delayed > 0) {
        let staggered = immediate;
        for (let spread = 1; spread <= 2; spread++) {
          if (events.some(e => e.eta === eta - spread || (!pick.hostile && e.eta === eta && e.hostile > 0))) break;
          for (let j = k - 1; j >= 0 && options[j].eta >= eta - spread; j--) {
            if (options[j].eta === eta - spread) staggered += room(options[j].from);
          }
          if (staggered < need) continue;
          const score = value * (1 - 0.09 * spread);
          if (!best || score > best.score) best = { eta, need, immediate: staggered, spread, score };
          break;
        }
      }
    }
    return best;
  }

  // Rank whole waves before spending. Re-price a target if a higher-ranked wave
  // used any of its capacity. Exact-ETA departures happen before shorter routes.
  const agenda = targets.flatMap(i => {
    const wave = bestWindow(i);
    return wave ? [{ i, score: wave.score }] : [];
  });
  agenda.sort((a, b) => b.score - a.score || a.i - b.i);
  const committed = new Uint8Array(n);
  for (const { i } of agenda) {
    const wave = bestWindow(i);
    if (!wave) continue;
    let need = Math.min(wave.need, wave.immediate);
    for (let j = routes[i].length - 1; j >= 0 && need > 0; j--) {
      const r = routes[i][j];
      if (r.eta > wave.eta) continue;
      if (r.eta < wave.eta - wave.spread) break;
      need -= builder.send(planets[r.from].id, planets[i].id, Math.min(need, room(r.from)));
    }
    committed[i] = 1;
    need = Math.max(0, wave.need - wave.immediate);
    for (let j = routes[i].length - 1; j >= 0 && need > 0; j--) {
      const r = routes[i][j];
      if (r.eta >= wave.eta) continue;
      if (r.eta < wave.eta - WAVE_LEAD) break;
      const keep = Math.min(need, room(r.from));
      pledged[r.from] += keep;
      need -= keep;
    }
  }

  // Seed the relay graph with Voronoi border anchors: the friendly cell touching
  // each live enemy front or promising unclaimed neutral. Multiple anchors keep
  // separate theaters supplied instead of funnelling everything into one planet.
  const cost = new Float64Array(n).fill(Infinity);
  const anchor = new Int32Array(n).fill(-1);
  const next = new Int32Array(n).fill(-1);
  const elapsed = new Float64Array(n);
  const visited = new Uint8Array(n);
  const objectiveETA = new Float64Array(n).fill(Infinity);
  if (left > 5) {
    for (const i of targets) {
      const p = planets[i];
      if (committed[i] || arrivals[i].at(-1)?.ownerAfter === 1) continue;
      if (p.owner === 0 && (p.growthRate === 0 || edge[i] < -0.24)) continue;
      const r = routes[i].find(({ from }) => rescueNeed[from] === 0 || reinforced[from] !== 0);
      if (!r || r.eta + 2 >= left) continue;
      const seed = r.eta * (p.owner === 2 ? 0.55 : 0.85) + (5 - p.growthRate) * 0.55;
      if (seed < cost[r.from]) {
        cost[r.from] = seed;
        anchor[r.from] = r.from;
        objectiveETA[r.from] = r.eta;
      }
    }
  }
  // Dijkstra with convex transit cost: short hops preserve the option to
  // redirect fleets. The fixed handling cost prevents gratuitous tiny hops.
  for (let round = 0; round < mine.length; round++) {
    let here = -1;
    for (const i of mine) {
      if (!visited[i] && cost[i] < (here < 0 ? Infinity : cost[here])) here = i;
    }
    if (here < 0) break;
    visited[here] = 1;
    for (const i of mine) {
      if (visited[i] || (rescueNeed[i] > 0 && !reinforced[i])) continue;
      const hop = distance[i][here];
      const root = anchor[here];
      // Do not trade an unreasonable amount of actual arrival time for flexibility.
      const travel = elapsed[here] + hop;
      if (travel > distance[i][root] * 1.25 + 1 || travel + objectiveETA[root] >= left) continue;
      const candidate = cost[here] + 1.4 + hop + hop * hop * 0.14;
      if (candidate >= cost[i]) continue;
      cost[i] = candidate;
      anchor[i] = root;
      elapsed[i] = travel;
      next[i] = here;
    }
  }
  for (const i of mine) {
    const hop = next[i];
    if (hop < 0 || pledged[i] > 0 || reinforced[i] || firstLoss[i] < Infinity) continue;
    const eta = distance[i][hop];
    if (frontETA[i] <= eta + 3 || frontETA[hop] > frontETA[i] + 2) continue;
    const spare = room(i) - Math.ceil(pressure[i] * 0.7) - planets[i].growthRate;
    if (spare < Math.max(4, eta * 0.65) || inboundRelay[hop] > spare * 2) continue;
    inboundRelay[hop] += builder.send(planets[i].id, planets[hop].id, spare);
  }
  return builder.build();
}

export const solVoronoiBot: Bot = {
  info: {
    id: 'sol-voronoi',
    name: 'Sol-6.2 · 泰森领主',
    level: 9,
    tagline: 'Voronoi 势力场划分与同步波次打击',
    description: '由 GPT-6.2 Sol 编写的基于 Voronoi 领地控制与最短路径中继的宗师级AI',
    color: '#eab308',
  },
  decideOrders,
};
