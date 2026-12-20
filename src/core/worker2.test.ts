import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  exportUserToken,
  importUserToken,
  loadUserProfile,
  loginOrRegister,
  sanitizeText,
  updateUserId,
} from './auth';
import workerHandler from '../../worker/src/index';
import { createIsolatedBot } from '../components/isolatedBot';
import {
  COMMUNITY_DEMO_SCRIPTS,
  STARTER_SCRIPT_TEMPLATES,
  STRATEGY_PRESETS,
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
  PLANET_SKINS,
  RANKS,
  THEMES,
  createDefaultProgression,
  getRankForXp,
  mergeProgressionState,
  recordArenaRun,
  recordCoopReinforce,
  recordCoopWin,
  recordPvEMatch,
  recordReplaySaved,
  recordScriptUpload,
  recordSkillUsed,
  recordSpectateMatch,
  recordSpireStageWin,
} from './progression';
import type { Planet } from './types';
import { soundEngine } from '../utils/sound';
import {
  DEFAULT_PVE_LEADERBOARD,
  fetchLeaderboard,
  fetchScripts,
  isWorkerConfigured,
  reportScriptMatch,
  rollRandomOpponentScript,
  submitPvEScore,
  uploadScript,
} from '../utils/workerApi';

vi.mock('../utils/workerApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/workerApi')>();
  return {
    ...actual,
    isWorkerConfigured: () => {
      const envUrl = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITE_WORKER_API_URL;
      return envUrl !== undefined ? envUrl.trim().length > 0 : actual.isWorkerConfigured();
    },
  };
});

const SAMPLE_PLANETS: Planet[] = [
  { id: 0, x: 10, y: 10, owner: 1, ships: 50, growthRate: 5 },
  { id: 1, x: 50, y: 50, owner: 2, ships: 50, growthRate: 5 },
  { id: 2, x: 30, y: 20, owner: 0, ships: 15, growthRate: 3 },
  { id: 3, x: 30, y: 40, owner: 0, ships: 15, growthRate: 3 },
  { id: 4, x: 20, y: 30, owner: 0, ships: 20, growthRate: 4 },
  { id: 5, x: 40, y: 30, owner: 0, ships: 20, growthRate: 4 },
];

describe('customBot', () => {
  it('validates and rejects dangerous globals, control chars, & oversized scripts', () => {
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
      'AsyncFunction',
      'GeneratorFunction',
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
      'WebAssembly',
      'SharedArrayBuffer',
      'Atomics',
      'EventSource',
      'SharedWorker',
      'ServiceWorker',
      'navigator',
      'location',
      'history',
      'caches',
      'crypto',
    ];
    for (const kw of blocked) {
      const res = validateCustomScript(`function decideOrders(v){ return ${kw}; }`);
      expect(res.ok).toBe(false);
    }

    expect(validateCustomScript('function decideOrders(){ return []; }\0').ok).toBe(false);
    expect(validateCustomScript('function decideOrders(){ return []; }\x07').ok).toBe(false);
    expect(validateCustomScript('function decideOrders(){\n\treturn [];\r\n}').ok).toBe(true);

    const tooLong = 'a'.repeat(12001);
    expect(validateCustomScript(tooLong).ok).toBe(false);
  });

  it('compiles starter templates in isolated VM and simulates a full match against strategy bot', async () => {
    const jsBot = await createIsolatedBot(
      'test-js',
      'Starter',
      STARTER_SCRIPT_TEMPLATES[0].code
    );

    const strategyBot = createStrategyBot(
      'test-strat',
      STRATEGY_PRESETS[0].name,
      STRATEGY_PRESETS[0].config
    );
    expect(strategyBot.info.level).toBe(5);
    expect(strategyBot.info.tagline).toBe('可视化策略 AI（上限 T5）');

    const result = simulateMatch(SAMPLE_PLANETS, jsBot, strategyBot, {
      maxTurns: 60,
      recordHistory: false,
    });
    expect([1, 2, 'draw']).toContain(result.winner);
    expect(result.turns).toBeGreaterThan(0);
  });

  it('caps orders at 50, filters invalid orders, and rejects runtime/breakout errors safely', async () => {
    const spamBot = await createIsolatedBot(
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
    const orders = spamBot.decideOrders({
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

    const crashBot = await createIsolatedBot(
      'crash',
      'Crash',
      `function decideOrders() { throw new Error("boom"); }`
    );
    expect(() =>
      crashBot.decideOrders({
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
    ).toThrow('脚本语法');

    // Wrapper-breakout payload fails syntax validation safely
    await expect(
      createIsolatedBot(
        'breakout',
        'Breakout',
        `function decideOrders(){ return []; } }; return 'pwned'; //`
      )
    ).rejects.toThrow('脚本语法');

    // Host-escape attempts are blocked
    for (const payload of [
      `function decideOrders(){ return globalThis; }`,
      `function decideOrders(){ return ({}).constructor; }`,
      `function decideOrders(){ return fetch('https://evil.example'); }`,
      `function decideOrders(){ return WebAssembly; }`,
      `function decideOrders(){ return []; }\0`,
    ]) {
      expect(validateCustomScript(payload).ok).toBe(false);
    }
  });

  it('rolls random strategies and has 5 presets + 10 diverse community demo scripts', async () => {
    expect(STRATEGY_PRESETS).toHaveLength(5);
    expect(COMMUNITY_DEMO_SCRIPTS).toHaveLength(10);

    const modes = new Set(COMMUNITY_DEMO_SCRIPTS.map((s) => s.mode));
    expect(modes.has('config')).toBe(true);
    expect(modes.has('js')).toBe(true);

    for (const script of COMMUNITY_DEMO_SCRIPTS) {
      expect(script.elo).toBeGreaterThanOrEqual(1080);
      expect(script.elo).toBeLessThanOrEqual(1440);
      if (script.mode === 'js') {
        expect(validateCustomScript(script.code ?? '').ok).toBe(true);
        const compiled = await createIsolatedBot(script.id, script.name, script.code ?? '');
        expect(compiled.info.id).toBe(script.id);
      }
    }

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
  it('has 30 achievements, 6 ranks, 4 themes, 7 fleet skins, 8 planet skins and records events', () => {
    expect(ACHIEVEMENTS).toHaveLength(30);
    expect(RANKS).toHaveLength(6);
    expect(Object.keys(THEMES)).toHaveLength(4);
    expect(Object.keys(FLEET_SKINS)).toHaveLength(7);
    expect(Object.keys(PLANET_SKINS)).toHaveLength(8);
    expect(getRankForXp(0).title).toBe('星际见习生');
    expect(getRankForXp(5000).title).toBe('传说执政官');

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

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline in test');
    }) as typeof fetch;

    try {
      const pve = recordPvEMatch({
        won: true,
        turns: 24,
        botId: 'bot-lv9',
        botLevel: 9,
        mapId: 'classic-ring',
        maxSingleFleet: 120,
        finalPlanetShare: 0.9,
        wasBehind: true,
      });
      expect(pve.xpGained).toBeGreaterThan(0);
      expect(pve.state.wins).toBeGreaterThanOrEqual(1);
      expect(pve.state.unlockedAchievements).toContain('blitz-25');
      expect(pve.state.unlockedAchievements).toContain('beat-lv9');
      expect(pve.state.unlockedAchievements).toContain('power-2000');

      const spire5 = recordSpireStageWin(5, false);
      expect(spire5.state.highestSpireFloor).toBeGreaterThanOrEqual(5);
      expect(spire5.state.unlockedAchievements).toContain('spire-act1');

      const spire20 = recordSpireStageWin(20, false);
      expect(spire20.state.highestSpireFloor).toBe(20);
      expect(spire20.state.unlockedAchievements).toContain('spire-clear');

      const dailyWin = recordSpireStageWin(6, true);
      expect(dailyWin.state.dailyClears).toBeGreaterThanOrEqual(1);
      expect(dailyWin.state.unlockedAchievements).toContain('daily-clear');

      for (let i = 0; i < 4; i++) {
        recordSkillUsed();
      }
      const skillRes = recordSkillUsed();
      expect(skillRes.state.skillsUsed).toBeGreaterThanOrEqual(5);
      expect(skillRes.state.unlockedAchievements).toContain('skill-master');

      const coopReinforce = recordCoopReinforce();
      expect(coopReinforce.state.coopReinforcements).toBeGreaterThanOrEqual(1);
      expect(coopReinforce.state.unlockedAchievements).toContain('coop-ally-reinforce');

      const coop1 = recordCoopWin();
      expect(coop1.state.coopWins).toBeGreaterThanOrEqual(1);
      expect(coop1.state.unlockedAchievements).toContain('coop-first-win');
      recordCoopWin();
      const coop3 = recordCoopWin();
      expect(coop3.state.coopWins).toBeGreaterThanOrEqual(3);
      expect(coop3.state.unlockedAchievements).toContain('coop-veteran');

      const replayRes = recordReplaySaved();
      expect(replayRes.state.replaysSaved).toBeGreaterThanOrEqual(1);
      expect(replayRes.state.unlockedAchievements).toContain('replay-collector');

      recordSpectateMatch();
      recordArenaRun();
      recordScriptUpload();
    } finally {
      globalThis.fetch = prevFetch;
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
      }
    }
  });
});

describe('soundEngine & workerApi offline fallback', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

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
    vi.stubEnv('VITE_WORKER_API_URL', '');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('offline'));

    try {
      expect(isWorkerConfigured()).toBe(false);
      const scripts = await fetchScripts();
      expect(scripts.length).toBeGreaterThanOrEqual(10);

      expect(DEFAULT_PVE_LEADERBOARD).toHaveLength(8);
      for (const entry of DEFAULT_PVE_LEADERBOARD) {
        expect(entry.score).toBeGreaterThanOrEqual(880);
        expect(entry.score).toBeLessThanOrEqual(2480);
        expect(entry.turns).toBeGreaterThanOrEqual(34);
        expect(entry.turns).toBeLessThanOrEqual(140);
      }

      const initialLb = await fetchLeaderboard();
      expect(initialLb).toHaveLength(8);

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
      expect(lb.length).toBeGreaterThanOrEqual(8);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('falls back to DEFAULT_PVE_LEADERBOARD and COMMUNITY_DEMO_SCRIPTS when cloud returns empty', async () => {
    vi.stubEnv('VITE_WORKER_API_URL', 'https://mock-worker.example.com');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/leaderboard')) {
        return new Response(JSON.stringify({ entries: [] }), { status: 200 });
      }
      if (url.endsWith('/api/scripts')) {
        return new Response(JSON.stringify({ scripts: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const lb = await fetchLeaderboard();
      expect(lb).toHaveLength(8);
      expect(lb[0].score).toBe(2480);

      const scripts = await fetchScripts();
      expect(scripts).toHaveLength(10);
      expect(scripts[0].elo).toBe(1440);
    } finally {
      fetchSpy.mockRestore();
    }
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

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline in test');
    }) as typeof fetch;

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
      globalThis.fetch = prevFetch;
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
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline in test');
    }) as typeof fetch;

    try {
      saveLocalReplay(replay);
      expect(loadLocalReplays()).toHaveLength(1);
      deleteLocalReplay(replay.id);
      expect(loadLocalReplays()).toHaveLength(0);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
      }
    }
  });
});

describe('worker hardening', () => {
  const createMockEnv = () => {
    const kvStore = new Map<string, string>();
    return {
      PLANET_WARS_KV: {
        async get(key: string, type?: string) {
          const val = kvStore.get(key) ?? null;
          if (val === null) return null;
          return type === 'json' ? JSON.parse(val) : val;
        },
        async put(key: string, value: string) {
          kvStore.set(key, value);
        },
      },
    } as unknown as Parameters<typeof workerHandler.fetch>[1];
  };

  it('enforces Origin allowlist on POST while keeping GET readable', async () => {
    const env = createMockEnv();

    const blockedPost = await workerHandler.fetch(
      new Request('https://example.com/api/scores', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example.com',
          'CF-Connecting-IP': '198.51.100.1',
        },
        body: JSON.stringify({ nickname: 'Test', score: 100 }),
      }),
      env
    );
    expect(blockedPost.status).toBe(403);

    const allowedOrigins = [
      'https://liyuk.github.io',
      'http://localhost:5173',
      'http://127.0.0.1:8787',
      'https://preview-123.planet-wars.pages.dev',
    ];
    for (const origin of allowedOrigins) {
      const res = await workerHandler.fetch(
        new Request('https://example.com/api/scores', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: origin,
            'CF-Connecting-IP': '198.51.100.2',
          },
          body: JSON.stringify({ nickname: 'Test', score: 100 }),
        }),
        env
      );
      expect(res.status).toBe(201);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    }

    const getFromThirdParty = await workerHandler.fetch(
      new Request('https://example.com/api/health', {
        method: 'GET',
        headers: { Origin: 'https://evil.example.com' },
      }),
      env
    );
    expect(getFromThirdParty.status).toBe(200);
  });

  it('returns 413 when Content-Length or raw body exceeds 32768 bytes', async () => {
    const env = createMockEnv();

    const headerOversized = await workerHandler.fetch(
      new Request('https://example.com/api/scores', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': '32769',
          'CF-Connecting-IP': '198.51.100.3',
        },
        body: JSON.stringify({ nickname: 'Small' }),
      }),
      env
    );
    expect(headerOversized.status).toBe(413);

    const bodyOversized = await workerHandler.fetch(
      new Request('https://example.com/api/scores', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.3',
        },
        body: 'x'.repeat(32769),
      }),
      env
    );
    expect(bodyOversized.status).toBe(413);
  });

  it('rate limits POST requests to 25 per minute per CF-Connecting-IP', async () => {
    const env = createMockEnv();
    const ip = '203.0.113.42';

    for (let i = 0; i < 25; i++) {
      const res = await workerHandler.fetch(
        new Request('https://example.com/api/scores', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': ip,
          },
          body: JSON.stringify({ nickname: 'Burst', score: i }),
        }),
        env
      );
      expect(res.status).toBe(201);
    }

    const limited = await workerHandler.fetch(
      new Request('https://example.com/api/scores', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': ip,
        },
        body: JSON.stringify({ nickname: 'Burst', score: 26 }),
      }),
      env
    );
    expect(limited.status).toBe(429);
    const body = (await limited.json()) as { error: string };
    expect(body.error).toBe('Too many requests, please slow down.');
  });

  it('deduplicates leaderboard_v1 by userId keeping highest score and caps at Top 100', async () => {
    const env = createMockEnv();

    // Same userId submits 1200, then 1800, then 1500 -> only 1800 should remain
    for (const score of [1200, 1800, 1500]) {
      const res = await workerHandler.fetch(
        new Request('https://example.com/api/scores', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': '198.51.100.80',
          },
          body: JSON.stringify({
            userId: 'usr_dedup_lb',
            token: 'tok_dedup_lb_123456',
            nickname: 'DedupPlayer',
            botId: 'overlord',
            turns: 45,
            score,
          }),
        }),
        env
      );
      expect(res.status).toBe(201);
    }

    const lbRes1 = await workerHandler.fetch(
      new Request('https://example.com/api/leaderboard', { method: 'GET' }),
      env
    );
    expect(lbRes1.status).toBe(200);
    const lbData1 = (await lbRes1.json()) as {
      entries: Array<{ userId?: string; score: number }>;
    };
    const matching = lbData1.entries.filter((e) => e.userId === 'usr_dedup_lb');
    expect(matching).toHaveLength(1);
    expect(matching[0].score).toBe(1800);

    // Submit 105 distinct userIds (rotating IP every 20 requests to stay under rate limit)
    for (let i = 1; i <= 105; i++) {
      const res = await workerHandler.fetch(
        new Request('https://example.com/api/scores', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': `198.51.101.${Math.floor(i / 20)}`,
          },
          body: JSON.stringify({
            userId: `usr_cap_${i}`,
            nickname: `CapPlayer_${i}`,
            botId: 'random',
            turns: 30,
            score: 100 + i * 10,
          }),
        }),
        env
      );
      expect(res.status).toBe(201);
    }

    const lbRes2 = await workerHandler.fetch(
      new Request('https://example.com/api/leaderboard', { method: 'GET' }),
      env
    );
    expect(lbRes2.status).toBe(200);
    const lbData2 = (await lbRes2.json()) as {
      entries: Array<{ userId?: string; score: number }>;
    };
    expect(lbData2.entries).toHaveLength(100);
    expect(lbData2.entries[0].score).toBe(1800);
    expect(lbData2.entries[1].score).toBe(1150);
  });

  it('preserves isAgent and sanitized agentModel on POST /api/scripts', async () => {
    const env = createMockEnv();
    const longModel = '<b>gemini-2.5-pro-experimental-extra-long-model-name</b>';

    const res = await workerHandler.fetch(
      new Request('https://example.com/api/scripts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_agent_999999',
          'CF-Connecting-IP': '198.51.100.90',
        },
        body: JSON.stringify({
          userId: 'agent_gemini_01',
          nickname: 'GeminiAgent',
          name: 'Agent Bot',
          description: 'Autonomous agent script',
          mode: 'js',
          code: STARTER_SCRIPT_TEMPLATES[0].code,
          isAgent: true,
          agentModel: longModel,
        }),
      }),
      env
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as {
      ok: boolean;
      script: { userId: string; isAgent?: boolean; agentModel?: string };
    };
    expect(data.ok).toBe(true);
    expect(data.script.userId).toBe('agent_gemini_01');
    expect(data.script.isAgent).toBe(true);
    expect(data.script.agentModel).toBe('gemini-2.5-pro-experimental-extr');
    expect(data.script.agentModel!.length).toBeLessThanOrEqual(32);

    const listRes = await workerHandler.fetch(
      new Request('https://example.com/api/scripts', { method: 'GET' }),
      env
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      scripts: Array<{ userId: string; isAgent?: boolean; agentModel?: string }>;
    };
    expect(listData.scripts).toHaveLength(1);
    expect(listData.scripts[0].isAgent).toBe(true);
    expect(listData.scripts[0].agentModel).toBe('gemini-2.5-pro-experimental-extr');
  });

  it('tags DEFAULT_PVE_LEADERBOARD and COMMUNITY_DEMO_SCRIPTS with bot_ userId and isBot', () => {
    const pveIds = new Set(DEFAULT_PVE_LEADERBOARD.map((e) => e.userId));
    expect(pveIds.size).toBe(DEFAULT_PVE_LEADERBOARD.length);
    for (const entry of DEFAULT_PVE_LEADERBOARD) {
      expect(entry.userId?.startsWith('bot_')).toBe(true);
      expect(entry.isBot).toBe(true);
    }

    const demoIds = new Set(COMMUNITY_DEMO_SCRIPTS.map((s) => s.userId));
    expect(demoIds.size).toBe(COMMUNITY_DEMO_SCRIPTS.length);
    for (const script of COMMUNITY_DEMO_SCRIPTS) {
      expect(script.userId.startsWith('bot_')).toBe(true);
      expect(script.isBot).toBe(true);
    }
  });

  it('supports authenticated POST /api/profile and POST /api/profile/restore with 403/404 handling', async () => {
    const env = createMockEnv();

    // 404 when profile does not exist
    const missingRes = await workerHandler.fetch(
      new Request('https://example.com/api/profile/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.200',
        },
        body: JSON.stringify({
          userId: 'usr_cloud_missing',
          token: 'tok_cloud_123456',
        }),
      }),
      env
    );
    expect(missingRes.status).toBe(404);
    const missingData = (await missingRes.json()) as { ok: boolean; notFound?: boolean };
    expect(missingData.ok).toBe(false);
    expect(missingData.notFound).toBe(true);

    // Save profile
    const progression = {
      ...createDefaultProgression(),
      xp: 950,
      wins: 12,
      highestSpireFloor: 14,
      unlockedAchievements: ['first-win', 'beat-lv4'],
      equippedTheme: 'cyber-neon',
    };
    const saveRes = await workerHandler.fetch(
      new Request('https://example.com/api/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.200',
        },
        body: JSON.stringify({
          userId: 'usr_cloud_1',
          token: 'tok_cloud_secret_1',
          nickname: 'CloudCmdr',
          progression,
        }),
      }),
      env
    );
    expect(saveRes.status).toBe(200);
    const saveData = (await saveRes.json()) as { ok: boolean; updatedAt?: number };
    expect(saveData.ok).toBe(true);
    expect(typeof saveData.updatedAt).toBe('number');

    // Overwrite with wrong token -> 403
    const mismatchSave = await workerHandler.fetch(
      new Request('https://example.com/api/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.200',
        },
        body: JSON.stringify({
          userId: 'usr_cloud_1',
          token: 'tok_wrong',
          nickname: 'Hacker',
          progression,
        }),
      }),
      env
    );
    expect(mismatchSave.status).toBe(403);

    // Restore with wrong token -> 403
    const mismatchRestore = await workerHandler.fetch(
      new Request('https://example.com/api/profile/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.200',
        },
        body: JSON.stringify({
          userId: 'usr_cloud_1',
          token: 'tok_wrong',
        }),
      }),
      env
    );
    expect(mismatchRestore.status).toBe(403);

    // Restore with valid token -> 200
    const restoreRes = await workerHandler.fetch(
      new Request('https://example.com/api/profile/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.200',
        },
        body: JSON.stringify({
          userId: 'usr_cloud_1',
          token: 'tok_cloud_secret_1',
        }),
      }),
      env
    );
    expect(restoreRes.status).toBe(200);
    const restoreData = (await restoreRes.json()) as {
      ok: boolean;
      nickname?: string;
      progression?: { xp?: number; highestSpireFloor?: number };
      updatedAt?: number;
    };
    expect(restoreData.ok).toBe(true);
    expect(restoreData.nickname).toBe('CloudCmdr');
    expect(restoreData.progression?.xp).toBe(950);
    expect(restoreData.progression?.highestSpireFloor).toBe(14);
    expect(restoreData.updatedAt).toBe(saveData.updatedAt);
  });

  it('merges local and remote progression via mergeProgressionState', () => {
    const local = {
      ...createDefaultProgression(),
      xp: 300,
      wins: 5,
      losses: 2,
      highestSpireFloor: 4,
      unlockedAchievements: ['first-win'],
      unlockedThemes: ['deep-space', 'cyber-neon'] as Array<'deep-space' | 'cyber-neon'>,
      beatenBots: ['random'],
      mapsPlayed: ['classic-ring'],
      equippedTheme: 'deep-space' as const,
      playerColorId: 'cyan' as const,
    };
    const remote = {
      xp: 900,
      wins: 3,
      losses: 7,
      highestSpireFloor: 12,
      coopWins: 2,
      unlockedAchievements: ['beat-lv4', 'first-win'],
      unlockedThemes: ['solar-gold'] as Array<'solar-gold'>,
      unlockedPlanetSkins: ['crystal-core'] as Array<'crystal-core'>,
      beatenBots: ['overlord'],
      mapsPlayed: ['twin-bridges'],
      equippedTheme: 'solar-gold' as const,
      equippedPlanetSkin: 'crystal-core' as const,
      playerColorId: 'gold' as const,
      backdropId: 'event-horizon' as const,
    };

    const merged = mergeProgressionState(local, remote);
    expect(merged.xp).toBe(900);
    expect(merged.wins).toBe(5);
    expect(merged.losses).toBe(7);
    expect(merged.highestSpireFloor).toBe(12);
    expect(merged.coopWins).toBe(2);
    expect(merged.unlockedAchievements).toEqual(expect.arrayContaining(['first-win', 'beat-lv4']));
    expect(merged.unlockedThemes).toEqual(
      expect.arrayContaining(['deep-space', 'cyber-neon', 'solar-gold'])
    );
    expect(merged.unlockedPlanetSkins).toEqual(
      expect.arrayContaining(['terrestrial', 'crystal-core'])
    );
    expect(merged.beatenBots).toEqual(expect.arrayContaining(['random', 'overlord']));
    expect(merged.mapsPlayed).toEqual(expect.arrayContaining(['classic-ring', 'twin-bridges']));
    expect(merged.equippedTheme).toBe('solar-gold');
    expect(merged.equippedPlanetSkin).toBe('crystal-core');
    expect(merged.playerColorId).toBe('gold');
    expect(merged.backdropId).toBe('event-horizon');
  });

  it('supports POST /api/auth/register and POST /api/auth/login with PBKDF2-SHA256 hashing and guest upgrade', async () => {
    const kvStore = new Map<string, string>();
    const env = {
      PLANET_WARS_KV: {
        async get(key: string, type?: string) {
          const val = kvStore.get(key) ?? null;
          if (val === null) return null;
          return type === 'json' ? JSON.parse(val) : val;
        },
        async put(key: string, value: string) {
          kvStore.set(key, value);
        },
      },
    } as unknown as Parameters<typeof workerHandler.fetch>[1];

    // 1. Register new account with progression (guest upgrade)
    const guestProgression = {
      ...createDefaultProgression(),
      xp: 1200,
      wins: 9,
      highestSpireFloor: 11,
    };

    const regRes = await workerHandler.fetch(
      new Request('https://example.com/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.210',
        },
        body: JSON.stringify({
          username: '  Star_Cmdr_01 ',
          password: 'super-secret-password',
          nickname: 'StarCmdr',
          userId: 'usr_guest_upgrade_1',
          token: 'tok_guest_upgrade_1',
          progression: guestProgression,
        }),
      }),
      env
    );
    expect(regRes.status).toBe(201);
    const regData = (await regRes.json()) as {
      ok: boolean;
      userId: string;
      token: string;
      username: string;
      nickname: string;
    };
    expect(regData.ok).toBe(true);
    expect(regData.username).toBe('star_cmdr_01');
    expect(regData.userId).toBe('usr_guest_upgrade_1');
    expect(regData.token).toBe('tok_guest_upgrade_1');
    expect(regData.nickname).toBe('StarCmdr');

    // Verify KV stored PBKDF2 hash & salt, and NO plaintext password
    const rawAuth = kvStore.get('auth_user_v1:star_cmdr_01');
    expect(rawAuth).toBeDefined();
    expect(rawAuth).not.toContain('super-secret-password');
    const storedAuth = JSON.parse(rawAuth!) as {
      salt: string;
      passwordHash: string;
      userId: string;
    };
    expect(storedAuth.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(storedAuth.passwordHash).toMatch(/^[0-9a-f]{64}$/);

    // 2. Duplicate username -> 409
    const dupRes = await workerHandler.fetch(
      new Request('https://example.com/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.210',
        },
        body: JSON.stringify({
          username: 'STAR_CMDR_01',
          password: 'another-password',
        }),
      }),
      env
    );
    expect(dupRes.status).toBe(409);

    // 3. Login with correct password -> 200 + restored progression
    const loginRes = await workerHandler.fetch(
      new Request('https://example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.210',
        },
        body: JSON.stringify({
          username: 'Star_Cmdr_01',
          password: 'super-secret-password',
        }),
      }),
      env
    );
    expect(loginRes.status).toBe(200);
    const loginData = (await loginRes.json()) as {
      ok: boolean;
      userId: string;
      token: string;
      username: string;
      nickname: string;
      progression?: { xp?: number; highestSpireFloor?: number } | null;
      updatedAt?: number | null;
    };
    expect(loginData.ok).toBe(true);
    expect(loginData.userId).toBe('usr_guest_upgrade_1');
    expect(loginData.token).toBe('tok_guest_upgrade_1');
    expect(loginData.username).toBe('star_cmdr_01');
    expect(loginData.nickname).toBe('StarCmdr');
    expect(loginData.progression?.xp).toBe(1200);
    expect(loginData.progression?.highestSpireFloor).toBe(11);
    expect(typeof loginData.updatedAt).toBe('number');

    // 4. Wrong password -> 401
    const wrongPwRes = await workerHandler.fetch(
      new Request('https://example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.210',
        },
        body: JSON.stringify({
          username: 'star_cmdr_01',
          password: 'wrong-password',
        }),
      }),
      env
    );
    expect(wrongPwRes.status).toBe(401);

    // 5. Unknown user -> 401
    const unknownRes = await workerHandler.fetch(
      new Request('https://example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.210',
        },
        body: JSON.stringify({
          username: 'nonexistent_user',
          password: 'super-secret-password',
        }),
      }),
      env
    );
    expect(unknownRes.status).toBe(401);
  });

  it('stores WebRTC room offers in KV and accepts a single answer', async () => {
    const kvStore = new Map<string, string>();
    const env = {
      PLANET_WARS_KV: {
        async get(key: string, type?: string) {
          const val = kvStore.get(key) ?? null;
          if (val === null) return null;
          return type === 'json' ? JSON.parse(val) : val;
        },
        async put(key: string, value: string) {
          kvStore.set(key, value);
        },
      },
    } as unknown as Parameters<typeof workerHandler.fetch>[1];
    const offer = { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' };
    const created = await workerHandler.fetch(
      new Request('https://example.com/api/room', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          'CF-Connecting-IP': '203.0.113.40',
        },
        body: JSON.stringify({
          offer,
          mapConfig: { preset: 'random', seed: 2010, hazardMode: 'fog' },
          hostName: 'Host',
        }),
      }),
      env
    );
    expect(created.status).toBe(201);
    const { code } = await created.json() as { code: string };
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    const lookup = await workerHandler.fetch(new Request(`https://example.com/api/room/${code}`), env);
    expect(lookup.status).toBe(200);
    expect(lookup.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const room = await lookup.json() as { offer: { sdp: string }; mapConfig: { seed: number }; hostName: string };
    expect(room.offer.sdp).toContain('v=0');
    expect(room.mapConfig.seed).toBe(2010);
    expect(room.hostName).toBe('Host');

    const answered = await workerHandler.fetch(
      new Request(`https://example.com/api/room/${code}/answer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          'CF-Connecting-IP': '203.0.113.41',
        },
        body: JSON.stringify({
          answer: { type: 'answer', sdp: 'v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\n' },
          guestName: 'Guest',
        }),
      }),
      env
    );
    expect(answered.status).toBe(200);
    const again = await workerHandler.fetch(
      new Request(`https://example.com/api/room/${code}/answer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
          'CF-Connecting-IP': '203.0.113.77',
        },
        body: JSON.stringify({
          answer: { type: 'answer', sdp: 'v=0\r\no=- 3 1 IN IP4 127.0.0.1\r\n' },
          guestName: 'Other',
        }),
      }),
      env
    );
    expect(again.status).toBe(409);
    const missing = await workerHandler.fetch(new Request('https://example.com/api/room/ZZZZZZ'), env);
    expect(missing.status).toBe(404);
  });
});
