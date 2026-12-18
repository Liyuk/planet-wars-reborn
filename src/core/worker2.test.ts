import { describe, expect, it } from 'vitest';
import {
  exportUserToken,
  importUserToken,
  loadUserProfile,
  loginOrRegister,
  sanitizeText,
  updateUserId,
} from './auth';
import workerHandler from '../../worker/src/index';
import {
  COMMUNITY_DEMO_SCRIPTS,
  STARTER_SCRIPT_TEMPLATES,
  STRATEGY_PRESETS,
  compileCustomBot,
  createStrategyBot,
  rollRandomStrategy,
  validateCustomScript,
} from './customBot';
import {
  createBotView,
  createInitialState,
  createSnapshot,
  simulateMatch,
  stepTurn,
} from './engine';
import { getMapByPreset } from './mapGenerator';
import {
  createCompactReplay,
  deleteLocalReplay,
  estimateReplayBytes,
  exportReplayJson,
  importReplayJson,
  loadLocalReplays,
  reconstructReplaySnapshots,
  saveLocalReplay,
} from './replay';
import {
  ACHIEVEMENTS,
  FLEET_SKINS,
  RANKS,
  THEMES,
  getRankForXp,
  recordArenaRun,
  recordPvEMatch,
  recordScriptUpload,
  recordSpectateMatch,
} from './progression';
import type { Planet } from './types';
import { soundEngine } from '../utils/sound';
import {
  fetchLeaderboard,
  fetchScripts,
  isWorkerConfigured,
  reportScriptMatch,
  rollRandomOpponentScript,
  submitPvEScore,
  uploadScript,
} from '../utils/workerApi';

const SAMPLE_PLANETS: Planet[] = [
  { id: 0, x: 10, y: 10, owner: 1, ships: 50, growthRate: 5 },
  { id: 1, x: 50, y: 50, owner: 2, ships: 50, growthRate: 5 },
  { id: 2, x: 30, y: 20, owner: 0, ships: 15, growthRate: 3 },
  { id: 3, x: 30, y: 40, owner: 0, ships: 15, growthRate: 3 },
  { id: 4, x: 20, y: 30, owner: 0, ships: 20, growthRate: 4 },
  { id: 5, x: 40, y: 30, owner: 0, ships: 20, growthRate: 4 },
];

describe('customBot', () => {
  it('validates and rejects dangerous globals & oversized scripts', () => {
    const blocked = [
      'window',
      'document',
      'globalThis',
      'self',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'localStorage',
      'sessionStorage',
      'indexedDB',
      'cookie',
      'eval',
      'Function',
      'constructor',
      '__proto__',
      'prototype',
      'import',
      'importScripts',
      'require',
      'process',
      'postMessage',
      'Worker',
      'Proxy',
      'Reflect',
    ];
    for (const kw of blocked) {
      const res = validateCustomScript(`function decideOrders(v){ return ${kw}; }`);
      expect(res.ok).toBe(false);
    }

    const tooLong = 'a'.repeat(12001);
    expect(validateCustomScript(tooLong).ok).toBe(false);
  });

  it('compiles starter templates and simulates a full match against strategy bot', () => {
    const { bot: jsBot, error } = compileCustomBot(
      'test-js',
      'Starter',
      STARTER_SCRIPT_TEMPLATES[0].code
    );
    expect(error).toBeNull();
    expect(jsBot).not.toBeNull();

    const strategyBot = createStrategyBot(
      'test-strat',
      STRATEGY_PRESETS[0].name,
      STRATEGY_PRESETS[0].config
    );

    const result = simulateMatch(SAMPLE_PLANETS, jsBot!, strategyBot, {
      maxTurns: 60,
      recordHistory: false,
    });
    expect([1, 2, 'draw']).toContain(result.winner);
    expect(result.turns).toBeGreaterThan(0);
  });

  it('caps orders at 50, filters invalid orders, and catches runtime errors safely', () => {
    const { bot: spamBot } = compileCustomBot(
      'spam',
      'Spam',
      `function decideOrders(view) {
        const out = [];
        for (let i = 0; i < 100; i++) {
          out.push({ sourceId: 0, destinationId: 1, ships: 1 });
        }
        out.push({ sourceId: 0, destinationId: 0, ships: 5 });
        out.push({ sourceId: 0, destinationId: 1, ships: -5 });
        return out;
      }`
    );
    const orders = spamBot!.decideOrders({
      turn: 1,
      maxTurns: 200,
      planets: SAMPLE_PLANETS,
      fleets: [],
      myPlanets: [SAMPLE_PLANETS[0]],
      neutralPlanets: [],
      enemyPlanets: [SAMPLE_PLANETS[1]],
      notMyPlanets: [SAMPLE_PLANETS[1]],
      myFleets: [],
      enemyFleets: [],
      distance: () => 10,
    });
    expect(orders.length).toBe(50);

    const { bot: crashBot } = compileCustomBot(
      'crash',
      'Crash',
      `function decideOrders() { throw new Error("boom"); }`
    );
    expect(
      crashBot!.decideOrders({
        turn: 1,
        maxTurns: 200,
        planets: SAMPLE_PLANETS,
        fleets: [],
        myPlanets: [],
        neutralPlanets: [],
        enemyPlanets: [],
        notMyPlanets: [],
        myFleets: [],
        enemyFleets: [],
        distance: () => 10,
      })
    ).toEqual([]);
  });

  it('rolls random strategies and has 5 presets + 4 community demo scripts', () => {
    expect(STRATEGY_PRESETS).toHaveLength(5);
    expect(COMMUNITY_DEMO_SCRIPTS).toHaveLength(4);
    const rolled = rollRandomStrategy();
    expect(rolled.name.length).toBeGreaterThan(0);
    expect(rolled.config.sendRatio).toBeGreaterThanOrEqual(0.25);
    expect(rolled.config.sendRatio).toBeLessThanOrEqual(0.95);
  });
});

describe('auth', () => {
  it('sanitizes XSS/control chars and exports/imports tokens', () => {
    expect(sanitizeText('<script>alert(1)</script>Neo\x00', 24)).toBe('alert(1)Neo');
    const profile = loginOrRegister('<b>Commander</b>');
    expect(profile.nickname).toBe('Commander');
    const json = exportUserToken(profile);
    const imported = importUserToken(json);
    expect(imported?.userId).toBe(profile.userId);
  });
});

describe('progression', () => {
  it('has 12 achievements, 6 ranks, 4 themes, 3 fleet skins and records events', () => {
    expect(ACHIEVEMENTS).toHaveLength(12);
    expect(RANKS).toHaveLength(6);
    expect(Object.keys(THEMES)).toHaveLength(4);
    expect(Object.keys(FLEET_SKINS)).toHaveLength(3);
    expect(getRankForXp(0).title).toBe('星际见习生');
    expect(getRankForXp(5000).title).toBe('传说执政官');

    const pve = recordPvEMatch({
      won: true,
      turns: 30,
      botId: 'bot-lv6',
      botLevel: 6,
      mapId: 'classic-ring',
      maxSingleFleet: 120,
      finalPlanetShare: 0.9,
      wasBehind: true,
    });
    expect(pve.xpGained).toBeGreaterThan(0);
    expect(pve.state.wins).toBeGreaterThanOrEqual(1);

    recordSpectateMatch();
    recordArenaRun();
    recordScriptUpload();
  });
});

describe('soundEngine & workerApi offline fallback', () => {
  it('runs soundEngine safely in Node without throwing', () => {
    soundEngine.setMuted(false);
    expect(soundEngine.isMuted()).toBe(false);
    soundEngine.playClick();
    soundEngine.playLaunch();
    soundEngine.playImpact();
    soundEngine.playCapture();
    soundEngine.playVictory();
    soundEngine.playDefeat();
    soundEngine.playAchievement();
  });

  it('provides full offline fallback for workerApi', async () => {
    expect(isWorkerConfigured()).toBe(false);
    const scripts = await fetchScripts();
    expect(scripts.length).toBeGreaterThanOrEqual(4);

    const uploaded = await uploadScript({
      userId: 'u_test',
      authorName: 'Tester',
      name: 'Test Config',
      description: 'desc',
      mode: 'config',
      strategyConfig: STRATEGY_PRESETS[0].config,
    });
    expect(uploaded.name).toBe('Test Config');

    const opponent = await rollRandomOpponentScript('u_test');
    expect(opponent).not.toBeNull();

    await reportScriptMatch(COMMUNITY_DEMO_SCRIPTS[0].id, 'win');
    await submitPvEScore({ nickname: 'Tester', botId: 'bot-1', turns: 25, score: 1500 });
    const lb = await fetchLeaderboard();
    expect(Array.isArray(lb)).toBe(true);
  });

  it('deduplicates colliding userId with different tokens in worker and localStorage fallback', async () => {
    // 1. Worker KV deduplication test
    const kvStore = new Map<string, string>();
    const mockKv = {
      async get(key: string, type?: string) {
        const val = kvStore.get(key) ?? null;
        if (val === null) return null;
        return type === 'json' ? JSON.parse(val) : val;
      },
      async put(key: string, value: string) {
        kvStore.set(key, value);
      },
    } as unknown as Parameters<typeof workerHandler.fetch>[1]['PLANET_WARS_KV'];

    const env = { PLANET_WARS_KV: mockKv };

    const req1 = new Request('https://example.com/api/scripts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_alpha_111111',
      },
      body: JSON.stringify({
        userId: 'usr_dup',
        authorName: 'SameNick',
        name: 'Alpha Bot',
        description: 'first',
        mode: 'config',
        strategyConfig: STRATEGY_PRESETS[0].config,
      }),
    });
    const res1 = await workerHandler.fetch(req1, env);
    expect(res1.status).toBe(201);
    const data1 = (await res1.json()) as {
      ok: boolean;
      assignedUserId: string;
      script: { userId: string };
    };
    expect(data1.ok).toBe(true);
    expect(data1.assignedUserId).toBe('usr_dup');
    expect(data1.script.userId).toBe('usr_dup');

    const req2 = new Request('https://example.com/api/scripts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_beta_222222',
      },
      body: JSON.stringify({
        userId: 'usr_dup',
        authorName: 'SameNick',
        name: 'Beta Bot',
        description: 'second',
        mode: 'config',
        strategyConfig: STRATEGY_PRESETS[0].config,
      }),
    });
    const res2 = await workerHandler.fetch(req2, env);
    expect(res2.status).toBe(201);
    const data2 = (await res2.json()) as {
      ok: boolean;
      assignedUserId: string;
      script: { userId: string };
    };
    expect(data2.ok).toBe(true);
    expect(data2.assignedUserId).toBe('usr_dup_2');
    expect(data2.script.userId).toBe('usr_dup_2');

    // Third different token via /api/scores gets _3
    const req3 = new Request('https://example.com/api/scores', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_gamma_333333',
      },
      body: JSON.stringify({
        userId: 'usr_dup',
        nickname: 'SameNick',
        botId: 'bot-1',
        turns: 20,
        score: 2000,
      }),
    });
    const res3 = await workerHandler.fetch(req3, env);
    expect(res3.status).toBe(201);
    const data3 = (await res3.json()) as {
      ok: boolean;
      assignedUserId: string;
      entry: { userId: string };
    };
    expect(data3.ok).toBe(true);
    expect(data3.assignedUserId).toBe('usr_dup_3');
    expect(data3.entry.userId).toBe('usr_dup_3');

    // 2. localStorage fallback & updateUserId test
    const memStorage = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => memStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStorage.set(k, v);
      },
      removeItem: (k: string) => {
        memStorage.delete(k);
      },
      clear: () => memStorage.clear(),
      key: (i: number) => Array.from(memStorage.keys())[i] ?? null,
      get length() {
        return memStorage.size;
      },
    };

    try {
      const firstUpload = await uploadScript({
        userId: 'usr_local_dup',
        token: 'tok_local_111111',
        authorName: 'Twin',
        name: 'Local 1',
        description: 'first',
        mode: 'config',
        strategyConfig: STRATEGY_PRESETS[0].config,
      });
      expect(firstUpload.userId).toBe('usr_local_dup');

      // Simulate second user having the same userId in their local profile but a different token
      importUserToken(
        JSON.stringify({
          userId: 'usr_local_dup',
          nickname: 'Twin',
          token: 'tok_local_222222',
          createdAt: Date.now(),
        })
      );

      const secondUpload = await uploadScript({
        userId: 'usr_local_dup',
        token: 'tok_local_222222',
        authorName: 'Twin',
        name: 'Local 2',
        description: 'second',
        mode: 'config',
        strategyConfig: STRATEGY_PRESETS[0].config,
      });
      expect(secondUpload.userId).toBe('usr_local_dup_2');
      expect(loadUserProfile()?.userId).toBe('usr_local_dup_2');

      const manualUpdated = updateUserId('usr_local_dup_9');
      expect(manualUpdated?.userId).toBe('usr_local_dup_9');
      expect(loadUserProfile()?.userId).toBe('usr_local_dup_9');
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
      }
    }
  });
});

describe('compact replay', () => {
  it('creates compact replay, reconstructs snapshots matching live simulation, stays < 10KB, and validates importReplayJson', () => {
    const preset = 'classic-ring' as const;
    const seed = 424242;
    const maxTurns = 80;
    const initialPlanets = getMapByPreset(preset, seed);

    const bot1 = createStrategyBot('p1-strat', 'Aggressive', STRATEGY_PRESETS[0].config);
    const bot2 = createStrategyBot('p2-strat', 'Defensive', STRATEGY_PRESETS[1].config);

    // Run live simulation while recording compact orders per turn
    let state = createInitialState(initialPlanets, maxTurns);
    const liveHistory = [createSnapshot(state)];
    const recordedOrders: Array<{
      t: number;
      p1: [number, number, number][];
      p2: [number, number, number][];
    }> = [];

    while (state.winner === null) {
      const p1Orders = bot1.decideOrders(createBotView(state, 1));
      const p2Orders = bot2.decideOrders(createBotView(state, 2));
      if (p1Orders.length > 0 || p2Orders.length > 0) {
        recordedOrders.push({
          t: state.turn,
          p1: p1Orders.map((o) => [o.sourceId, o.destinationId, o.ships]),
          p2: p2Orders.map((o) => [o.sourceId, o.destinationId, o.ships]),
        });
      }
      state = stepTurn(state, p1Orders, p2Orders);
      liveHistory.push(createSnapshot(state));
    }

    const replay = createCompactReplay({
      preset,
      seed,
      maxTurns,
      p1Name: bot1.info.name,
      p2Name: bot2.info.name,
      winner: state.winner,
      totalTurns: state.turn,
      orders: recordedOrders,
    });

    expect(replay.version).toBe(1);
    expect(replay.preset).toBe(preset);
    expect(replay.seed).toBe(seed);
    expect(replay.totalTurns).toBe(state.turn);

    // Size check (< 10KB)
    const byteSize = estimateReplayBytes(replay);
    expect(byteSize).toBeGreaterThan(0);
    expect(byteSize).toBeLessThan(10 * 1024);

    // Reconstruction must match live simulation frame-by-frame
    const reconstructed = reconstructReplaySnapshots(replay);
    expect(reconstructed).toHaveLength(liveHistory.length);
    expect(reconstructed).toEqual(liveHistory);

    // Export / Import round-trip
    const json = exportReplayJson(replay);
    const imported = importReplayJson(json);
    expect(imported).toEqual(replay);

    // importReplayJson strict validation checks
    expect(importReplayJson('')).toBeNull();
    expect(importReplayJson('not-json')).toBeNull();
    expect(importReplayJson('[]')).toBeNull();
    expect(importReplayJson(JSON.stringify({ ...replay, version: 2 }))).toBeNull();
    expect(importReplayJson(JSON.stringify({ ...replay, preset: 'unknown-map' }))).toBeNull();
    expect(importReplayJson(JSON.stringify({ ...replay, maxTurns: 0 }))).toBeNull();
    expect(importReplayJson(JSON.stringify({ ...replay, maxTurns: 9999 }))).toBeNull();
    expect(importReplayJson(JSON.stringify({ ...replay, winner: 3 }))).toBeNull();
    expect(importReplayJson(JSON.stringify({ ...replay, totalTurns: maxTurns + 1 }))).toBeNull();
    expect(
      importReplayJson(
        JSON.stringify({
          ...replay,
          orders: [{ t: 0, p1: [[0, 0, 10]], p2: [] }],
        })
      )
    ).toBeNull();
    expect(
      importReplayJson(
        JSON.stringify({
          ...replay,
          orders: [{ t: 0, p1: [[0, 1, -5]], p2: [] }],
        })
      )
    ).toBeNull();
    expect(
      importReplayJson(
        JSON.stringify({
          ...replay,
          orders: [{ t: -1, p1: [], p2: [] }],
        })
      )
    ).toBeNull();

    // localStorage save / load / delete
    const memStorage = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k: string) => memStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStorage.set(k, v);
      },
      removeItem: (k: string) => {
        memStorage.delete(k);
      },
      clear: () => memStorage.clear(),
      key: (i: number) => Array.from(memStorage.keys())[i] ?? null,
      get length() {
        return memStorage.size;
      },
    };
    try {
      saveLocalReplay(replay);
      expect(loadLocalReplays()).toHaveLength(1);
      deleteLocalReplay(replay.id);
      expect(loadLocalReplays()).toHaveLength(0);
    } finally {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
      }
    }
  });
});
