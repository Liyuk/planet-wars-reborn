import { describe, expect, it } from 'vitest';
import { ALL_BOTS } from './bots';
import {
  buildChallengeBattleState,
  decodeChallengeHash,
  encodeChallengeHash,
  normalizeChallengeConfig,
  type CustomChallengeConfig,
} from './challenge';
import { strategistBot } from './bots/strategist';
import { enforceStrategyBudget, normalizeStrategyConfig, STRATEGY_BUDGET, STRATEGY_WEIGHT_KEYS } from './customBot';
import { createSnapshot, DEFAULT_MAX_TURNS, planetDistance } from './engine';
import { shipsNeededToCapture, simulatePlanetFuture } from './future';
import {
  decodeShareReplayHash,
  encodeShareReplayHash,
  reconstructShareReplaySnapshots,
} from './replay';
import { deduplicateSpireLeaderboard } from '../utils/workerApi';
import {
  advanceTopologyForTurn,
  applyCommanderSkill,
  COMMANDER_SKILLS,
  computeFogIntel,
  createNewSpireRun,
  createSpireBotView,
  createTopologyForMode,
  DAILY_MUTATORS,
  ENERGY_PER_TURN,
  FINAL_BOSS_BOT_IDS,
  FOG_JAMMING_CLOSE_RANGE,
  generateFogJammingClouds,
  getActiveSynergies,
  getArenaSeasonInfo,
  getDailyChallenge,
  getEffectiveSkillStats,
  getRelicLevel,
  getRelicLevels,
  getSpireRouteInfo,
  INITIAL_ENERGY,
  initStageBattle,
  isFleetVisibleToPlayer,
  NG_APEX_BOT_IDS,
  NG_HIGH_BOT_IDS,
  NG_MID_BOT_IDS,
  resolveStageBotId,
  selectHeirloomRelics,
  isPointInPolygon,
  loadSpireRun,
  MAX_RELIC_LEVEL,
  MAX_SPIRE_STAGE,
  RELICS,
  rollRelicDraft,
  saveSpireRun,
  segmentIntersectsCircle,
  SPIRE_STORAGE_KEY,
  SPIRE_STAGES,
  stepRoguelikeTurn,
  stepSpireTurn,
  SUPERNOVA_COUNTDOWN,
  type RelicArchetype,
  type RoguelikeBattleState,
} from './roguelike';

describe('roguelike core', () => {
  it('defines 32 relics (4 per archetype) across 8 archetypes and 35 spire stages across 7 acts and 5 daily mutators', () => {
    expect(DEFAULT_MAX_TURNS).toBe(500);
    expect(RELICS).toHaveLength(32);
    const archetypes: RelicArchetype[] = [
      'warp',
      'economy',
      'fortress',
      'sniper',
      'navigator',
      'commander',
      'swarm',
      'singularity',
    ];
    for (const arch of archetypes) {
      expect(RELICS.filter((r) => r.archetype === arch)).toHaveLength(4);
    }

    expect(COMMANDER_SKILLS).toHaveLength(3);
    expect(SPIRE_STAGES).toHaveLength(35);
    expect(MAX_SPIRE_STAGE).toBe(35);
    expect(DAILY_MUTATORS).toHaveLength(5);

    const expectedActs: Array<{ act: 1 | 2 | 3 | 4 | 5 | 6 | 7; title: string; count: number }> = [
      { act: 1, title: '星海边缘', count: 5 },
      { act: 2, title: '星云走廊', count: 5 },
      { act: 3, title: '深空要塞', count: 5 },
      { act: 4, title: '终极王座', count: 5 },
      { act: 5, title: '视界迷雾', count: 5 },
      { act: 6, title: '宏大星域', count: 5 },
      { act: 7, title: '法则重构', count: 5 },
    ];
    for (const expected of expectedActs) {
      const stages = SPIRE_STAGES.filter((s) => s.act === expected.act);
      expect(stages).toHaveLength(expected.count);
      for (const s of stages) {
        expect(s.actTitle).toBe(expected.title);
      }
    }

    const act4Boss = SPIRE_STAGES[19];
    expect(act4Boss.stage).toBe(20);
    expect(act4Boss.isBoss).toBe(true);

    const act5Boss = SPIRE_STAGES[24];
    expect(act5Boss.stage).toBe(25);
    expect(act5Boss.isBoss).toBe(true);

    const bossStage = SPIRE_STAGES[34];
    expect(bossStage.stage).toBe(35);
    expect(bossStage.isBoss).toBe(true);
    expect(bossStage.wonders).toBe(3);

    const run = createNewSpireRun(12345);
    expect(run.maxStage).toBe(35);
    expect(run.currentStage).toBe(1);

    const stage1Battle = initStageBattle(1, [], 12345);
    const stage1P2 = stage1Battle.game.planets.find((p) => p.owner === 2)!;
    expect(stage1P2.ships).toBe(60);

    const bossBattle = initStageBattle(35, [], 12345);
    expect(bossBattle.stage).toBe(35);
    expect(FINAL_BOSS_BOT_IDS).toContain(bossBattle.botId);
    expect(bossBattle.wonders.length).toBeLessThanOrEqual(3);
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

    it('aegis-matrix grants +15 starting ships to all owned P1 planets', () => {
      const base = initStageBattle(1, [], 12345);
      const withAegis = initStageBattle(1, ['aegis-matrix'], 12345);

      const baseP1 = base.game.planets.filter((p) => p.owner === 1);
      const aegisP1 = withAegis.game.planets.filter((p) => p.owner === 1);
      expect(aegisP1).toHaveLength(baseP1.length);
      for (let i = 0; i < baseP1.length; i++) {
        expect(aegisP1[i].ships).toBe(baseP1[i].ships + 15);
      }
    });

    it('stellar-bank grants +4 extra commander energy per turn', () => {
      const battle = initStageBattle(1, ['stellar-bank'], 100);
      const next = stepRoguelikeTurn(battle, [], []);
      expect(next.energy).toBe(INITIAL_ENERGY + ENERGY_PER_TURN + 4);
    });

    it('mineral-extractors permanently increases growthRate by +1 on neutral capture', () => {
      const battle = initStageBattle(1, ['mineral-extractors'], 78);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const neutral = battle.game.planets.find((p) => p.owner === 0)!;
      const initialGrowth = neutral.growthRate;

      battle.game.fleets.push({
        id: 1000,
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
      expect(captured.growthRate).toBe(initialGrowth + 1);
    });

    it('slipstream-drive and phase-disruptor modify long-range P1 and incoming P2 flight times', () => {
      const battle = initStageBattle(1, ['slipstream-drive', 'phase-disruptor'], 42);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const p2Home = battle.game.planets.find((p) => p.owner === 2)!;
      const dist = planetDistance(p1Home, p2Home);

      const next = stepRoguelikeTurn(
        battle,
        [{ sourceId: p1Home.id, destinationId: p2Home.id, ships: 10 }],
        [{ sourceId: p2Home.id, destinationId: p1Home.id, ships: 10 }]
      );

      const p1Fleet = next.game.fleets.find((f) => f.owner === 1)!;
      const p2Fleet = next.game.fleets.find((f) => f.owner === 2)!;
      expect(p1Fleet.totalTurns).toBe(dist >= 5 ? dist - 1 : dist);
      expect(p2Fleet.totalTurns).toBe(dist + 1);
    });

    it('thorns-grid reduces incoming enemy fleet effective power by 15%', () => {
      const battle = initStageBattle(1, ['thorns-grid'], 55);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const p2Home = battle.game.planets.find((p) => p.owner === 2)!;

      p1Home.ships = 90;
      p1Home.growthRate = 0;

      // 100 enemy ships * 0.85 = 85 effective attack < 90 defense -> P1 holds with 5 ships
      battle.game.fleets.push({
        id: 1001,
        owner: 2,
        ships: 100,
        sourceId: p2Home.id,
        destinationId: p1Home.id,
        totalTurns: 3,
        turnsRemaining: 1,
      });

      const next = stepRoguelikeTurn(battle, [], []);
      const defended = next.game.planets.find((p) => p.id === p1Home.id)!;
      expect(defended.owner).toBe(1);
      expect(defended.ships).toBe(5);
    });

    it('executioner-core and long-range-optics boost P1 attack power against enemy planets', () => {
      const battle = initStageBattle(1, ['executioner-core', 'long-range-optics'], 66);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const p2Home = battle.game.planets.find((p) => p.owner === 2)!;

      p2Home.ships = 130;
      p2Home.growthRate = 0;

      // 100 P1 ships * (1 + 0.20 + 0.20) = 140 effective attack > 130 defense -> P1 captures
      battle.game.fleets.push({
        id: 1002,
        owner: 1,
        ships: 100,
        sourceId: p1Home.id,
        destinationId: p2Home.id,
        totalTurns: 4,
        turnsRemaining: 1,
      });

      const next = stepRoguelikeTurn(battle, [], []);
      const captured = next.game.planets.find((p) => p.id === p2Home.id)!;
      expect(captured.owner).toBe(1);
    });
  });

  describe('commander skills', () => {
    it('deducts energy, sets cooldown, and prevents reuse while on cooldown or low energy', () => {
      let battle = initStageBattle(1, [], 100);
      expect(battle.energy).toBe(INITIAL_ENERGY); // 25

      // 25 energy is not enough for warp-surge (cost 65)
      const failLowEnergy = applyCommanderSkill(battle, 'warp-surge');
      expect(failLowEnergy.energy).toBe(25);
      expect(failLowEnergy.skillCooldowns['warp-surge']).toBe(0);

      // Step 5 turns -> energy becomes 25 + 5*8 = 65
      for (let i = 0; i < 5; i++) battle = stepRoguelikeTurn(battle, [], []);
      expect(battle.energy).toBe(65);

      const used = applyCommanderSkill(battle, 'warp-surge');
      expect(used.energy).toBe(0);
      expect(used.skillCooldowns['warp-surge']).toBe(8);

      // Give energy back, still blocked by cooldown
      const retryOnCd = applyCommanderSkill({ ...used, energy: 100 }, 'warp-surge');
      expect(retryOnCd.energy).toBe(100);
      expect(retryOnCd.skillCooldowns['warp-surge']).toBe(8);
    });

    it('warp-surge advances all P1 in-flight fleets by 1 turn', () => {
      const battle = initStageBattle(1, [], 101);
      battle.energy = 100;
      battle.game.fleets = [
        { id: 1, owner: 1, ships: 20, sourceId: 1, destinationId: 2, totalTurns: 5, turnsRemaining: 5 },
        { id: 2, owner: 1, ships: 15, sourceId: 1, destinationId: 3, totalTurns: 1, turnsRemaining: 1 },
        { id: 3, owner: 2, ships: 25, sourceId: 2, destinationId: 1, totalTurns: 5, turnsRemaining: 5 },
      ];

      const after = applyCommanderSkill(battle, 'warp-surge');
      expect(after.game.fleets[0].turnsRemaining).toBe(4);
      expect(after.game.fleets[1].turnsRemaining).toBe(1); // clamped to min 1
      expect(after.game.fleets[2].turnsRemaining).toBe(5); // enemy unaffected
    });

    it('emp-freeze delays up to 3 largest enemy in-flight fleets by 1 turn', () => {
      const battle = initStageBattle(1, [], 102);
      battle.energy = 100;
      battle.game.fleets = [
        { id: 1, owner: 1, ships: 20, sourceId: 1, destinationId: 2, totalTurns: 5, turnsRemaining: 5 },
        { id: 2, owner: 2, ships: 10, sourceId: 2, destinationId: 1, totalTurns: 4, turnsRemaining: 4 },
        { id: 3, owner: 2, ships: 40, sourceId: 2, destinationId: 1, totalTurns: 4, turnsRemaining: 4 },
        { id: 4, owner: 2, ships: 30, sourceId: 2, destinationId: 1, totalTurns: 4, turnsRemaining: 4 },
        { id: 5, owner: 2, ships: 25, sourceId: 2, destinationId: 1, totalTurns: 4, turnsRemaining: 4 },
      ];

      const after = applyCommanderSkill(battle, 'emp-freeze');
      expect(after.game.fleets.find((f) => f.id === 1)!.turnsRemaining).toBe(5);
      expect(after.game.fleets.find((f) => f.id === 2)!.turnsRemaining).toBe(4); // smallest 4th untouched
      expect(after.game.fleets.find((f) => f.id === 3)!.turnsRemaining).toBe(5);
      expect(after.game.fleets.find((f) => f.id === 4)!.turnsRemaining).toBe(5);
      expect(after.game.fleets.find((f) => f.id === 5)!.turnsRemaining).toBe(5);
    });

    it('mobilize grants 1 * growthRate ships to the 3 lowest-ship P1 planets', () => {
      const battle = initStageBattle(1, [], 103);
      battle.energy = 100;
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const initialShips = p1Home.ships;

      const after = applyCommanderSkill(battle, 'mobilize');
      const updatedHome = after.game.planets.find((p) => p.id === p1Home.id)!;
      expect(updatedHome.ships).toBe(initialShips + p1Home.growthRate);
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

    it('rollRelicDraft returns 3 deterministic relics including upgradeable Lv.1 relics', () => {
      const draft1 = rollRelicDraft(['warp-core', 'vanguard-fleet'], 888);
      const draft2 = rollRelicDraft(['warp-core', 'vanguard-fleet'], 888);

      expect(draft1).toEqual(draft2);
      expect(draft1).toHaveLength(3);
      expect(new Set(draft1.map((r) => r.id)).size).toBe(3);
      expect(draft1.some((r) => r.id === 'warp-core' || r.id === 'vanguard-fleet')).toBe(true);
    });
  });

  describe('spire topology, hazards, and 25-floor lore & algo tags', () => {
    it('provides non-empty lore, loreEn, tip, tipEn, algoTag, and algoTagEn for all 25 stages', () => {
      for (const stage of SPIRE_STAGES) {
        expect(stage.lore.trim().length).toBeGreaterThan(0);
        expect(stage.loreEn.trim().length).toBeGreaterThan(0);
        expect(stage.tip.trim().length).toBeGreaterThan(0);
        expect(stage.tipEn.trim().length).toBeGreaterThan(0);
        expect(stage.algoTag.trim().length).toBeGreaterThan(0);
        expect(stage.algoTagEn.trim().length).toBeGreaterThan(0);
      }
    });

    it('Act I-II have no hazards, Act III has asteroidBelt (+ hyperspace in 13-15), Act IV has blackHole & hyperspaceLanes with no planet inside blackHole', () => {
      for (let s = 1; s <= 10; s++) {
        const b = initStageBattle(s, [], 1000 + s);
        expect(b.topology?.blackHole).toBeUndefined();
        expect(b.topology?.asteroidBelt).toBeUndefined();
        expect(b.topology?.hyperspaceLanes ?? []).toHaveLength(0);
      }

      for (let s = 11; s <= 15; s++) {
        const b = initStageBattle(s, [], 2000 + s);
        expect(b.topology?.blackHole).toBeUndefined();
        expect(b.topology?.asteroidBelt).toBeDefined();
        expect(b.topology?.asteroidBelt?.delayTurns).toBe(2);
        expect(b.topology?.asteroidBelt?.attritionRate).toBe(0.1);
        if (s <= 12) {
          expect(b.topology?.hyperspaceLanes).toHaveLength(0);
        } else {
          expect(b.topology?.hyperspaceLanes).toHaveLength(1);
          const lane = b.topology!.hyperspaceLanes[0];
          expect(b.game.planets[lane.fromId].owner).toBe(0);
          expect(b.game.planets[lane.toId].owner).toBe(0);
        }
      }

      for (let s = 16; s <= 20; s++) {
        const b = initStageBattle(s, [], 3000 + s);
        const bh = b.topology?.blackHole;
        expect(bh).toBeDefined();
        expect(b.topology?.asteroidBelt).toBeUndefined();
        expect(b.topology!.hyperspaceLanes.length).toBeGreaterThanOrEqual(1);
        expect(b.topology!.hyperspaceLanes.length).toBeLessThanOrEqual(2);

        for (const p of b.game.planets) {
          const dist = Math.hypot(p.x - bh!.cx, p.y - bh!.cy);
          expect(dist).toBeGreaterThan(bh!.radius);
        }
      }
    });

    it('segmentIntersectsCircle detects intersections accurately', () => {
      expect(segmentIntersectsCircle(0, 0, 10, 0, 5, 1, 2)).toBe(true);
      expect(segmentIntersectsCircle(0, 0, 10, 0, 5, 3, 2)).toBe(false);
      expect(segmentIntersectsCircle(0, 0, 2, 0, 5, 0, 2)).toBe(false);
    });

    it('createSpireBotView returns Infinity across a black hole', () => {
      const battle = initStageBattle(16, [], 4242);
      const bh = battle.topology!.blackHole!;
      const p0 = battle.game.planets[0];
      const p1 = battle.game.planets[1];
      // Place p0 and p1 on opposite sides of the black hole
      p0.x = bh.cx - bh.radius - 2;
      p0.y = bh.cy;
      p1.x = bh.cx + bh.radius + 2;
      p1.y = bh.cy;

      const view = createSpireBotView(battle, 1);
      expect(view.distance(p0.id, p1.id)).toBe(Infinity);
      expect(getSpireRouteInfo(battle, p0.id, p1.id).blocked).toBe(true);
    });

    it('stepSpireTurn rejects blocked orders and applies hyperspace speed-up & asteroid delay/attrition', () => {
      // 1. Blocked order by black hole
      const bhBattle = initStageBattle(16, [], 5001);
      const bh = bhBattle.topology!.blackHole!;
      const p1Home = bhBattle.game.planets.find((p) => p.owner === 1)!;
      const target = bhBattle.game.planets.find((p) => p.id !== p1Home.id)!;
      p1Home.x = bh.cx - bh.radius - 2;
      p1Home.y = bh.cy;
      target.x = bh.cx + bh.radius + 2;
      target.y = bh.cy;
      const initialShips = p1Home.ships;

      const afterBlocked = stepSpireTurn(
        bhBattle,
        [{ sourceId: p1Home.id, destinationId: target.id, ships: 20 }],
        []
      );
      expect(afterBlocked.game.fleets).toHaveLength(0);
      expect(afterBlocked.game.planets[p1Home.id].ships).toBe(initialShips + p1Home.growthRate);

      // 2. Hyperspace lane halves flight time (min 1)
      const laneBattle = initStageBattle(13, [], 5002);
      const lane = laneBattle.topology!.hyperspaceLanes[0];
      const laneSrc = laneBattle.game.planets[lane.fromId];
      const laneDst = laneBattle.game.planets[lane.toId];
      laneSrc.owner = 1;
      laneSrc.ships = 50;
      const baseDist = planetDistance(laneSrc, laneDst);
      // Ensure route doesn't accidentally hit asteroid belt for this isolated check
      laneBattle.topology = { hyperspaceLanes: [lane] };

      const afterLane = stepSpireTurn(
        laneBattle,
        [{ sourceId: laneSrc.id, destinationId: laneDst.id, ships: 20 }],
        []
      );
      expect(afterLane.game.fleets).toHaveLength(1);
      expect(afterLane.game.fleets[0].totalTurns).toBe(Math.max(1, Math.ceil(baseDist / 2)));

      // 3. Asteroid belt adds +2T delay and 10% attrition
      const astBattle = initStageBattle(11, [], 5003);
      const belt = astBattle.topology!.asteroidBelt!;
      const astSrc = astBattle.game.planets.find((p) => p.owner === 1)!;
      const astDst = astBattle.game.planets.find((p) => p.id !== astSrc.id)!;
      astSrc.x = belt.cx - belt.radius - 2;
      astSrc.y = belt.cy;
      astDst.x = belt.cx + belt.radius + 2;
      astDst.y = belt.cy;
      const astDist = planetDistance(astSrc, astDst);

      const afterAst = stepSpireTurn(
        astBattle,
        [{ sourceId: astSrc.id, destinationId: astDst.id, ships: 30 }],
        []
      );
      expect(afterAst.game.fleets).toHaveLength(1);
      expect(afterAst.game.fleets[0].totalTurns).toBe(astDist + 2);
      expect(afterAst.game.fleets[0].ships).toBe(27);
    });

    it('guards simulatePlanetFuture and shipsNeededToCapture against Infinity horizon from blocked black-hole routes', () => {
      const battle = initStageBattle(16, [], 5004);
      const target = battle.game.planets[0];

      const timeline = simulatePlanetFuture(target, battle.game.fleets, Infinity);
      expect(timeline).toHaveLength(1);
      expect(timeline[0]).toEqual({ turnOffset: 0, owner: target.owner, ships: target.ships });

      expect(shipsNeededToCapture(target, battle.game.fleets, Infinity)).toBeNull();
      expect(shipsNeededToCapture(target, battle.game.fleets, Number.NaN)).toBeNull();
    });

    it('Act V Fog of War hides distant enemy fleets and reveals them when a scout approaches', () => {
      const battle = initStageBattle(21, [], 6001);
      const p1Home = battle.game.planets.find((p) => p.owner === 1)!;
      const p2Home = battle.game.planets.find((p) => p.owner === 2)!;
      const farNeutral = battle.game.planets.find((p) => p.owner === 0 && Math.hypot(p.x - p1Home.x, p.y - p1Home.y) > 9.5)!;
      expect(battle.topology?.fogOfWar?.sensorRadius).toBe(9);

      // Enemy fleet near farNeutral (> 9.5 units from P1 home) is hidden
      battle.game.fleets = [
        { id: 1, owner: 2, ships: 25, sourceId: p2Home.id, destinationId: farNeutral.id, totalTurns: 20, turnsRemaining: 1 },
      ];
      const hiddenView = createSpireBotView(battle, 1);
      expect(hiddenView.enemyFleets).toHaveLength(0);

      // A 1-ship P1 scout fleet near farNeutral reveals the enemy fleet
      battle.game.fleets.push({
        id: 2,
        owner: 1,
        ships: 1,
        sourceId: p1Home.id,
        destinationId: farNeutral.id,
        totalTurns: 10,
        turnsRemaining: 1,
      });
      const revealedView = createSpireBotView(battle, 1);
      expect(revealedView.enemyFleets).toHaveLength(1);
    });

    it('Act V Fuel Range blocks long direct hops while allowing short hops and hyperspace lanes', () => {
      const battle = initStageBattle(22, [], 6002);
      const fuelRange = battle.topology!.fuelRange!;
      expect(fuelRange).toBeGreaterThanOrEqual(9);
      const lane = battle.topology!.hyperspaceLanes[0];

      // Hyperspace lane bypasses fuelRange
      const laneRoute = getSpireRouteInfo(battle, lane.fromId, lane.toId);
      expect(laneRoute.outOfRange).toBe(false);
      expect(laneRoute.blocked).toBe(false);

      // Synthetic far planet exceeds fuelRange
      const farBattle = initStageBattle(22, [], 6003);
      farBattle.game.planets[0].x = 0;
      farBattle.game.planets[0].y = 0;
      farBattle.game.planets[1].x = fuelRange + 5;
      farBattle.game.planets[1].y = 0;
      farBattle.topology = { ...farBattle.topology!, hyperspaceLanes: [] };
      const farRoute = getSpireRouteInfo(farBattle, 0, 1);
      expect(farRoute.outOfRange).toBe(true);
      expect(farRoute.blocked).toBe(true);
      expect(createSpireBotView(farBattle, 1).distance(0, 1)).toBe(Infinity);
    });

    it('Act V Dynamic Graph rotates orbiting asteroid belt at turn 10 and re-pairs wormholes at turn 20', () => {
      const battle = initStageBattle(25, [], 6004);
      const initBelt = battle.topology!.asteroidBelt!;
      expect(initBelt.orbit).toBeDefined();

      const t10 = advanceTopologyForTurn(battle.topology, battle.game.planets, 10);
      expect(t10.events.length).toBeGreaterThan(0);
      expect(t10.topology!.asteroidBelt!.orbit!.angle).not.toBe(initBelt.orbit!.angle);

      const t20 = advanceTopologyForTurn(t10.topology, battle.game.planets, 20);
      expect(t20.events.length).toBe(2);
    });

    it('getArenaSeasonInfo rotates across all 4 hazard modes weekly and createTopologyForMode supports fog', () => {
      const baseMs = Date.UTC(2026, 0, 1);
      const weekMs = 7 * 86400 * 1000;
      const modes = new Set([0, 1, 2, 3].map((w) => getArenaSeasonInfo(new Date(baseMs + w * weekMs)).hazardMode));
      expect(modes).toEqual(new Set(['none', 'asteroid', 'blackhole', 'fog']));

      const battle = initStageBattle(1, [], 7001);
      const fogTopo = createTopologyForMode(battle.game.planets, 'fog', 7001);
      expect(fogTopo?.fogOfWar?.sensorRadius).toBe(9);
      expect(fogTopo?.hyperspaceLanes.length).toBe(1);
    });

    it('computeFogIntel detects suspected hidden launches when enemy garrison drops outside radar', () => {
      const battle = initStageBattle(21, [], 7002);
      const prevSnap = createSnapshot(battle.game);
      const nextBattle = initStageBattle(21, [], 7002);
      const enemyHome = nextBattle.game.planets.find((p) => p.owner === 2)!;
      enemyHome.ships = Math.max(0, enemyHome.ships - 25);
      const currSnap = createSnapshot(nextBattle.game);

      const intel = computeFogIntel(currSnap, prevSnap, 1, 9);
      expect(intel.enemyGrowth).toBeGreaterThan(0);
      expect(intel.suspectedHiddenLaunches.some((h) => h.planetId === enemyHome.id && h.shipDrop >= 25)).toBe(true);
    });

    it('encodeShareReplayHash / decodeShareReplayHash round-trips and reconstructs topology replay', () => {
      const hash = encodeShareReplayHash({
        v: 1,
        blue: '玩家脚本',
        red: 'Sol-Champion',
        preset: 'random',
        seed: 4242,
        hazardMode: 'blackhole',
        totalTurns: 2,
        orders: [{ t: 0, p1: [], p2: [] }],
      });
      expect(hash.startsWith('#replay=')).toBe(true);
      const decoded = decodeShareReplayHash(hash);
      expect(decoded).not.toBeNull();
      expect(decoded!.blue).toBe('玩家脚本');
      expect(decoded!.hazardMode).toBe('blackhole');

      const reconstructed = reconstructShareReplaySnapshots(decoded!);
      expect(reconstructed.topology?.blackHole).toBeDefined();
      expect(reconstructed.snapshots.length).toBeGreaterThanOrEqual(2);
    });

    it('deduplicateSpireLeaderboard ranks by highest floor then fewest turns per user', () => {
      const entries = deduplicateSpireLeaderboard([
        { id: '1', userId: 'usr_a', nickname: 'Alpha', floor: 12, turns: 40, relicCount: 3, createdAt: 1000 },
        { id: '2', userId: 'usr_a', nickname: 'Alpha', floor: 15, turns: 60, relicCount: 4, createdAt: 2000 },
        { id: '3', userId: 'usr_b', nickname: 'Beta', floor: 15, turns: 45, relicCount: 4, createdAt: 1500 },
      ]);
      expect(entries).toHaveLength(2);
      expect(entries[0].userId).toBe('usr_b'); // same floor 15, fewer turns (45 < 60)
      expect(entries[1].userId).toBe('usr_a');
      expect(entries[1].floor).toBe(15);
    });

    it('advances through Act V -> Act VI -> Act VII (F21-F35) even when all 32 relics are maxed at Lv.3 and migrates legacy F20/F25/F30 completed runs', () => {
      const allRelics = RELICS.flatMap((r) => [r.id, r.id, r.id]);
      expect(rollRelicDraft(allRelics, 123)).toHaveLength(0);

      for (let stage = 21; stage <= 35; stage++) {
        const b = initStageBattle(stage, allRelics, 7700 + stage);
        expect(b.stage).toBe(stage);
      }

      const store = new Map<string, string>();
      const prevStorage = globalThis.localStorage;
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => { store.set(k, v); },
          removeItem: (k: string) => { store.delete(k); },
        },
      });
      try {
        for (const legacyFloor of [20, 25, 30]) {
          saveSpireRun({
            runId: `legacy-${legacyFloor}`,
            seed: 999,
            currentStage: legacyFloor,
            maxStage: legacyFloor,
            ownedRelicIds: allRelics,
            bossBotId: 'sol-champion',
            completed: true,
            failed: false,
            startedAt: 1000,
          });
          const migrated = loadSpireRun();
          expect(migrated).not.toBeNull();
          expect(migrated!.currentStage).toBe(legacyFloor + 1);
          expect(migrated!.maxStage).toBe(35);
          expect(migrated!.completed).toBe(false);
        }
        expect(store.has(SPIRE_STORAGE_KEY)).toBe(true);
      } finally {
        Object.defineProperty(globalThis, 'localStorage', {
          configurable: true,
          value: prevStorage,
        });
      }
    });

    it('strategistBot finishes off crushing endgames under growth-1.5 daily mutator without stalling', () => {
      const battle = initStageBattle(13, [], 8801, DAILY_MUTATORS.find((m) => m.id === 'growth-1.5'));
      for (const p of battle.game.planets) {
        p.owner = 2;
        p.ships = 500;
      }
      const lastP1 = battle.game.planets[0];
      lastP1.owner = 1;
      lastP1.ships = 8;
      lastP1.growthRate = 5;

      let state = battle;
      for (let t = 0; t < 20 && state.game.winner === null; t++) {
        const o2 = strategistBot.decideOrders(createSpireBotView(state, 2));
        state = stepSpireTurn(state, [], o2);
      }
      expect(state.game.winner).toBe(2);
    });

    it('Mercy Rule ends the match on the 5th consecutive dominant turn', () => {
      let state = initStageBattle(1, [], 8802);
      for (const p of state.game.planets) {
        p.owner = 1;
        p.ships = 120;
      }
      const lastEnemy = state.game.planets[state.game.planets.length - 1];
      lastEnemy.owner = 2;
      lastEnemy.ships = 10;
      lastEnemy.growthRate = 0;

      for (let t = 0; t < 4; t++) {
        state = stepSpireTurn(state, [], []);
        expect(state.game.winner).toBeNull();
        expect(state.mercyStreak).toBe(t + 1);
      }
      state = stepSpireTurn(state, [], []);
      expect(state.game.winner).toBe(1);
      expect(state.events.some((e) => e.includes('敌军全线溃散'))).toBe(true);
    });

    it('supports relic leveling (Lv.1 -> Lv.2 -> Lv.3) and excludes Lv.3 relics from drafts', () => {
      const owned = ['warp-core', 'warp-core', 'warp-core', 'vanguard-fleet', 'vanguard-fleet'];
      const levels = getRelicLevels(owned);
      expect(levels.get('warp-core')).toBe(MAX_RELIC_LEVEL);
      expect(levels.get('vanguard-fleet')).toBe(2);
      expect(getRelicLevel(owned, 'deep-radar')).toBe(0);

      const draft = rollRelicDraft(owned, 4242, 3);
      expect(draft).toHaveLength(3);
      expect(draft.some((r) => r.id === 'warp-core')).toBe(false);
      expect(draft.some((r) => r.id === 'vanguard-fleet')).toBe(true);

      const base = initStageBattle(24, [], 8803);
      const upgraded = initStageBattle(
        24,
        ['vanguard-fleet', 'vanguard-fleet', 'deep-radar', 'deep-radar', 'fuel-extender', 'fuel-extender', 'tactical-capacitor'],
        8803
      );
      const baseHome = base.game.planets.find((p) => p.owner === 1)!;
      const upHome = upgraded.game.planets.find((p) => p.owner === 1)!;
      expect(upHome.ships).toBe(baseHome.ships + 75);
      expect(upgraded.energy).toBe(Math.min(100, INITIAL_ENERGY + 40)); // +20 deep-radar Lv2 +20 tactical-capacitor Lv1
      expect(upgraded.topology!.fogOfWar!.sensorRadius).toBe(base.topology!.fogOfWar!.sensorRadius + 6);
      expect(upgraded.topology!.fuelRange).toBe(base.topology!.fuelRange! + 4);
    });

    it('activates 2pt and 4pt archetype build synergies for commander and sniper builds', () => {
      const cmdRelics = ['tactical-capacitor', 'tactical-capacitor', 'cooldown-overdrive', 'war-drum'];
      const synMap = new Map(getActiveSynergies(cmdRelics).map((s) => [s.archetype, s]));
      expect(synMap.get('commander')?.points).toBe(4);
      expect(synMap.get('commander')?.tier).toBe(2);

      const battle = initStageBattle(1, cmdRelics, 8805);
      const warpStats = getEffectiveSkillStats(battle, 'warp-surge');
      expect(warpStats.cost).toBe(45); // 65 - 20 (4pt commander synergy)
      expect(warpStats.cooldown).toBe(7); // 8 - 1 (cooldown-overdrive Lv1)

      const p1HomeBefore = battle.game.planets.find((p) => p.owner === 1)!.ships;
      const afterSkill = applyCommanderSkill(battle, 'warp-surge');
      const p1HomeAfter = afterSkill.game.planets.find((p) => p.owner === 1)!.ships;
      expect(p1HomeAfter).toBe(p1HomeBefore + 2); // war-drum Lv1

      // 2pt sniper synergy refunds +8 ships on capturing an enemy planet
      const sniperBattle = initStageBattle(1, ['executioner-core', 'executioner-core'], 8806);
      const src = sniperBattle.game.planets.find((p) => p.owner === 1)!;
      const dst = sniperBattle.game.planets.find((p) => p.owner === 2)!;
      src.ships = 200;
      src.x = 10;
      src.y = 10;
      dst.x = 11;
      dst.y = 10;
      dst.ships = 10;
      dst.growthRate = 0;
      const stepped = stepRoguelikeTurn(sniperBattle, [{ sourceId: src.id, destinationId: dst.id, ships: 100 }], []);
      expect(stepped.game.planets[dst.id].owner).toBe(1);
      expect(stepped.events.some((e) => e.includes('狙击羁绊'))).toBe(true);
    });

    it('enforces the 340-point tactical budget in normalizeStrategyConfig and enforceStrategyBudget', () => {
      const normalized = normalizeStrategyConfig({
        aggression: 1,
        expansion: 1,
        defense: 1,
        sniping: 1,
        frontline: 1,
        sendRatio: 0.95,
      });
      const sum = STRATEGY_WEIGHT_KEYS.reduce((acc, k) => acc + normalized[k], 0);
      expect(sum).toBeLessThanOrEqual(STRATEGY_BUDGET + 1e-6);

      const clamped = enforceStrategyBudget(
        { aggression: 1, expansion: 0.9, defense: 0.9, sniping: 0.9, frontline: 0.5, sendRatio: 0.65 },
        'aggression'
      );
      expect(clamped.aggression).toBeCloseTo(0.2, 2);
    });

    it('generates deterministic irregular jamming clouds and limits radar visibility inside them', () => {
      const battle = initStageBattle(21, [], 9001);
      const cloudsA = generateFogJammingClouds(battle.game.planets, 9001);
      const cloudsB = generateFogJammingClouds(battle.game.planets, 9001);
      expect(cloudsA).toEqual(cloudsB);
      expect(cloudsA.length).toBeGreaterThanOrEqual(2);
      expect(cloudsA.length).toBeLessThanOrEqual(3);
      for (const c of cloudsA) {
        expect(c.points.length).toBe(12);
        expect(isPointInPolygon(c.cx, c.cy, c.points)).toBe(true);
      }

      const upgraded = initStageBattle(21, ['deep-radar'], 9001);
      expect(upgraded.topology!.fogOfWar!.sensorRadius).toBe(battle.topology!.fogOfWar!.sensorRadius + 3);
      expect(upgraded.topology!.fogOfWar!.jammingClouds?.length).toBe(battle.topology!.fogOfWar!.jammingClouds?.length);

      // Enemy fleet inside a square cloud is hidden at distance 5 (< sensorRadius 9) and visible at <= FOG_JAMMING_CLOSE_RANGE
      const cloud = {
        cx: 15,
        cy: 15,
        points: [
          { x: 12, y: 12 },
          { x: 18, y: 12 },
          { x: 18, y: 18 },
          { x: 12, y: 18 },
        ],
      };
      const testPlanets = [
        { id: 0, x: 10, y: 15, owner: 1 as const, ships: 50, growthRate: 2 },
        { id: 1, x: 15, y: 15, owner: 2 as const, ships: 50, growthRate: 2 },
        { id: 2, x: 15, y: 15, owner: 2 as const, ships: 50, growthRate: 2 },
      ];
      const enemyFleet = {
        id: 1,
        owner: 2 as const,
        ships: 20,
        sourceId: 1,
        destinationId: 2,
        totalTurns: 5,
        turnsRemaining: 5,
      };
      expect(isFleetVisibleToPlayer(enemyFleet, testPlanets, [enemyFleet], 1, 9, [cloud])).toBe(false);
      // Move friendly planet within FOG_JAMMING_CLOSE_RANGE
      testPlanets[0].x = 15 - (FOG_JAMMING_CLOSE_RANGE - 0.5);
      expect(isFleetVisibleToPlayer(enemyFleet, testPlanets, [enemyFleet], 1, 9, [cloud])).toBe(true);
    });

    it('builds Act VI Mega-Galaxy (36->52 planets) with transparent NG+ scaling', () => {
      const counts = [36, 40, 44, 48, 52];
      counts.forEach((expectedCount, idx) => {
        const b = initStageBattle(26 + idx, [], 9100 + idx);
        expect(b.game.planets.length).toBeGreaterThanOrEqual(expectedCount - 1);
        expect(b.game.planets[0].growthRate).toBeGreaterThanOrEqual(8);
      });
      const f29 = initStageBattle(29, [], 9103);
      expect(f29.game.maxTurns).toBe(120);

      const base = initStageBattle(26, [], 9200, undefined, 0);
      const ng2 = initStageBattle(26, [], 9200, undefined, 2);
      const baseP2 = base.game.planets.filter((p) => p.owner === 2);
      const ng2P2 = ng2.game.planets.filter((p) => p.owner === 2);
      expect(ng2P2.length).toBeGreaterThan(baseP2.length);
      expect(ng2.game.planets.find((p) => p.id === 2)!.ships).toBeGreaterThan(
        base.game.planets.find((p) => p.id === 2)!.ships
      );
      expect(ng2.game.planets.find((p) => p.id === 2)!.growthRate).toBeGreaterThan(
        base.game.planets.find((p) => p.id === 2)!.growthRate
      );
    });

    it('enforces Act VII (F31-F35) view.rules laws and keeps all 30 built-in bots crash-free', () => {
      const f35 = initStageBattle(35, [], 9300);
      const view = createSpireBotView(f35, 1);
      expect(view.rules?.bountyPlanetIds?.length).toBe(2);
      expect(view.rules?.maxOrdersPerTurn).toBe(5);
      expect(view.rules?.planetShipCap).toBe(180);
      expect(view.rules?.solarFlareInTurns).toBe(12);
      expect(view.rules?.neutralAwakenInTurns).toBe(10);
      expect(view.rules?.fleetIntercept).toBe(true);
      expect(view.rules?.space3d).toBe(true);
      expect(f35.game.planets.some((p) => (p.z ?? 0) !== 0)).toBe(true);

      // Order cap truncates > maxOrdersPerTurn
      const p1 = f35.game.planets.find((p) => p.owner === 1)!;
      p1.ships = 500;
      const targets = f35.game.planets.filter((p) => p.owner !== 1).slice(0, 8);
      const manyOrders = targets.map((t) => ({ sourceId: p1.id, destinationId: t.id, ships: 10 }));
      const afterCap = stepRoguelikeTurn(f35, manyOrders, []);
      expect(afterCap.events.some((e) => e.includes('电磁静默'))).toBe(true);

      // Population overload stops growth at planetShipCap
      const cappedBattle = initStageBattle(33, [], 9301);
      const myP = cappedBattle.game.planets.find((p) => p.owner === 1)!;
      myP.ships = 180;
      const afterCapGrowth = stepRoguelikeTurn(cappedBattle, [], []);
      expect(afterCapGrowth.game.planets[myP.id].ships).toBe(180);

      // All 30 built-in bots execute safely on Act VI (F28) & Act VII (F35)
      for (const stage of [28, 35]) {
        const b = initStageBattle(stage, [], 9400 + stage);
        const v1 = createSpireBotView(b, 1);
        for (const bot of ALL_BOTS) {
          const orders = bot.decideOrders(v1);
          expect(Array.isArray(orders)).toBe(true);
        }
      }
    });

    it('supports swarm and singularity relics with 2pt/4pt synergies', () => {
      const swarmRelics = ['hive-spawner', 'overwhelm-aura', 'split-fission', 'zerg-rush-core'];
      const singRelics = ['gravity-siphon', 'entropy-field', 'dark-matter-core', 'nova-harvest'];
      const syn = new Map(getActiveSynergies([...swarmRelics, ...singRelics]).map((s) => [s.archetype, s]));
      expect(syn.get('swarm')?.tier).toBe(2);
      expect(syn.get('singularity')?.tier).toBe(2);

      const b = initStageBattle(1, ['dark-matter-core'], 9500);
      b.energy = 100;
      const boosted = applyCommanderSkill(b, 'warp-surge');
      expect(boosted.darkMatterBoostTurns).toBe(1);
    });

    it('supports NG+ heirloom relic inheritance, AI tier promotion, and uncapped Boss scaling', () => {
      const owned = [
        'warp-core',
        'vanguard-fleet',
        'vanguard-fleet',
        'aegis-matrix',
        'aegis-matrix',
        'aegis-matrix',
        'warp-core',
      ];
      const heirlooms = selectHeirloomRelics(owned, 2);
      const lvMap = getRelicLevels(heirlooms);
      expect(lvMap.size).toBe(2);
      expect(lvMap.get('aegis-matrix')).toBe(3);
      expect(lvMap.get('warp-core')).toBe(2);

      const ng0Run = createNewSpireRun(555, 0);
      expect(ng0Run.ownedRelicIds).toEqual([]);
      const ng1Run = createNewSpireRun(555, 1, heirlooms);
      expect(ng1Run.ownedRelicIds).toEqual(heirlooms);
      expect(ng1Run.inheritedRelicIds).toEqual(heirlooms);

      const f1 = SPIRE_STAGES[0];
      const f11 = SPIRE_STAGES[10];
      const f35 = SPIRE_STAGES[34];
      expect(resolveStageBotId(f1, 0, 123)).toBe(f1.botId);
      expect(NG_MID_BOT_IDS as readonly string[]).toContain(resolveStageBotId(f1, 1, 123));
      expect(NG_MID_BOT_IDS as readonly string[]).toContain(resolveStageBotId(f1, 2, 123));
      expect(NG_HIGH_BOT_IDS as readonly string[]).toContain(resolveStageBotId(f1, 4, 123));
      expect(NG_APEX_BOT_IDS as readonly string[]).toContain(resolveStageBotId(f11, 4, 123));
      expect(NG_APEX_BOT_IDS as readonly string[]).toContain(resolveStageBotId(f35, 1, 123));

      const boss0 = initStageBattle(35, [], 9900, undefined, 0);
      const boss4 = initStageBattle(35, [], 9900, undefined, 4);
      const boss8 = initStageBattle(35, [], 9900, undefined, 8);
      const p2Count0 = boss0.game.planets.filter((p) => p.owner === 2).length;
      const p2Count4 = boss4.game.planets.filter((p) => p.owner === 2).length;
      const p2Count8 = boss8.game.planets.filter((p) => p.owner === 2).length;
      expect(p2Count4).toBeGreaterThan(p2Count0);
      expect(p2Count4).toBeGreaterThan(4); // breaks old 3-colony cap
      expect(p2Count8).toBeGreaterThanOrEqual(p2Count4);
      expect(boss8.game.planets.find((p) => p.id === 2)!.ships).toBeGreaterThan(
        boss4.game.planets.find((p) => p.id === 2)!.ships
      );
      // Neutral garrison thickening
      const sharedNeutral = boss0.game.planets.find(
        (p) => p.owner === 0 && boss8.game.planets[p.id]?.owner === 0 && p.ships > 0
      );
      expect(sharedNeutral).toBeTruthy();
      expect(boss8.game.planets[sharedNeutral!.id].ships).toBeGreaterThan(sharedNeutral!.ships);
    });
  });
});

describe('custom challenge hash', () => {
  const sample = (): CustomChallengeConfig =>
    normalizeChallengeConfig({
      v: 1,
      title: '星门试炼',
      note: '抢下赏金星再撤退',
      preset: 'twin-bridges',
      seed: 424242,
      hazardMode: 'asteroid',
      botId: 'sol-champion',
      enemyStartingShips: 180,
      enemyExtraColonies: 2,
      maxTurns: 160,
      bountyPlanets: 2,
      maxOrdersPerTurn: 4,
      planetShipCap: 180,
      solarFlarePeriod: 12,
    });

  it('round-trips UTF-8 challenge configs through #challenge= base64url', () => {
    const cfg = sample();
    const hash = encodeChallengeHash(cfg);
    expect(hash.startsWith('#challenge=')).toBe(true);
    expect(hash.slice('#challenge='.length)).not.toMatch(/[+/=]/);
    expect(decodeChallengeHash(hash)).toEqual(cfg);
    expect(decodeChallengeHash(`https://play.example/app${hash}`)).toEqual(cfg);
    expect(encodeChallengeHash(decodeChallengeHash(hash)!)).toBe(hash);
  });

  function pack(payload: unknown): string {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `#challenge=${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')}`;
  }

  it('rejects invalid, truncated, and out-of-bounds challenge payloads', () => {
    expect(decodeChallengeHash('')).toBeNull();
    expect(decodeChallengeHash('#challenge=')).toBeNull();
    expect(decodeChallengeHash('#challenge=@@@')).toBeNull();
    expect(decodeChallengeHash('#challenge=not-json')).toBeNull();
    expect(decodeChallengeHash('#room=ABC123')).toBeNull();
    expect(decodeChallengeHash(pack({ ...sample(), v: 2 }))).toBeNull();
    expect(decodeChallengeHash(pack({ ...sample(), enemyStartingShips: 10 }))).toBeNull();
    expect(decodeChallengeHash(pack({ ...sample(), botId: 'not-a-bot' }))).toBeNull();
    expect(decodeChallengeHash(pack({ ...sample(), preset: 'missing-map' }))).toBeNull();
    expect(decodeChallengeHash(pack({ ...sample(), maxOrdersPerTurn: 2 }))).toBeNull();
    expect(decodeChallengeHash(pack({ ...sample(), solarFlarePeriod: 7 }))).toBeNull();
    expect(decodeChallengeHash('#challenge=eyJ2IjoxfQ')).toBeNull();
  });

  it('builds a battle state from map generation, enemy setup, and Act VII laws', () => {
    const battle = buildChallengeBattleState(sample());
    expect(battle.game.maxTurns).toBe(160);
    expect(battle.botId).toBe('sol-champion');
    expect(battle.game.planets.some((planet) => planet.owner === 2 && planet.ships === 180)).toBe(true);
    expect(battle.game.planets.filter((planet) => planet.owner === 2).length).toBeGreaterThanOrEqual(3);
    expect(battle.topology?.asteroidBelt).toBeTruthy();
    expect(battle.bountyPlanetIds?.length).toBe(2);
    expect(battle.maxOrdersPerTurn).toBe(4);
    expect(battle.planetShipCap).toBe(180);
    expect(battle.solarFlarePeriod).toBe(12);
    expect(ALL_BOTS.some((bot) => bot.info.id === battle.botId)).toBe(true);
  });

  it('runs all 30 built-in bots crash-free on F35 with space3d and fleetIntercept and logs intercept events', () => {
    const f35 = initStageBattle(35, [], 9900);
    expect(f35.game.space3d).toBe(true);
    expect(f35.game.fleetIntercept).toBe(true);

    const view1 = createSpireBotView(f35, 1);
    expect(view1.rules?.space3d).toBe(true);
    expect(view1.rules?.fleetIntercept).toBe(true);

    for (const bot of ALL_BOTS) {
      const orders = bot.decideOrders(view1);
      expect(Array.isArray(orders)).toBe(true);
    }

    // Verify stepRoguelikeTurn logs intercept events when fleets collide head-on
    const p1 = f35.game.planets.find((p) => p.owner === 1)!;
    const p2 = f35.game.planets.find((p) => p.owner === 2)!;
    p1.ships = 200;
    p2.ships = 200;
    // Remove topology hazards so direct lane 1 <-> 2 is guaranteed unblocked
    let battle = { ...f35, topology: { hyperspaceLanes: [] } } as typeof f35;
    battle = stepRoguelikeTurn(
      battle,
      [{ sourceId: p1.id, destinationId: p2.id, ships: 30 }],
      [{ sourceId: p2.id, destinationId: p1.id, ships: 20 }]
    );
    let sawInterceptLog = false;
    for (let t = 0; t < 40 && !sawInterceptLog; t++) {
      battle = stepRoguelikeTurn(battle, [], []);
      if (battle.events.some((e) => e.includes('💥 空中截击！'))) {
        sawInterceptLog = true;
      }
    }
    expect(sawInterceptLog).toBe(true);
  });
});
