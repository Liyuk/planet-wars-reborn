import { describe, expect, it } from 'vitest';
import {
  COOP_SLOTS,
  type CoopPlanet,
  type CoopSlot,
  type CoopState,
  computeCoopStats,
  createCoopBotView,
  createInitialCoopState,
  generateCoopMap,
  getTeamForSlot,
  stepCoopTurn,
  toCanvasSnapshot,
} from './coop';
import { actualDistance, planetDistance } from './engine';
import { prospectorBot, rageBot, strategistBot, tacticianBot } from './bots';

function rotate90(p: { x: number; y: number }): { x: number; y: number } {
  const dx = p.x - 15;
  const dy = p.y - 15;
  return {
    x: Number((15 - dy).toFixed(4)),
    y: Number((15 + dx).toFixed(4)),
  };
}

describe('coop 2v2 core', () => {
  it('maps slots to teams and colors correctly', () => {
    expect(getTeamForSlot(1)).toBe(1);
    expect(getTeamForSlot(2)).toBe(1);
    expect(getTeamForSlot(3)).toBe(2);
    expect(getTeamForSlot(4)).toBe(2);

    expect(COOP_SLOTS[1].color).toBe('#38bdf8');
    expect(COOP_SLOTS[2].color).toBe('#22c55e');
    expect(COOP_SLOTS[3].color).toBe('#fb7185');
    expect(COOP_SLOTS[4].color).toBe('#f97316');
  });

  it('generates a deterministic 4-fold rotationally symmetric map with valid distances', () => {
    const seeds = [42, 1337, 202501, 99999];
    for (const seed of seeds) {
      const mapA = generateCoopMap(seed);
      const mapB = generateCoopMap(seed);
      expect(mapA).toEqual(mapB);
      expect(mapA.length).toBeGreaterThanOrEqual(20);

      // Sequential IDs
      mapA.forEach((p, idx) => {
        expect(p.id).toBe(idx);
        expect(p.x).toBeGreaterThan(0);
        expect(p.y).toBeGreaterThan(0);
      });

      // Exactly 1 homeworld per slot with 100 ships and growthRate 5
      for (const slot of [1, 2, 3, 4] as CoopSlot[]) {
        const homes = mapA.filter((p) => p.owner === slot);
        expect(homes).toHaveLength(1);
        expect(homes[0].ships).toBe(100);
        expect(homes[0].growthRate).toBe(5);
      }

      // Minimum distance >= 2 between all planets
      for (let i = 0; i < mapA.length; i++) {
        for (let j = i + 1; j < mapA.length; j++) {
          expect(planetDistance(mapA[i], mapA[j])).toBeGreaterThanOrEqual(2);
          expect(actualDistance(mapA[i], mapA[j])).toBeGreaterThanOrEqual(2);
        }
      }

      // 4-fold rotational symmetry around (15, 15)
      for (const p of mapA) {
        const r = rotate90(p);
        const match = mapA.find(
          (other) =>
            Math.abs(other.x - r.x) < 0.001 &&
            Math.abs(other.y - r.y) < 0.001
        );
        expect(match).toBeDefined();
        expect(match!.ships).toBe(p.ships);
        expect(match!.growthRate).toBe(p.growthRate);
      }
    }
  });

  it('projects BotGameView with teammate planets as friendly but non-launchable', () => {
    const planets: CoopPlanet[] = [
      { id: 0, x: 5, y: 5, owner: 1, ships: 100, growthRate: 5 },
      { id: 1, x: 25, y: 25, owner: 2, ships: 80, growthRate: 5 },
      { id: 2, x: 25, y: 5, owner: 3, ships: 90, growthRate: 5 },
      { id: 3, x: 5, y: 25, owner: 4, ships: 70, growthRate: 5 },
      { id: 4, x: 15, y: 15, owner: 0, ships: 30, growthRate: 3 },
    ];
    const state: CoopState = {
      turn: 3,
      maxTurns: 200,
      planets,
      fleets: [
        { id: 1, owner: 1, ships: 10, sourceId: 0, destinationId: 4, totalTurns: 15, turnsRemaining: 10 },
        { id: 2, owner: 2, ships: 15, sourceId: 1, destinationId: 4, totalTurns: 15, turnsRemaining: 8 },
        { id: 3, owner: 3, ships: 20, sourceId: 2, destinationId: 4, totalTurns: 15, turnsRemaining: 9 },
      ],
      nextFleetId: 4,
      winnerTeam: null,
    };

    const viewForSlot2 = createCoopBotView(state, 2);
    // Slot 2's own planet is in myPlanets
    expect(viewForSlot2.myPlanets.map((p) => p.id)).toEqual([1]);
    // Slot 1 (ally) is owner 1 in planets, NOT in myPlanets, NOT in enemyPlanets, NOT in notMyPlanets
    expect(viewForSlot2.planets[0].owner).toBe(1);
    expect(viewForSlot2.enemyPlanets.map((p) => p.id)).toEqual([2, 3]);
    expect(viewForSlot2.neutralPlanets.map((p) => p.id)).toEqual([4]);
    expect(viewForSlot2.notMyPlanets.map((p) => p.id)).toEqual([2, 3, 4]);

    // myFleets includes both Slot 1 and Slot 2 fleets
    expect(viewForSlot2.myFleets.map((f) => f.id)).toEqual([1, 2]);
    expect(viewForSlot2.enemyFleets.map((f) => f.id)).toEqual([3]);
    expect(viewForSlot2.distance(0, 4)).toBe(planetDistance(planets[0], planets[4]));
  });

  it('allows friendly reinforcement without infighting and ignores orders from non-owned planets', () => {
    const planets: CoopPlanet[] = [
      { id: 0, x: 10, y: 10, owner: 1, ships: 50, growthRate: 5 },
      { id: 1, x: 11, y: 10, owner: 2, ships: 40, growthRate: 3 }, // distance = 1
      { id: 2, x: 20, y: 20, owner: 3, ships: 100, growthRate: 5 },
    ];
    let state = createInitialCoopState(planets, 50);

    // Slot 2 tries to launch from Slot 1's planet (invalid) and also reinforces Slot 1's planet (valid)
    state = stepCoopTurn(state, {
      1: [],
      2: [
        { sourceId: 0, destinationId: 2, ships: 10 }, // invalid: owned by slot 1
        { sourceId: 1, destinationId: 0, ships: 20 }, // valid: reinforces slot 1 in 1 turn
      ],
    });

    // Planet 0: 50 + 5 (growth) + 20 (ally reinforcement) = 75, owner remains 1
    expect(state.planets[0].owner).toBe(1);
    expect(state.planets[0].ships).toBe(75);
    // Planet 1: 40 - 20 + 3 (growth) = 23, owner remains 2
    expect(state.planets[1].owner).toBe(2);
    expect(state.planets[1].ships).toBe(23);
  });

  it('sums faction forces in combat and assigns capture to the higher-contributing slot (tie-break lower slot)', () => {
    // Test 1: Slot 1 (15) + Slot 2 (25) vs Neutral (30) -> Team A wins with 10 ships, Slot 2 gets ownership
    const planetsA: CoopPlanet[] = [
      { id: 0, x: 10, y: 10, owner: 1, ships: 50, growthRate: 0 },
      { id: 1, x: 12, y: 10, owner: 2, ships: 50, growthRate: 0 },
      { id: 2, x: 11, y: 10, owner: 0, ships: 30, growthRate: 0 }, // dist 1 from both 0 and 1
      { id: 3, x: 25, y: 25, owner: 3, ships: 50, growthRate: 0 },
    ];
    let stateA = createInitialCoopState(planetsA, 50);
    stateA = stepCoopTurn(stateA, {
      1: [{ sourceId: 0, destinationId: 2, ships: 15 }],
      2: [{ sourceId: 1, destinationId: 2, ships: 25 }],
    });
    expect(stateA.planets[2].owner).toBe(2);
    expect(stateA.planets[2].ships).toBe(10);

    // Test 2: Equal contribution from Slot 1 (20) and Slot 2 (20) -> tie-break assigns lower slot (1)
    let stateTieSlot = createInitialCoopState(planetsA, 50);
    stateTieSlot = stepCoopTurn(stateTieSlot, {
      1: [{ sourceId: 0, destinationId: 2, ships: 20 }],
      2: [{ sourceId: 1, destinationId: 2, ships: 20 }],
    });
    expect(stateTieSlot.planets[2].owner).toBe(1);
    expect(stateTieSlot.planets[2].ships).toBe(10);

    // Test 3: Top 2 factions tie (Team A = 30 vs Neutral = 30) -> original owner retains with 0 ships
    let stateTieFaction = createInitialCoopState(planetsA, 50);
    stateTieFaction = stepCoopTurn(stateTieFaction, {
      1: [{ sourceId: 0, destinationId: 2, ships: 15 }],
      2: [{ sourceId: 1, destinationId: 2, ships: 15 }],
    });
    expect(stateTieFaction.planets[2].owner).toBe(0);
    expect(stateTieFaction.planets[2].ships).toBe(0);
  });

  it('detects faction victory on elimination and at maxTurns', () => {
    // Elimination victory for Team A
    const elimPlanets: CoopPlanet[] = [
      { id: 0, x: 10, y: 10, owner: 1, ships: 50, growthRate: 5 },
      { id: 1, x: 11, y: 10, owner: 3, ships: 10, growthRate: 0 }, // dist = 1
    ];
    let state = createInitialCoopState(elimPlanets, 50);
    state = stepCoopTurn(state, {
      1: [{ sourceId: 0, destinationId: 1, ships: 30 }],
    });
    expect(state.planets[1].owner).toBe(1);
    expect(state.planets[1].ships).toBe(20);
    expect(state.winnerTeam).toBe(1);

    // Max turns tie -> draw
    const drawPlanets: CoopPlanet[] = [
      { id: 0, x: 5, y: 5, owner: 1, ships: 50, growthRate: 5 },
      { id: 1, x: 25, y: 25, owner: 4, ships: 50, growthRate: 5 },
    ];
    let drawState = createInitialCoopState(drawPlanets, 1);
    drawState = stepCoopTurn(drawState, {});
    expect(drawState.turn).toBe(1);
    expect(drawState.winnerTeam).toBe('draw');
  });

  it('computes CoopStats and CanvasSnapshot accurately', () => {
    const planets: CoopPlanet[] = [
      { id: 0, x: 5, y: 5, owner: 1, ships: 40, growthRate: 5 },
      { id: 1, x: 25, y: 25, owner: 2, ships: 30, growthRate: 4 },
      { id: 2, x: 25, y: 5, owner: 3, ships: 20, growthRate: 3 },
      { id: 3, x: 5, y: 25, owner: 4, ships: 10, growthRate: 2 },
      { id: 4, x: 15, y: 15, owner: 0, ships: 15, growthRate: 1 },
    ];
    const state: CoopState = {
      turn: 5,
      maxTurns: 200,
      planets,
      fleets: [
        { id: 10, owner: 2, ships: 12, sourceId: 1, destinationId: 4, totalTurns: 15, turnsRemaining: 5 },
        { id: 11, owner: 4, ships: 8, sourceId: 3, destinationId: 4, totalTurns: 15, turnsRemaining: 6 },
      ],
      nextFleetId: 12,
      winnerTeam: null,
    };

    const stats = computeCoopStats(state);
    expect(stats.teamAShips).toBe(40 + 30 + 12);
    expect(stats.teamAGrowth).toBe(9);
    expect(stats.teamAPlanets).toBe(2);
    expect(stats.teamBShips).toBe(20 + 10 + 8);
    expect(stats.teamBGrowth).toBe(5);
    expect(stats.teamBPlanets).toBe(2);
    expect(stats.slotShips).toEqual({ 1: 40, 2: 42, 3: 20, 4: 18 });
    expect(stats.slotPlanets).toEqual({ 1: 1, 2: 1, 3: 1, 4: 1 });

    const { snapshot, slotOwners, fleetSlots } = toCanvasSnapshot(state);
    expect(snapshot.turn).toBe(5);
    expect(snapshot.stats.p1Ships).toBe(82);
    expect(snapshot.stats.p2Ships).toBe(38);
    expect(snapshot.stats.neutralPlanets).toBe(1);
    expect(snapshot.planets[1].owner).toBe(1); // Team 1
    expect(snapshot.planets[3].owner).toBe(2); // Team 2
    expect(slotOwners[1]).toBe(2);
    expect(slotOwners[3]).toBe(4);
    expect(fleetSlots[10]).toBe(2);
    expect(fleetSlots[11]).toBe(4);
  });

  it('runs a full 2v2 AI smoke match cleanly', () => {
    const initialPlanets = generateCoopMap(2025);
    let state = createInitialCoopState(initialPlanets, 120);

    const bots = {
      1: prospectorBot,
      2: tacticianBot,
      3: rageBot,
      4: strategistBot,
    } as const;

    while (state.winnerTeam === null) {
      const ordersBySlot = {
        1: bots[1].decideOrders(createCoopBotView(state, 1)),
        2: bots[2].decideOrders(createCoopBotView(state, 2)),
        3: bots[3].decideOrders(createCoopBotView(state, 3)),
        4: bots[4].decideOrders(createCoopBotView(state, 4)),
      };
      state = stepCoopTurn(state, ordersBySlot);

      for (const p of state.planets) {
        expect(Number.isFinite(p.ships)).toBe(true);
        expect(p.ships).toBeGreaterThanOrEqual(0);
      }
      for (const f of state.fleets) {
        expect(Number.isFinite(f.ships)).toBe(true);
        expect(f.ships).toBeGreaterThan(0);
      }
    }

    expect([1, 2, 'draw']).toContain(state.winnerTeam);
    expect(state.turn).toBeGreaterThan(0);
    expect(state.turn).toBeLessThanOrEqual(120);
  });
});
