import { describe, expect, it } from 'vitest';
import { ALL_BOTS, getBotById } from '../bots';
import {
  actualDistance,
  createBotView,
  createInitialState,
  createSnapshot,
  planetDistance,
  resolveHeadOnInterceptions,
  simulateMatch,
  stepTurn,
} from '../engine';
import { assign3DElevation, getMapByPreset, MAP_PRESETS } from '../mapGenerator';
import type { MapPresetId, Planet } from '../types';

function makePlanet(
  id: number,
  x: number,
  y: number,
  owner: 0 | 1 | 2,
  ships: number,
  growthRate = 0
): Planet {
  return { id, x, y, owner, ships, growthRate };
}

describe('engine: departure, growth, combat, ties, and endgame', () => {
  it('handles departure and ignores invalid orders', () => {
    const planets: Planet[] = [
      makePlanet(0, 0, 0, 1, 50, 0),
      makePlanet(1, 3, 4, 2, 50, 0), // dist = 5
      makePlanet(2, 1, 0, 0, 20, 0),
    ];
    const state0 = createInitialState(planets, 50);

    const state1 = stepTurn(
      state0,
      [
        { sourceId: 0, destinationId: 1, ships: 20 },
        { sourceId: 0, destinationId: 0, ships: 5 }, // self-target ignored
        { sourceId: 0, destinationId: 2, ships: 0 }, // <= 0 ignored
        { sourceId: 0, destinationId: 2, ships: 40 }, // > remaining 30 ignored
        { sourceId: 1, destinationId: 0, ships: 10 }, // wrong owner ignored
      ],
      []
    );

    expect(state1.planets[0].ships).toBe(30);
    expect(state1.fleets).toHaveLength(1);
    expect(state1.fleets[0].ships).toBe(20);
    expect(state1.fleets[0].totalTurns).toBe(5);
    expect(state1.fleets[0].turnsRemaining).toBe(4);
  });

  it('applies growth to owned planets (not neutrals) before arrival', () => {
    const planets: Planet[] = [
      makePlanet(0, 0, 0, 1, 30, 5),
      makePlanet(1, 1, 0, 2, 10, 4), // dist = 1
      makePlanet(2, 10, 0, 0, 25, 5), // neutral
    ];
    const state0 = createInitialState(planets, 50);
    // P1 sends 15 to planet 1 (dist 1).
    // Before arrival: planet 1 grows from 10 to 14.
    // Combat: 15 vs 14 -> P1 wins with 1 ship.
    const state1 = stepTurn(state0, [{ sourceId: 0, destinationId: 1, ships: 15 }], []);

    expect(state1.planets[0].ships).toBe(20); // 30 - 15 + 5
    expect(state1.planets[1].owner).toBe(1);
    expect(state1.planets[1].ships).toBe(1);
    expect(state1.planets[2].ships).toBe(25); // neutral does not grow
  });

  it('resolves 2-way and 3-way combat correctly', () => {
    const planets: Planet[] = [
      makePlanet(0, 0, 0, 1, 60, 0),
      makePlanet(1, 2, 0, 2, 60, 0),
      makePlanet(2, 1, 0, 0, 15, 0), // dist = 1 from both 0 and 1
    ];
    const state0 = createInitialState(planets, 50);

    // 3-way combat on neutral planet 2: 15 (neutral) vs 40 (P1) vs 25 (P2)
    // Top1 = 40 (P1), Top2 = 25 (P2) => P1 takes with 40 - 25 = 15 ships
    const state1 = stepTurn(
      state0,
      [{ sourceId: 0, destinationId: 2, ships: 40 }],
      [{ sourceId: 1, destinationId: 2, ships: 25 }]
    );

    expect(state1.planets[2].owner).toBe(1);
    expect(state1.planets[2].ships).toBe(15);
  });

  it('retains original owner with 0 ships on tie-breaking (2-way and 3-way)', () => {
    // 2-way tie: P1 sends 20 to P2 planet with 20 ships
    const p2Tie = [makePlanet(0, 0, 0, 1, 40, 0), makePlanet(1, 1, 0, 2, 20, 0)];
    const s2 = stepTurn(createInitialState(p2Tie), [{ sourceId: 0, destinationId: 1, ships: 20 }], []);
    expect(s2.planets[1].owner).toBe(2);
    expect(s2.planets[1].ships).toBe(0);

    // 3-way tie where top1 === top2: neutral has 10, P1 sends 30, P2 sends 30
    const p3Tie = [
      makePlanet(0, 0, 0, 1, 50, 0),
      makePlanet(1, 2, 0, 2, 50, 0),
      makePlanet(2, 1, 0, 0, 10, 0),
    ];
    const s3 = stepTurn(
      createInitialState(p3Tie),
      [{ sourceId: 0, destinationId: 2, ships: 30 }],
      [{ sourceId: 1, destinationId: 2, ships: 30 }]
    );
    expect(s3.planets[2].owner).toBe(0);
    expect(s3.planets[2].ships).toBe(0);
  });

  it('handles endgame conditions: elimination, maxTurns ship count, and draw', () => {
    // P2 eliminated -> P1 wins
    const p1Win = stepTurn(
      createInitialState([makePlanet(0, 0, 0, 1, 50, 0), makePlanet(1, 1, 0, 2, 10, 0)]),
      [{ sourceId: 0, destinationId: 1, ships: 20 }],
      []
    );
    expect(p1Win.winner).toBe(1);

    // P1 eliminated -> P2 wins
    const p2Win = stepTurn(
      createInitialState([makePlanet(0, 0, 0, 1, 10, 0), makePlanet(1, 1, 0, 2, 50, 0)]),
      [],
      [{ sourceId: 1, destinationId: 0, ships: 20 }]
    );
    expect(p2Win.winner).toBe(2);

    // maxTurns reached -> higher total ships (including fleets) wins
    const maxTurnState = createInitialState(
      [makePlanet(0, 0, 0, 1, 30, 0), makePlanet(1, 10, 0, 2, 20, 0)],
      1
    );
    const sMax = stepTurn(maxTurnState, [{ sourceId: 0, destinationId: 1, ships: 10 }], []);
    expect(sMax.winner).toBe(1);

    // maxTurns draw
    const drawState = createInitialState(
      [makePlanet(0, 0, 0, 1, 25, 0), makePlanet(1, 10, 0, 2, 25, 0)],
      1
    );
    const sDraw = stepTurn(drawState, [], []);
    expect(sDraw.winner).toBe('draw');
  });
});

describe('mapGenerator: 5 procedural galaxy archetypes & presets', () => {
  const PROCEDURAL_ARCHETYPES: MapPresetId[] = [
    'random',
    'spiral-galaxy',
    'nebula-ring',
    'twin-archipelago',
    'singularity-void',
  ];

  it('registers all 20 presets in MAP_PRESETS', () => {
    expect(MAP_PRESETS).toHaveLength(20);
    const ids = new Set(MAP_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(20);
    for (const a of PROCEDURAL_ARCHETYPES) {
      expect(ids.has(a)).toBe(true);
    }
  });

  it('all 20 maps in MAP_PRESETS are fair, symmetric, minDistance >= 2, and have positive coordinates', () => {
    const center = { x: 15, y: 15 };
    for (const preset of MAP_PRESETS) {
      const planets = getMapByPreset(preset.id, 12345);
      expect(planets.length).toBeGreaterThanOrEqual(15);

      const p1Homes = planets.filter((p) => p.owner === 1);
      const p2Homes = planets.filter((p) => p.owner === 2);
      expect(p1Homes).toHaveLength(1);
      expect(p2Homes).toHaveLength(1);
      expect(p1Homes[0].ships).toBe(100);
      expect(p1Homes[0].growthRate).toBe(5);
      expect(p2Homes[0].ships).toBe(100);
      expect(p2Homes[0].growthRate).toBe(5);

      // Homeworlds equidistant from center (15, 15)
      expect(actualDistance(p1Homes[0], center)).toBeCloseTo(
        actualDistance(p2Homes[0], center),
        2
      );

      // Positive coordinates & minDistance >= 2
      for (let i = 0; i < planets.length; i++) {
        expect(planets[i].x).toBeGreaterThan(0);
        expect(planets[i].y).toBeGreaterThan(0);
        for (let j = i + 1; j < planets.length; j++) {
          expect(
            planetDistance(planets[i], planets[j]),
            `${preset.id} planets ${i} (${planets[i].x},${planets[i].y}) & ${j} (${planets[j].x},${planets[j].y})`
          ).toBeGreaterThanOrEqual(2);
        }
      }

      // Symmetry check for neutral planets: either on the perpendicular bisector or has a symmetric counterpart
      const neutrals = planets.filter((p) => p.owner === 0);
      for (const n of neutrals) {
        const d1 = actualDistance(n, p1Homes[0]);
        const d2 = actualDistance(n, p2Homes[0]);
        if (Math.abs(d1 - d2) < 0.02) continue;
        const mirrored = neutrals.find(
          (other) =>
            other.id !== n.id &&
            (preset.id === 'nebula-ring' ||
              (other.ships === n.ships && other.growthRate === n.growthRate)) &&
            Math.abs(actualDistance(other, p2Homes[0]) - d1) < 0.02 &&
            Math.abs(actualDistance(other, p1Homes[0]) - d2) < 0.02
        );
        expect(mirrored, `preset ${preset.id} planet ${n.id}`).toBeDefined();
      }
    }
  });

  for (const preset of PROCEDURAL_ARCHETYPES) {
    it(`${preset}: is deterministic, fair, symmetric, minDistance >= 2, positive coords`, () => {
      const m1 = getMapByPreset(preset, 12345);
      const m1Repeat = getMapByPreset(preset, 12345);
      const m2 = getMapByPreset(preset, 67890);

      expect(m1).toEqual(m1Repeat);
      expect(m1).not.toEqual(m2);
      expect(m1.length).toBeGreaterThanOrEqual(11);

      const p1Homes = m1.filter((p) => p.owner === 1);
      const p2Homes = m1.filter((p) => p.owner === 2);
      expect(p1Homes).toHaveLength(1);
      expect(p2Homes).toHaveLength(1);
      expect(p1Homes[0].ships).toBe(100);
      expect(p1Homes[0].growthRate).toBe(5);
      expect(p2Homes[0].ships).toBe(100);
      expect(p2Homes[0].growthRate).toBe(5);

      // Positive coords & minDistance >= 2
      for (let i = 0; i < m1.length; i++) {
        expect(m1[i].x).toBeGreaterThanOrEqual(0);
        expect(m1[i].y).toBeGreaterThanOrEqual(0);
        for (let j = i + 1; j < m1.length; j++) {
          expect(planetDistance(m1[i], m1[j])).toBeGreaterThanOrEqual(2);
        }
      }

      // Symmetry check: homeworlds equidistant from (15, 15)
      const center = { x: 15, y: 15 };
      expect(actualDistance(p1Homes[0], center)).toBeCloseTo(
        actualDistance(p2Homes[0], center),
        2
      );
    });
  }

  it('singularity-void leaves the central gravity well empty', () => {
    const map = getMapByPreset('singularity-void', 2025);
    const center = { x: 15, y: 15 };
    for (const p of map) {
      expect(actualDistance(p, center)).toBeGreaterThanOrEqual(4.0);
    }
  });
});

describe('bots: 30-bot roster smoke tests', () => {
  it('exports ALL_BOTS (30 bots) ordered Lv.1..Lv.9 and resolves getBotById with fallback', () => {
    expect(ALL_BOTS).toHaveLength(30);
    let prevLevel = 1;
    for (const bot of ALL_BOTS) {
      expect(bot.info.level).toBeGreaterThanOrEqual(prevLevel);
      expect(bot.info.level).toBeLessThanOrEqual(9);
      prevLevel = bot.info.level;
      expect(bot.info.id).toBeTruthy();
      expect(bot.info.name).toBeTruthy();
      expect(bot.info.tagline).toBeTruthy();
      expect(bot.info.description).toBeTruthy();
      expect(bot.info.color).toMatch(/^#/);
      expect(getBotById(bot.info.id)).toBe(bot);
    }
    expect(ALL_BOTS[0].info.level).toBe(1);
    expect(ALL_BOTS[ALL_BOTS.length - 1].info.level).toBe(9);
    expect(getBotById('non-existent-bot')).toBe(ALL_BOTS[0]);
  });

  it('all 30 bots emit only valid orders and complete matches cleanly', () => {
    const map = getMapByPreset('spiral-galaxy', 777);
    const state = createInitialState(map);
    const view = createBotView(state, 1);

    for (const bot of ALL_BOTS) {
      const orders = bot.decideOrders(view);
      const spent = new Map<number, number>();
      for (const o of orders) {
        expect(Number.isInteger(o.ships)).toBe(true);
        expect(o.ships).toBeGreaterThan(0);
        expect(o.sourceId).not.toBe(o.destinationId);
        const src = view.planets[o.sourceId];
        expect(src).toBeDefined();
        expect(src.owner).toBe(1);
        expect(view.planets[o.destinationId]).toBeDefined();
        spent.set(o.sourceId, (spent.get(o.sourceId) ?? 0) + o.ships);
        expect(spent.get(o.sourceId)!).toBeLessThanOrEqual(src.ships);
      }
    }

    // Smoke-test simulateMatch between Lv.1 and Lv.6
    const result = simulateMatch(map, ALL_BOTS[0], ALL_BOTS[5], {
      maxTurns: 120,
      recordHistory: false,
    });
    expect([1, 2, 'draw']).toContain(result.winner);
    expect(result.turns).toBeGreaterThan(0);
    expect(result.turns).toBeLessThanOrEqual(120);
  });

  it('computes 3D planetDistance with non-zero z and assigns symmetric 3D elevations', () => {
    const a = makePlanet(0, 0, 0, 1, 50, 5);
    const b = makePlanet(1, 3, 4, 2, 50, 5);
    expect(planetDistance(a, b)).toBe(5); // classic 2D distance when z is undefined

    const a3d = { ...a, z: 3 };
    const b3d = { ...b, z: -3 };
    // hypot(3, 4, 6) = sqrt(9 + 16 + 36) = sqrt(61) ≈ 7.81 -> ceil = 8
    expect(planetDistance(a3d, b3d)).toBe(8);

    const map = getMapByPreset('twin-bridges', 2025);
    const elevated = assign3DElevation(map, 2025, 4.5);
    const p1Home = elevated.find((p) => p.owner === 1)!;
    const p2Home = elevated.find((p) => p.owner === 2)!;
    expect(p1Home.z).toBeDefined();
    expect(p2Home.z).toBeDefined();
    expect(Math.abs(p1Home.z!)).toBeGreaterThan(0);
    expect(Math.abs(p1Home.z!)).toBeLessThanOrEqual(4.5);
    expect(p1Home.z! + p2Home.z!).toBeCloseTo(0, 6);
  });

  it('resolves head-on lane interceptions for mutual annihilation, partial survivors, and ignores non-opposing lanes', () => {
    const planets: Planet[] = [
      { id: 0, x: 0, y: 0, z: 2, owner: 1, ships: 100, growthRate: 0 },
      { id: 1, x: 10, y: 0, z: -2, owner: 2, ships: 100, growthRate: 0 },
      { id: 2, x: 5, y: 5, z: 0, owner: 0, ships: 20, growthRate: 0 },
    ];

    // 1. Mutual annihilation at midpoint
    const resMutual = resolveHeadOnInterceptions(
      [
        { id: 1, owner: 1, ships: 25, sourceId: 0, destinationId: 1, totalTurns: 10, turnsRemaining: 5 },
        { id: 2, owner: 2, ships: 25, sourceId: 1, destinationId: 0, totalTurns: 10, turnsRemaining: 5 },
      ],
      planets
    );
    expect(resMutual.fleets).toHaveLength(0);
    expect(resMutual.events).toHaveLength(1);
    expect(resMutual.events[0]).toMatchObject({
      x: 5,
      y: 0,
      z: 0,
      destroyed: 25,
      survivorOwner: 0,
    });

    // 2. Partial survivor continues, non-opposing lane untouched, uncrossed fleets untouched
    const resPartial = resolveHeadOnInterceptions(
      [
        { id: 1, owner: 1, ships: 40, sourceId: 0, destinationId: 1, totalTurns: 10, turnsRemaining: 4 },
        { id: 2, owner: 2, ships: 15, sourceId: 1, destinationId: 0, totalTurns: 10, turnsRemaining: 5 },
        { id: 3, owner: 2, ships: 12, sourceId: 1, destinationId: 2, totalTurns: 6, turnsRemaining: 2 }, // different lane
        { id: 4, owner: 1, ships: 10, sourceId: 0, destinationId: 2, totalTurns: 10, turnsRemaining: 8 }, // p1=0.2
        { id: 5, owner: 2, ships: 10, sourceId: 2, destinationId: 0, totalTurns: 10, turnsRemaining: 8 }, // p2=0.2 -> p1+p2=0.4 < 1
      ],
      planets
    );
    expect(resPartial.events).toHaveLength(1);
    expect(resPartial.events[0].destroyed).toBe(15);
    expect(resPartial.events[0].survivorOwner).toBe(1);
    expect(resPartial.fleets.find((f) => f.id === 1)?.ships).toBe(25);
    expect(resPartial.fleets.find((f) => f.id === 2)).toBeUndefined();
    expect(resPartial.fleets.find((f) => f.id === 3)?.ships).toBe(12);
    expect(resPartial.fleets.find((f) => f.id === 4)?.ships).toBe(10);
    expect(resPartial.fleets.find((f) => f.id === 5)?.ships).toBe(10);

    // 3. stepTurn with fleetIntercept: true stores events and forwards into createSnapshot
    const state0 = createInitialState(planets, 50, { fleetIntercept: true, space3d: true });
    // Launch 20 vs 10 on lane 0 <-> 1 (dist = ceil(hypot(10, 0, -4)) = ceil(10.77) = 11)
    let state = stepTurn(
      state0,
      [{ sourceId: 0, destinationId: 1, ships: 20 }],
      [{ sourceId: 1, destinationId: 0, ships: 10 }]
    );
    for (let t = 0; t < 5; t++) {
      state = stepTurn(state, [], []);
    }
    expect(state.interceptEvents?.length).toBe(1);
    expect(state.interceptEvents?.[0].destroyed).toBe(10);
    expect(state.interceptEvents?.[0].survivorOwner).toBe(1);
    const snap = createSnapshot(state);
    expect(snap.interceptEvents).toEqual(state.interceptEvents);
  });
});
