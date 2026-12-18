import { describe, expect, it } from 'vitest';
import { planetDistance } from './engine';
import {
  applyCommanderSkill,
  COMMANDER_SKILLS,
  DAILY_MUTATORS,
  getDailyChallenge,
  INITIAL_ENERGY,
  initStageBattle,
  RELICS,
  rollRelicDraft,
  SPIRE_STAGES,
  stepRoguelikeTurn,
  SUPERNOVA_COUNTDOWN,
  type RoguelikeBattleState,
} from './roguelike';

describe('roguelike core', () => {
  it('defines 8 relics (2 per archetype) and 6 spire stages and 5 daily mutators', () => {
    expect(RELICS).toHaveLength(8);
    expect(COMMANDER_SKILLS).toHaveLength(3);
    expect(SPIRE_STAGES).toHaveLength(6);
    expect(DAILY_MUTATORS).toHaveLength(5);
  });

  describe('relic modifiers', () => {
    it('vanguard-fleet gives P1 starting homeworld +40 ships', () => {
      const base = initStageBattle(1, [], 12345);
      const withVanguard = initStageBattle(1, ['vanguard-fleet'], 12345);

      const baseHome = base.game.planets.find((p) => p.owner === 1)!;
      const vanguardHome = withVanguard.game.planets.find((p) => p.owner === 1)!;

      expect(vanguardHome.ships).toBe(baseHome.ships + 40);
    });

    it('warp-core reduces P1 fleet flight time by 1 turn (min 1)', () => {
      const battle = initStageBattle(1, ['warp-core'], 42);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const target = battle.game.planets.find((p) => p.id !== p1Home.id)!;
      const normalDist = planetDistance(p1Home, target);

      const next = stepRoguelikeTurn(
        battle,
        [{ sourceId: p1Home.id, destinationId: target.id, ships: 20 }],
        []
      );

      expect(next.game.fleets).toHaveLength(1);
      const fleet = next.game.fleets[0];
      expect(fleet.totalTurns).toBe(Math.max(1, normalDist - 1));
      // 1 turn already elapsed during stepRoguelikeTurn advancement
      expect(fleet.turnsRemaining).toBe(Math.max(1, normalDist - 1) - 1);
    });

    it('overclock-forge grants +1 extra growth per turn to P1 planets with growthRate >= 4', () => {
      const base = initStageBattle(1, [], 99);
      // Give P1 a low-growth planet (<4) and keep homeworld (>=5)
      const neutralLow = base.game.planets.find((p) => p.owner === 0 && p.growthRate < 4);
      if (neutralLow) {
        neutralLow.owner = 1;
        neutralLow.ships = 10;
      }

      const overclocked: RoguelikeBattleState = {
        ...base,
        relicIds: ['overclock-forge'],
      };

      const p1HomeBefore = base.game.planets.find((p) => p.owner === 1 && p.growthRate >= 4)!;
      const next = stepRoguelikeTurn(overclocked, [], []);
      const p1HomeAfter = next.game.planets.find((p) => p.id === p1HomeBefore.id)!;

      expect(p1HomeAfter.ships).toBe(p1HomeBefore.ships + p1HomeBefore.growthRate + 1);

      if (neutralLow) {
        const lowAfter = next.game.planets.find((p) => p.id === neutralLow.id)!;
        expect(lowAfter.ships).toBe(10 + neutralLow.growthRate);
      }
    });

    it('colony-refund refunds +12 ships when P1 captures a neutral planet', () => {
      const battle = initStageBattle(1, ['colony-refund'], 77);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const neutral = battle.game.planets.find((p) => p.owner === 0)!;

      // Put neutral right next to home or inject an arriving fleet
      battle.game.fleets.push({
        id: 999,
        owner: 1,
        ships: neutral.ships + 10,
        sourceId: p1Home.id,
        destinationId: neutral.id,
        totalTurns: 1,
        turnsRemaining: 1,
      });

      const next = stepRoguelikeTurn(battle, [], []);
      const captured = next.game.planets.find((p) => p.id === neutral.id)!;
      expect(captured.owner).toBe(1);
      expect(captured.ships).toBe(10 + 12);
    });
  });

  describe('commander skills', () => {
    it('deducts energy, sets cooldown, and prevents reuse while on cooldown or low energy', () => {
      let battle = initStageBattle(1, [], 100);
      expect(battle.energy).toBe(INITIAL_ENERGY); // 40

      // 40 energy is not enough for warp-surge (cost 50)
      const failLowEnergy = applyCommanderSkill(battle, 'warp-surge');
      expect(failLowEnergy.energy).toBe(40);
      expect(failLowEnergy.skillCooldowns['warp-surge']).toBe(0);

      // Step 1 turn -> energy becomes 55
      battle = stepRoguelikeTurn(battle, [], []);
      expect(battle.energy).toBe(55);

      const used = applyCommanderSkill(battle, 'warp-surge');
      expect(used.energy).toBe(5);
      expect(used.skillCooldowns['warp-surge']).toBe(3);

      // Give energy back, still blocked by cooldown
      const retryOnCd = applyCommanderSkill({ ...used, energy: 100 }, 'warp-surge');
      expect(retryOnCd.energy).toBe(100);
      expect(retryOnCd.skillCooldowns['warp-surge']).toBe(3);
    });

    it('warp-surge advances all P1 in-flight fleets by 2 turns', () => {
      const battle = initStageBattle(1, [], 101);
      battle.energy = 100;
      battle.game.fleets = [
        { id: 1, owner: 1, ships: 20, sourceId: 1, destinationId: 2, totalTurns: 5, turnsRemaining: 5 },
        { id: 2, owner: 1, ships: 15, sourceId: 1, destinationId: 3, totalTurns: 2, turnsRemaining: 2 },
        { id: 3, owner: 2, ships: 25, sourceId: 2, destinationId: 1, totalTurns: 5, turnsRemaining: 5 },
      ];

      const after = applyCommanderSkill(battle, 'warp-surge');
      expect(after.game.fleets[0].turnsRemaining).toBe(3);
      expect(after.game.fleets[1].turnsRemaining).toBe(1); // clamped to min 1
      expect(after.game.fleets[2].turnsRemaining).toBe(5); // enemy unaffected
    });

    it('emp-freeze delays all enemy in-flight fleets by 1 turn', () => {
      const battle = initStageBattle(1, [], 102);
      battle.energy = 100;
      battle.game.fleets = [
        { id: 1, owner: 1, ships: 20, sourceId: 1, destinationId: 2, totalTurns: 5, turnsRemaining: 5 },
        { id: 2, owner: 2, ships: 25, sourceId: 2, destinationId: 1, totalTurns: 4, turnsRemaining: 4 },
      ];

      const after = applyCommanderSkill(battle, 'emp-freeze');
      expect(after.game.fleets[0].turnsRemaining).toBe(5);
      expect(after.game.fleets[1].turnsRemaining).toBe(5);
    });

    it('mobilize grants 2 * growthRate ships to all P1 planets', () => {
      const battle = initStageBattle(1, [], 103);
      battle.energy = 100;
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const initialShips = p1Home.ships;

      const after = applyCommanderSkill(battle, 'mobilize');
      const updatedHome = after.game.planets.find((p) => p.id === p1Home.id)!;
      expect(updatedHome.ships).toBe(initialShips + 2 * p1Home.growthRate);
    });
  });

  describe('supernova 25-turn eruption', () => {
    it('erupts on turn 25, resetting the supernova planet and halving nearby planets ships', () => {
      let battle = initStageBattle(1, [], 2025);
      const novaPlanet = battle.game.planets.find((p) => p.owner === 0)!;
      const nearbyPlanet = battle.game.planets.find(
        (p) => p.id !== novaPlanet.id && planetDistance(novaPlanet, p) <= 6
      );

      // Force supernova wonder onto novaPlanet
      battle.wonders = [
        {
          planetId: novaPlanet.id,
          type: 'supernova',
          label: '超新星奇点',
          description: '25 回合后爆发',
          countdown: SUPERNOVA_COUNTDOWN,
        },
      ];
      // Give novaPlanet some owner/ships to verify reset
      novaPlanet.owner = 1;
      novaPlanet.ships = 50;
      novaPlanet.growthRate = 5;

      // Step 24 turns
      for (let t = 0; t < 24; t++) {
        battle = stepRoguelikeTurn(battle, [], []);
      }
      expect(battle.wonders[0].countdown).toBe(1);
      expect(battle.game.planets[novaPlanet.id].ships).toBeGreaterThan(0);

      const nearbyShipsBeforeEruption = nearbyPlanet
        ? battle.game.planets[nearbyPlanet.id].ships +
          (battle.game.planets[nearbyPlanet.id].owner !== 0
            ? battle.game.planets[nearbyPlanet.id].growthRate
            : 0)
        : 0;

      // 25th turn triggers eruption
      battle = stepRoguelikeTurn(battle, [], []);
      expect(battle.wonders[0].countdown).toBe(0);
      const erupted = battle.game.planets[novaPlanet.id];
      expect(erupted.owner).toBe(0);
      expect(erupted.ships).toBe(0);
      expect(erupted.growthRate).toBe(0);

      if (nearbyPlanet) {
        expect(battle.game.planets[nearbyPlanet.id].ships).toBe(
          Math.floor(nearbyShipsBeforeEruption * 0.5)
        );
      }
    });
  });

  describe('daily challenge & relic draft determinism', () => {
    it('getDailyChallenge is deterministic for a given dateKey', () => {
      const a = getDailyChallenge('2025-05-01');
      const b = getDailyChallenge('2025-05-01');
      const c = getDailyChallenge('2025-05-02');

      expect(a).toEqual(b);
      expect(a.dateKey).toBe('2025-05-01');
      expect(a.seed).not.toBe(c.seed);
      expect(DAILY_MUTATORS.map((m) => m.id)).toContain(a.mutator.id);
    });

    it('rollRelicDraft returns 3 unowned relics deterministically', () => {
      const draft1 = rollRelicDraft(['warp-core', 'vanguard-fleet'], 888);
      const draft2 = rollRelicDraft(['warp-core', 'vanguard-fleet'], 888);

      expect(draft1).toEqual(draft2);
      expect(draft1).toHaveLength(3);
      expect(draft1.some((r) => r.id === 'warp-core' || r.id === 'vanguard-fleet')).toBe(false);
    });
  });
});
