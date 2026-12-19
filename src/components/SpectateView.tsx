import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  DEFAULT_MAX_TURNS,
  createInitialState,
  createSnapshot,
  type MatchResult,
} from '../core/engine';
import {
  createTopologyBotView,
  createTopologyForMode,
  stepTurnWithTopology,
  type HazardMode,
  type SpireTopology,
} from '../core/roguelike';
import { recordReplaySaved, recordSpectateMatch, type ProgressionUpdateResult } from '../core/progression';
import {
  createCompactReplay,
  deleteLocalReplay,
  estimateReplayBytes,
  exportReplayJson,
  importReplayJson,
  loadLocalReplays,
  reconstructReplaySnapshots,
  saveLocalReplay,
  type CompactReplay,
} from '../core/replay';
import type { Bot, GameState, Order, TurnSnapshot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { ALL_BOTS, getBotById, makeMap, newSeed, type Preset, type SpectateConfig } from './gameSetup';
import { BotSelect, MapFields } from './Controls';
import { loadCustomScriptOptions, resolveBotOrScript, type CustomScriptOption } from './customScripts';
import { Modal } from './Modal';
import { PlayView } from './PlayView';
import { Replay, type Cosmetics, type ReplayTelemetry } from './Replay';

interface LiveEngine {
  config: SpectateConfig;
  blueBot: Bot;
  redBot: Bot;
  state: GameState;
  topology?: SpireTopology;
  orders: CompactReplay['orders'];
  blueTotalMs: number;
  redTotalMs: number;
  turnsComputed: number;
  logId: number;
}

interface SpectateSession {
  id: number;
  mode: 'live' | 'replay';
  blueName: string;
  redName: string;
  preset: Preset;
  maxTurns: number;
  snapshots: TurnSnapshot[];
  topology?: SpireTopology;
  isComplete: boolean;
  replay: CompactReplay | null;
  matchResult?: MatchResult;
  telemetry?: ReplayTelemetry;
}

const defaults: SpectateConfig = {
  blueId: ALL_BOTS[0].info.id,
  redId: (ALL_BOTS[1] ?? ALL_BOTS[0]).info.id,
  preset: 'random',
  seed: 2010,
};

const toTuples = (list: readonly Order[]): [number, number, number][] =>
  list
    .map((o) => [o.sourceId, o.destinationId, Math.floor(o.ships)] as [number, number, number])
    .filter(([src, dst, ships]) => src !== dst && Number.isFinite(ships) && ships > 0);

function createLiveSetup(
  config: SpectateConfig,
  sessionId: number,
  blueBot: Bot = getBotById(config.blueId),
  redBot: Bot = getBotById(config.redId),
  hazardMode: HazardMode = 'none'
): { engine: LiveEngine; session: SpectateSession } {
  const planets = makeMap(config.preset, config.seed);
  const topology = createTopologyForMode(planets, hazardMode, config.seed);
  const state = createInitialState(planets, DEFAULT_MAX_TURNS);
  const initialSnapshot = createSnapshot(state);

  const engine: LiveEngine = {
    config,
    blueBot,
    redBot,
    state,
    topology,
    orders: [],
    blueTotalMs: 0,
    redTotalMs: 0,
    turnsComputed: 0,
    logId: 1,
  };

  const session: SpectateSession = {
    id: sessionId,
    mode: 'live',
    blueName: blueBot.info.name,
    redName: redBot.info.name,
    preset: config.preset,
    maxTurns: state.maxTurns,
    snapshots: [initialSnapshot],
    topology,
    isComplete: false,
    replay: null,
    telemetry: {
      blueMs: 0,
      redMs: 0,
      blueAvgMs: 0,
      redAvgMs: 0,
      blueOrders: 0,
      redOrders: 0,
      ticker: [{ id: 1, text: `T0 · 实时演算启动（#${config.seed}）` }],
    },
  };

  return { engine, session };
}

function advanceOneTurn(engine: LiveEngine): {
  snapshot: TurnSnapshot;
  blueMs: number;
  redMs: number;
  blueOrdersCount: number;
  redOrdersCount: number;
  events: string[];
} | null {
  const prev = engine.state;
  if (prev.winner !== null) return null;

  const p1View = createTopologyBotView(prev, 1, engine.topology);
  const t1Start = performance.now();
  const p1Orders = engine.blueBot.decideOrders(p1View);
  const blueMs = performance.now() - t1Start;

  const p2View = createTopologyBotView(prev, 2, engine.topology);
  const t2Start = performance.now();
  const p2Orders = engine.redBot.decideOrders(p2View);
  const redMs = performance.now() - t2Start;

  const p1Tuples = toTuples(p1Orders);
  const p2Tuples = toTuples(p2Orders);
  if (p1Tuples.length || p2Tuples.length) {
    engine.orders.push({ t: prev.turn, p1: p1Tuples, p2: p2Tuples });
  }

  const next = stepTurnWithTopology(prev, p1Orders, p2Orders, engine.topology);
  engine.state = next;
  engine.blueTotalMs += blueMs;
  engine.redTotalMs += redMs;
  engine.turnsComputed += 1;

  const events: string[] = [];
  for (const p of next.planets) {
    if (p.owner !== prev.planets[p.id].owner) {
      events.push(`T${next.turn} · ${p.owner === 1 ? '蓝方' : '红方'}占领星球 #${p.id}`);
    }
  }
  if (events.length === 0 && (p1Tuples.length || p2Tuples.length) && next.turn % 5 === 0) {
    events.push(`T${next.turn} · 蓝方 ${p1Tuples.length} 指令 / 红方 ${p2Tuples.length} 指令`);
  }
  if (next.winner !== null) {
    const winText =
      next.winner === 1
        ? `${engine.blueBot.info.name} 获胜`
        : next.winner === 2
          ? `${engine.redBot.info.name} 获胜`
          : '双方平局';
    events.unshift(`T${next.turn} · 终局：${winText}`);
  }

  return {
    snapshot: createSnapshot(next),
    blueMs,
    redMs,
    blueOrdersCount: p1Tuples.length,
    redOrdersCount: p2Tuples.length,
    events,
  };
}

function replayToSession(replay: CompactReplay, sessionId: number): SpectateSession {
  const history = reconstructReplaySnapshots(replay);
  const last = history[history.length - 1];
  return {
    id: sessionId,
    mode: 'replay',
    blueName: replay.p1Name,
    redName: replay.p2Name,
    preset: replay.preset,
    maxTurns: replay.maxTurns,
    snapshots: history,
    isComplete: true,
    replay,
    matchResult: {
      winner: replay.winner,
      turns: replay.totalTurns,
      history,
      finalStats: last.stats,
    },
  };
}

function downloadJson(replay: CompactReplay) {
  const blob = new Blob([exportReplayJson(replay)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pw-replay-${replay.preset}-${replay.seed}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function SpectateView({
  initialConfig,
  cosmetics,
  onProgress,
}: {
  initialConfig?: SpectateConfig;
  cosmetics: Cosmetics;
  onProgress: (r: ProgressionUpdateResult) => void;
}) {
  const { t } = useI18n();
  const [config, setConfig] = useState(initialConfig ?? defaults);
  const [hazardMode, setHazardMode] = useState<HazardMode>('none');
  const [customScripts, setCustomScripts] = useState<CustomScriptOption[]>([]);
  const [scriptError, setScriptError] = useState<string | null>(null);
  const sessionCounterRef = useRef(1);
  const engineRef = useRef<LiveEngine | null>(null);
  const [session, setSession] = useState<SpectateSession | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [replays, setReplays] = useState<CompactReplay[]>(loadLocalReplays);
  const [pasteJson, setPasteJson] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [interactiveLive, setInteractiveLive] = useState(true);
  const [liveInteractive, setLiveInteractive] = useState<{
    id: number;
    blueBot: Bot;
    redBot: Bot;
    preset: Preset;
    seed: number;
    hazardMode: HazardMode;
  } | null>(() => {
    const initCfg = initialConfig ?? defaults;
    return {
      id: sessionCounterRef.current++,
      blueBot: getBotById(initCfg.blueId),
      redBot: getBotById(initCfg.redId),
      preset: initCfg.preset,
      seed: initCfg.seed,
      hazardMode: 'none',
    };
  });

  useEffect(() => {
    let ignore = false;
    void loadCustomScriptOptions().then((opts) => {
      if (!ignore) setCustomScripts(opts);
    });
    return () => {
      ignore = true;
    };
  }, []);

  const startLive = useCallback(
    async (settings: SpectateConfig, mode: HazardMode = hazardMode) => {
      try {
        setScriptError(null);
        const [blueBot, redBot] = await Promise.all([
          resolveBotOrScript(settings.blueId, customScripts),
          resolveBotOrScript(settings.redId, customScripts),
        ]);
        const sid = sessionCounterRef.current++;
        if (interactiveLive) {
          engineRef.current = null;
          setSession(null);
          setLiveInteractive({
            id: sid,
            blueBot,
            redBot,
            preset: settings.preset,
            seed: settings.seed,
            hazardMode: mode,
          });
          setSavedMsg(false);
          return;
        }
        setLiveInteractive(null);
        const setup = createLiveSetup(settings, sid, blueBot, redBot, mode);
        engineRef.current = setup.engine;
        setSession(setup.session);
        setSavedMsg(false);
      } catch (err) {
        setScriptError(err instanceof Error ? err.message : t('脚本编译失败。', 'Script compilation failed.'));
      }
    },
    [customScripts, hazardMode, interactiveLive, t]
  );

  function startRandomClash() {
    const bots = ALL_BOTS;
    const blueIdx = Math.floor(Math.random() * bots.length);
    let redIdx = Math.floor(Math.random() * bots.length);
    if (bots.length > 1 && redIdx === blueIdx) {
      redIdx = (blueIdx + 1 + Math.floor(Math.random() * (bots.length - 1))) % bots.length;
    }
    const nextConfig: SpectateConfig = {
      blueId: bots[blueIdx].info.id,
      redId: bots[redIdx].info.id,
      preset: 'random',
      seed: newSeed(),
    };
    setConfig(nextConfig);
    void startLive(nextConfig, hazardMode);
  }

  const handleStepForward = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.state.winner !== null) return;
    const step = advanceOneTurn(engine);
    if (!step) return;

    const finished = engine.state.winner !== null;
    const replay = finished
      ? createCompactReplay({
          preset: engine.config.preset,
          seed: engine.config.seed,
          maxTurns: engine.state.maxTurns,
          p1Name: engine.blueBot.info.name,
          p2Name: engine.redBot.info.name,
          winner: engine.state.winner ?? 'draw',
          totalTurns: engine.state.turn,
          orders: engine.orders,
        })
      : null;

    setSession((prev) => {
      if (!prev || prev.mode !== 'live') return prev;
      const newEntries = step.events.map((text) => ({ id: ++engine.logId, text }));
      const nextTicker = [...newEntries, ...(prev.telemetry?.ticker ?? [])].slice(0, 24);
      return {
        ...prev,
        snapshots: [...prev.snapshots, step.snapshot],
        isComplete: finished,
        replay,
        telemetry: {
          blueMs: step.blueMs,
          redMs: step.redMs,
          blueAvgMs: engine.blueTotalMs / engine.turnsComputed,
          redAvgMs: engine.redTotalMs / engine.turnsComputed,
          blueOrders: step.blueOrdersCount,
          redOrders: step.redOrdersCount,
          ticker: nextTicker,
        },
      };
    });

    if (finished) {
      onProgress(recordSpectateMatch());
    }
  }, [onProgress]);

  const handleFastForward = useCallback(() => {
    const engine = engineRef.current;
    if (!engine || engine.state.winner !== null) return;

    const addedSnapshots: TurnSnapshot[] = [];
    const addedEvents: string[] = [];
    let lastStep: ReturnType<typeof advanceOneTurn> = null;

    while (engine.state.winner === null) {
      const step = advanceOneTurn(engine);
      if (!step) break;
      lastStep = step;
      addedSnapshots.push(step.snapshot);
      addedEvents.push(...step.events);
    }

    if (!lastStep) return;

    const replay = createCompactReplay({
      preset: engine.config.preset,
      seed: engine.config.seed,
      maxTurns: engine.state.maxTurns,
      p1Name: engine.blueBot.info.name,
      p2Name: engine.redBot.info.name,
      winner: engine.state.winner ?? 'draw',
      totalTurns: engine.state.turn,
      orders: engine.orders,
    });

    setSession((prev) => {
      if (!prev || prev.mode !== 'live') return prev;
      const newEntries = addedEvents.reverse().map((text) => ({ id: ++engine.logId, text }));
      const nextTicker = [...newEntries, ...(prev.telemetry?.ticker ?? [])].slice(0, 24);
      return {
        ...prev,
        snapshots: [...prev.snapshots, ...addedSnapshots],
        isComplete: true,
        replay,
        telemetry: {
          blueMs: lastStep.blueMs,
          redMs: lastStep.redMs,
          blueAvgMs: engine.blueTotalMs / engine.turnsComputed,
          redAvgMs: engine.redTotalMs / engine.turnsComputed,
          blueOrders: lastStep.blueOrdersCount,
          redOrders: lastStep.redOrdersCount,
          ticker: nextTicker,
        },
      };
    });

    onProgress(recordSpectateMatch());
  }, [onProgress]);

  function handleSaveCurrent() {
    if (!session?.replay) return;
    const next = saveLocalReplay(session.replay);
    setReplays(next);
    setSavedMsg(true);
    onProgress(recordReplaySaved());
  }

  function handleLoadReplay(replay: CompactReplay) {
    engineRef.current = null;
    setLiveInteractive(null);
    setSession(replayToSession(replay, sessionCounterRef.current++));
    setSavedMsg(false);
    setLibraryOpen(false);
  }

  function handleDeleteReplay(id: string) {
    setReplays(deleteLocalReplay(id));
  }

  function tryImport(raw: string) {
    const parsed = importReplayJson(raw);
    if (!parsed) {
      setImportError(t('无效的录像 JSON 格式或超出 512 KB 限制。', 'Invalid replay JSON format or exceeds 512 KB limit.'));
      return;
    }
    setImportError(null);
    setPasteJson('');
    handleLoadReplay(parsed);
  }

  function handleFileImport(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        tryImport(reader.result);
      }
    };
    reader.readAsText(file);
    ev.target.value = '';
  }

  const replayKb = session?.replay ? (estimateReplayBytes(session.replay) / 1024).toFixed(1) : '0.0';

  return (
    <>
      <section className="panel setup controls">
        <BotSelect
          label={t('蓝方指挥官', 'Blue Commander')}
          value={config.blueId}
          onChange={(blueId) => setConfig((c) => ({ ...c, blueId }))}
          customScripts={customScripts}
        />
        <BotSelect
          label={t('红方指挥官', 'Red Commander')}
          value={config.redId}
          onChange={(redId) => setConfig((c) => ({ ...c, redId }))}
          customScripts={customScripts}
        />
        <MapFields
          preset={config.preset}
          seed={config.seed}
          setPreset={(preset) => setConfig((c) => ({ ...c, preset }))}
          setSeed={(seed) => setConfig((c) => ({ ...c, seed }))}
          onRandom={(seed) => void startLive({ ...config, seed, preset: 'random' }, hazardMode)}
        />
        <label>
          {t('星域地形', 'Sector Terrain')}
          <select value={hazardMode} onChange={(e) => setHazardMode(e.target.value as HazardMode)}>
            <option value="none">{t('经典 2010', 'Classic 2010')}</option>
            <option value="asteroid">{t('☄️ 陨石带 + ⚡ 航道', '☄️ Asteroid + ⚡ Lanes')}</option>
            <option value="blackhole">{t('🕳️ 黑洞禁飞 + ⚡ 航道', '🕳️ Black Hole + ⚡ Lanes')}</option>
            <option value="fog">{t('🌫️ 战争迷雾 + ⚡ 航道', '🌫️ Fog of War + ⚡ Lanes')}</option>
          </select>
        </label>
        <button
          type="button"
          aria-pressed={interactiveLive}
          onClick={() => setInteractiveLive((v) => !v)}
          title={t('开启后双 AI 实时开打，且你可随时点击/拖拽蓝方星球人工干预', 'When ON, both AIs fight live and you can click/drag Blue planets to intervene anytime')}
        >
          {interactiveLive
            ? t('⚡ 实时介入模式：开', '⚡ Live Override: ON')
            : t('🤖 纯观战演算（含耗时）', '🤖 Telemetry Spectate')}
        </button>
        <button className="primary" onClick={() => void startLive(config, hazardMode)}>
          {t('▶ 开始实时对战', '▶ Start Live Match')}
        </button>
        <button onClick={startRandomClash}>{t('🎲 随机神仙打架', '🎲 Random AI Clash')}</button>
        {session?.replay && (
          <>
            <button onClick={handleSaveCurrent}>
              {savedMsg ? t('✓ 已保存录像', '✓ Saved Replay') : t(`💾 保存录像 (${replayKb} KB)`, `💾 Save Replay (${replayKb} KB)`)}
            </button>
            <button onClick={() => downloadJson(session.replay!)}>{t('📤 导出 .json', '📤 Export .json')}</button>
          </>
        )}
        <button
          onClick={() => {
            setReplays(loadLocalReplays());
            setImportError(null);
            setLibraryOpen(true);
          }}
        >
          {t(`📼 录像库 / 导入 (${replays.length})`, `📼 Replays / Import (${replays.length})`)}
        </button>
        {scriptError && <span className="red">{scriptError}</span>}
      </section>

      {liveInteractive ? (
        <PlayView
          key={liveInteractive.id}
          opponent={liveInteractive.redBot}
          initialPilotBot={liveInteractive.blueBot}
          initialAuto
          initialPreset={liveInteractive.preset}
          initialSeed={liveInteractive.seed}
          initialHazardMode={liveInteractive.hazardMode}
          blueLabel={liveInteractive.blueBot.info.name}
          cosmetics={cosmetics}
          onFinish={() => onProgress(recordSpectateMatch())}
        />
      ) : session ? (
        session.mode === 'live' ? (
          <Replay
            key={session.id}
            snapshots={session.snapshots}
            maxTurns={session.maxTurns}
            blue={session.blueName}
            red={session.redName}
            preset={session.preset}
            cosmetics={cosmetics}
            topology={session.topology}
            replaySeed={session.replay?.seed ?? config.seed}
            hazardMode={hazardMode}
            turnOrders={session.replay?.orders}
            isLive
            isComplete={session.isComplete}
            autoStart
            onStepForward={handleStepForward}
            onFastForward={handleFastForward}
            telemetry={session.telemetry}
          />
        ) : (
          <Replay
            key={session.id}
            match={session.matchResult}
            blue={session.blueName}
            red={session.redName}
            preset={session.preset}
            cosmetics={cosmetics}
            replaySeed={session.replay?.seed ?? config.seed}
            hazardMode={hazardMode}
            turnOrders={session.replay?.orders}
          />
        )
      ) : (
        <section className="panel standby">
          <p className="eyebrow">SIMULATOR STANDBY</p>
          <h2>{t('赛博斗蛐蛐 · 实时演算', 'AI vs AI · Live Simulation')}</h2>
          <p>{t('选择两位 AI 指挥官点击“开始实时对战”，或直接“🎲 随机神仙打架”，逐回合实时观测 AI 决策算力与战局演进。', 'Pick two AI commanders and click “Start Live Match”, or hit “Random AI Clash” to watch turn-by-turn AI telemetry.')}</p>
        </section>
      )}

      {libraryOpen && (
        <Modal title={t('录像库 / 导入', 'Replay Library / Import')} onClose={() => setLibraryOpen(false)}>
          <div className="replay-library">
            <p className="eyebrow">SAVED REPLAYS ({replays.length})</p>
            {replays.length === 0 ? (
              <p className="hint">{t('暂无本地保存的录像。对局结束后点击“保存录像”即可在此回看。', 'No saved replays yet. Save a replay after a match to watch it here.')}</p>
            ) : (
              <div className="replay-list">
                {replays.map((r) => {
                  const kb = (estimateReplayBytes(r) / 1024).toFixed(1);
                  const winLabel = r.winner === 1 ? `${r.p1Name} ${t('胜', 'Wins')}` : r.winner === 2 ? `${r.p2Name} ${t('胜', 'Wins')}` : t('平局', 'Draw');
                  return (
                    <div key={r.id} className="replay-item">
                      <div>
                        <strong>
                          <span className="blue">{r.p1Name}</span> vs <span className="red">{r.p2Name}</span>
                        </strong>
                        <p className="mono hint">
                          {r.totalTurns} {t('回合', 'turns')} · {winLabel} · {kb} KB · #{r.seed}
                        </p>
                      </div>
                      <div className="controls">
                        <button className="primary" onClick={() => handleLoadReplay(r)}>
                          {t('载入回放', 'Load')}
                        </button>
                        <button onClick={() => downloadJson(r)}>{t('导出', 'Export')}</button>
                        <button onClick={() => handleDeleteReplay(r.id)}>{t('删除', 'Delete')}</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <hr className="replay-divider" />
            <p className="eyebrow">IMPORT .JSON</p>
            <label>
              {t('选择 .json 录像文件', 'Select .json Replay File')}
              <input type="file" accept=".json,application/json" onChange={handleFileImport} />
            </label>
            <label>
              {t('或粘贴录像 JSON', 'Or Paste Replay JSON')}
              <textarea
                rows={4}
                placeholder='{"id":"rep_...","version":1,...}'
                value={pasteJson}
                onChange={(e) => setPasteJson(e.target.value)}
              />
            </label>
            {importError && <p className="red">{importError}</p>}
            <div className="controls">
              <button className="primary" disabled={!pasteJson.trim()} onClick={() => tryImport(pasteJson)}>
                {t('导入并播放', 'Import & Play')}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
