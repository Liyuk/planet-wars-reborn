import { useCallback, useEffect, useRef, useState } from 'react';
import { createInitialState, createSnapshot } from '../core/engine';
import { assign3DElevation } from '../core/mapGenerator';
import {
  assignWonders,
  computeFogIntel,
  createTopologyBotView,
  createTopologyForMode,
  getSpireRouteInfo,
  stepTurnWithTopology,
  SUPERNOVA_COUNTDOWN,
  type HazardMode,
  type PlanetWonder,
  type SpireTopology,
} from '../core/roguelike';
import {
  createCompactReplay,
  estimateReplayBytes,
  exportReplayJson,
  saveLocalReplay,
  type CompactReplay,
} from '../core/replay';
import type { Bot, GameState, Order, TurnSnapshot } from '../core/types';
import * as progression from '../core/progression';
import { recordPvEMatch, recordReplaySaved, type ProgressionUpdateResult } from '../core/progression';
import { loadUserProfile } from '../core/auth';
import { useI18n } from '../utils/i18n';
import { submitPvEScore } from '../utils/workerApi';
import { soundEngine } from '../utils/sound';
import { ALL_BOTS, getBotById, makeMap, type Preset } from './gameSetup';
import { BotSelect, MapFields } from './Controls';
import { loadCustomScriptOptions, resolveBotOrScript, type CustomScriptOption } from './customScripts';
import { Replay, type Cosmetics } from './Replay';
import { SpaceCanvas } from './SpaceCanvas';
import { WinRateBar } from './WinRateBar';

interface MatchConfig {
  bot: Bot;
  preset: Preset;
  seed: number;
  topology?: SpireTopology;
  fleetIntercept?: boolean;
  space3d?: boolean;
  wonders?: PlanetWonder[];
}
interface PlayProps {
  cosmetics: Cosmetics;
  opponent?: Bot;
  initialPilotBot?: Bot;
  initialHazardMode?: HazardMode;
  initialSeed?: number;
  initialPreset?: Preset;
  initialAuto?: boolean;
  blueLabel?: string;
  tutorialMode?: boolean;
  onCompleteTutorial?: () => void;
  onStartSpire?: () => void;
  onProgress?: (result: ProgressionUpdateResult) => void;
  onFinish?: (winner: Exclude<GameState['winner'], null>) => void;
}
interface Log { id: number; text: string }
interface Callout { id: number; text: string; tone?: 'blue' | 'gold' | 'red' }
const DIFFICULTY_PRESETS = [
  { id: 'rookie', botId: 'random', labelZh: '🟢 新手', labelEn: '🟢 Rookie' },
  { id: 'standard', botId: 'prospector', labelZh: '🔵 进阶', labelEn: '🔵 Standard' },
  { id: 'master', botId: 'strategist', labelZh: '🟣 大师', labelEn: '🟣 Master' },
  { id: 'grandmaster', botId: 'sol-champion', labelZh: '🔴 宗师', labelEn: '🔴 Grandmaster' },
] as const;
const ratios = [0.25, 0.5, 0.75, 1];
const init = ({ preset, seed, fleetIntercept, space3d }: MatchConfig) => {
  const raw = makeMap(preset, seed);
  const planets = space3d ? assign3DElevation(raw, seed) : raw;
  return createInitialState(planets, undefined, {
    fleetIntercept: Boolean(fleetIntercept),
    space3d: Boolean(space3d),
  });
};
const computePvE = (botLevel: number, turns: number, planetRatio = 0.5): number => {
  const fn = (progression as { computePvECombatPower?: (botLevel: number, turns: number, planetRatio?: number) => number }).computePvECombatPower;
  if (typeof fn === 'function') return fn(botLevel, turns, planetRatio);
  return Math.round(botLevel * 1000 + Math.max(0, 200 - turns) * 10 + planetRatio * 500);
};
const toTuples = (list: readonly Order[]): [number, number, number][] =>
  list
    .map((o) => [o.sourceId, o.destinationId, Math.floor(o.ships)] as [number, number, number])
    .filter(([src, dst, ships]) => src !== dst && Number.isFinite(ships) && ships > 0);
function downloadReplayJson(replayData: CompactReplay) {
  const blob = new Blob([exportReplayJson(replayData)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pw-replay-${replayData.preset}-${replayData.seed}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function PlayView({
  cosmetics,
  opponent,
  initialPilotBot,
  initialHazardMode,
  initialSeed,
  initialPreset,
  initialAuto,
  blueLabel,
  tutorialMode,
  onCompleteTutorial,
  onStartSpire,
  onProgress,
  onFinish,
}: PlayProps) {
  const { t } = useI18n();
  const [customScripts, setCustomScripts] = useState<CustomScriptOption[]>([]);
  const [pilotId, setPilotId] = useState(initialPilotBot ? '__arena_pilot__' : 'manual');
  const [botId, setBotId] = useState(ALL_BOTS[0].info.id);
  const [preset, setPreset] = useState<Preset>(initialPreset ?? 'random');
  const [seed, setSeed] = useState(initialSeed ?? 2010);
  const [hazardMode, setHazardMode] = useState<HazardMode>(initialHazardMode ?? 'none');
  const [fleetIntercept, setFleetIntercept] = useState(false);
  const [space3d, setSpace3d] = useState(false);
  const [enableSupernova, setEnableSupernova] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [feedOpen, setFeedOpen] = useState(false);
  const [tutorialStep, setTutorialStep] = useState<1 | 2 | 3>(1);
  const [callout, setCallout] = useState<Callout | null>(null);
  const [config, setConfig] = useState<MatchConfig>(() => {
    const p = initialPreset ?? 'random';
    const s = initialSeed ?? 2010;
    const h = initialHazardMode ?? 'none';
    const planets = makeMap(p, s);
    return {
      bot: opponent ?? ALL_BOTS[0],
      preset: p,
      seed: s,
      topology: createTopologyForMode(planets, h, s),
    };
  });
  const [initial] = useState(() => init(config));
  const [snapshot, setSnapshot] = useState(() => createSnapshot(initial));
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(Boolean(initialAuto));
  const [speed, setSpeed] = useState(1.2);
  const [log, setLog] = useState<Log[]>([]);
  const [reward, setReward] = useState<ProgressionUpdateResult>();
  const [earnedPower, setEarnedPower] = useState<number | null>(null);
  const [replay, setReplay] = useState(false);
  const [showResult, setShowResult] = useState(true);
  const [savedMsg, setSavedMsg] = useState(false);
  const [round, setRound] = useState(0);
  const state = useRef(initial), queued = useRef<Order[]>([]), history = useRef<TurnSnapshot[]>([snapshot]);
  const prevSnapshotRef = useRef<TurnSnapshot | null>(null);
  const pilotBotRef = useRef<Bot | null>(initialPilotBot ?? null);
  const ordersLog = useRef<CompactReplay['orders']>([]);
  const logId = useRef(0), fleetMax = useRef(0), behind = useRef(false);
  const totalSentRef = useRef(0), capturesRef = useRef(0), calloutIdRef = useRef(0), calloutTimerRef = useRef<number | null>(null);
  const triggerCallout = useCallback((text: string, tone: 'blue' | 'gold' | 'red' = 'blue') => {
    const id = ++calloutIdRef.current;
    setCallout({ id, text, tone });
    if (calloutTimerRef.current !== null) window.clearTimeout(calloutTimerRef.current);
    calloutTimerRef.current = window.setTimeout(() => {
      setCallout(cur => (cur?.id === id ? null : cur));
    }, 2400);
  }, []);
  useEffect(() => () => {
    if (calloutTimerRef.current !== null) window.clearTimeout(calloutTimerRef.current);
  }, []);
  const append = useCallback((message: string) => { const id = logId.current++; setLog(lines => [{ id, text: message }, ...lines].slice(0, 18)); }, []);
  useEffect(() => {
    let ignore = false;
    void loadCustomScriptOptions().then(opts => {
      if (!ignore) setCustomScripts(opts);
    });
    return () => { ignore = true; };
  }, []);
  useEffect(() => {
    if (pilotId === 'manual') {
      pilotBotRef.current = null;
      return;
    }
    if (pilotId === '__arena_pilot__') {
      pilotBotRef.current = initialPilotBot ?? null;
      return;
    }
    let cancelled = false;
    pilotBotRef.current = null;
    void resolveBotOrScript(pilotId, customScripts)
      .then(bot => {
        if (!cancelled) pilotBotRef.current = bot;
      })
      .catch(err => {
        if (!cancelled) {
          pilotBotRef.current = null;
          setAuto(false);
          append(err instanceof Error ? err.message : t('蓝方脚本编译失败。', 'Blue pilot script compilation failed.'));
        }
      });
    return () => { cancelled = true; };
  }, [append, customScripts, initialPilotBot, pilotId, t]);
  function makeConfig(
    bot: Bot,
    nextPreset: Preset,
    nextSeed: number,
    mode: HazardMode,
    nextFleetIntercept = fleetIntercept,
    nextSpace3d = space3d,
    nextSupernova = enableSupernova
  ): MatchConfig {
    const raw = makeMap(nextPreset, nextSeed);
    const planets = nextSpace3d ? assign3DElevation(raw, nextSeed) : raw;
    return {
      bot,
      preset: nextPreset,
      seed: nextSeed,
      topology: createTopologyForMode(planets, mode, nextSeed),
      fleetIntercept: nextFleetIntercept,
      space3d: nextSpace3d,
      wonders: nextSupernova ? assignWonders(planets, 1, nextSeed + 77, ['supernova']) : undefined,
    };
  }
  function begin(next: MatchConfig) {
    state.current = init(next); const frame = createSnapshot(state.current); history.current = [frame];
    prevSnapshotRef.current = null;
    queued.current = []; ordersLog.current = []; fleetMax.current = 0; behind.current = false;
    totalSentRef.current = 0; capturesRef.current = 0;
    setCallout(null);
    setOrders([]); setSelected(new Set()); setAuto(false); setReward(undefined); setEarnedPower(null); setReplay(false); setShowResult(true); setSavedMsg(false);
    setConfig(next); setSnapshot(frame); setLog([]); setRound(x => x + 1);
  }
  const step = useCallback(() => {
    const previous = state.current;
    if (previous.winner !== null) return;
    let next: GameState;
    let p1Orders: Order[] = queued.current;
    let p2Orders: Order[];
    try {
      if (pilotId !== 'manual') {
        if (!pilotBotRef.current) {
          setAuto(false);
          append(t('蓝方脚本正在加载或编译失败。', 'Blue pilot script is loading or failed to compile.'));
          return;
        }
        const manualOrders = queued.current;
        const aiOrders = pilotBotRef.current.decideOrders(createTopologyBotView(previous, 1, config.topology));
        const manualSources = new Set(manualOrders.map(o => o.sourceId));
        p1Orders = [...manualOrders, ...aiOrders.filter(o => !manualSources.has(o.sourceId))];
      }
      p2Orders = config.bot.decideOrders(createTopologyBotView(previous, 2, config.topology));
      next = stepTurnWithTopology(previous, p1Orders, p2Orders, config.topology);
    }
    catch (err) {
      setAuto(false);
      append(err instanceof Error ? err.message : t('脚本运行失败。', 'Script execution failed.'));
      return;
    }
    const p1Tuples = toTuples(p1Orders);
    const p2Tuples = toTuples(p2Orders);
    if (p1Tuples.length || p2Tuples.length) {
      ordersLog.current.push({ t: previous.turn, p1: p1Tuples, p2: p2Tuples });
    }
    prevSnapshotRef.current = history.current[history.current.length - 1] ?? null;
    setSavedMsg(false);
    for (const order of p1Orders) {
      fleetMax.current = Math.max(fleetMax.current, order.ships);
      totalSentRef.current += Math.max(0, Math.floor(order.ships));
    }
    if (p1Orders.length) append(t(`T${next.turn} · 蓝方发出 ${p1Orders.length} 条舰队指令`, `T${next.turn} · Blue issued ${p1Orders.length} fleet order(s)`));
    let calloutTriggered = false;
    for (const p of next.planets) {
      const prevOwner = previous.planets[p.id].owner;
      if (p.owner !== prevOwner) {
        append(t(`T${next.turn} · ${p.owner === 1 ? '蓝方' : '红方'}夺取星球 #${p.id}`, `T${next.turn} · ${p.owner === 1 ? 'Blue' : 'Red'} captured Planet #${p.id}`));
        if (p.owner === 1) {
          capturesRef.current += 1;
          if (!calloutTriggered) {
            if (prevOwner === 2) {
              triggerCallout(t('💥 攻陷敌方星系！', '💥 Enemy planet captured!'), 'gold');
              calloutTriggered = true;
            } else if (p.growthRate >= 4) {
              triggerCallout(t(`✨ 占领 +${p.growthRate} 高产核心星！`, `✨ Captured +${p.growthRate} high-growth core!`), 'blue');
              calloutTriggered = true;
            } else if (tutorialMode && capturesRef.current === 1) {
              triggerCallout(t('🎉 占领成功！星球开始自动产兵！', '🎉 Captured! Planet now produces ships!'), 'blue');
              calloutTriggered = true;
            }
          }
        }
      }
    }
    let supernovaErupted = false;
    if (config.wonders?.length && next.turn === SUPERNOVA_COUNTDOWN) {
      for (const w of config.wonders) {
        if (w.type !== 'supernova') continue;
        const sp = next.planets[w.planetId];
        if (!sp) continue;
        sp.owner = 0;
        sp.ships = 10;
        for (const p of next.planets) {
          if (p.id === sp.id) continue;
          if (Math.hypot(p.x - sp.x, p.y - sp.y) <= 8) {
            p.ships = Math.max(1, Math.floor(p.ships * 0.5));
          }
        }
        supernovaErupted = true;
      }
      if (supernovaErupted) {
        soundEngine.playImpact();
        append(t(`T${next.turn} · 💥 超新星爆发！周边星系兵力减半！`, `T${next.turn} · 💥 Supernova erupted! Nearby fleets halved!`));
        triggerCallout(t('💥 超新星爆发！周边星系兵力减半！', '💥 Supernova erupted! Nearby fleets halved!'), 'red');
      }
    }
    state.current = next; queued.current = []; setOrders([]);
    const frame = createSnapshot(next);
    history.current.push(frame); setSnapshot(frame);
    const prevSnap = prevSnapshotRef.current;
    if (!calloutTriggered && !supernovaErupted && prevSnap && prevSnap.stats.p1Ships <= prevSnap.stats.p2Ships && frame.stats.p1Ships > frame.stats.p2Ships && next.turn >= 8) {
      triggerCallout(t('🔥 舰队总兵力反超！', '🔥 Fleet power overtakes enemy!'), 'gold');
    }
    if (tutorialMode && !opponent && frame.stats.p1Planets >= 2) {
      setTutorialStep(s => (s < 3 ? 3 : s));
    }
    setSelected(ids => new Set([...ids].filter(id => next.planets[id]?.owner === 1)));
    if (frame.stats.p1Ships < frame.stats.p2Ships * 0.65) behind.current = true;
    if (next.winner !== null) {
      setAuto(false);
      if (next.winner === 1) {
        soundEngine.playVictory();
        if (tutorialMode) onCompleteTutorial?.();
      }
      else if (next.winner === 2) soundEngine.playDefeat();
      onFinish?.(next.winner);
      if (!opponent) {
        const planetRatio = frame.planets.length > 0 ? frame.stats.p1Planets / frame.planets.length : 0;
        const result = recordPvEMatch({ won: next.winner === 1, draw: next.winner === 'draw', turns: next.turn,
          botId: config.bot.info.id, botLevel: config.bot.info.level, mapId: config.preset, maxSingleFleet: fleetMax.current,
          wasBehind: behind.current, finalPlanetShare: planetRatio });
        setReward(result); onProgress?.(result);
        if (next.winner === 1) {
          const user = loadUserProfile();
          const score = computePvE(config.bot.info.level, next.turn, planetRatio);
          setEarnedPower(score);
          const entry = { nickname: user?.nickname ?? t('星际指挥官', 'Star Commander'), botId: config.bot.info.id, turns: next.turn, score };
          saveHallEntry(entry);
          if (user) void submitPvEScore({ ...entry, userId: user.userId, token: user.token });
        }
      }
    }
  }, [append, config, onCompleteTutorial, onFinish, onProgress, opponent, pilotId, t, triggerCallout, tutorialMode]);
  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(step, 1000 / speed);
    return () => window.clearInterval(timer);
  }, [auto, speed, step]);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.repeat || ev.altKey || ev.metaKey || ev.ctrlKey || replay || document.querySelector('dialog[open]')) return;
      if (ev.target instanceof HTMLElement && (ev.target.closest('input,textarea,select,[contenteditable]') || (ev.code === 'Space' && ev.target.closest('button,a')))) return;
      if (ev.key === 'Escape') { setSelected(new Set()); queued.current = []; setOrders([]); }
      else if (/^[1-4]$/.test(ev.key)) setRatio(ratios[Number(ev.key) - 1]);
      else if (ev.code === 'Space') { ev.preventDefault(); step(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [replay, step]);
  const select = (ids: number[], additive: boolean) => setSelected(current => {
    const next = new Set(additive ? current : []);
    for (const id of ids) if (additive && ids.length === 1 && next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  function send(sources: readonly number[], destinationId: number, sendRatio: number) {
    if (state.current.winner !== null) return;
    const next = [...queued.current];
    for (const sourceId of new Set(sources)) {
      const p = state.current.planets[sourceId];
      if (sourceId === destinationId || p?.owner !== 1) continue;
      if (config.topology) {
        const route = getSpireRouteInfo({ game: state.current, topology: config.topology }, sourceId, destinationId);
        if (route.blocked) {
          append(t(`航线受阻：#${sourceId} → #${destinationId} 无法穿越黑洞禁飞区`, `Route blocked: #${sourceId} → #${destinationId} cannot cross black hole`));
          continue;
        }
      }
      const reserved = next.reduce((n, o) => n + (o.sourceId === sourceId ? o.ships : 0), 0);
      const ships = Math.floor((p.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    queued.current = next; setOrders(next);
    if (tutorialMode && !opponent && next.length > 0) {
      setTutorialStep(s => (s === 1 ? 2 : s));
    }
    if (!opponent && !auto && state.current.turn === 0 && next.length > 0) {
      setAuto(true);
    }
  }
  const winner = snapshot.winner;
  let guideArrow: { fromId: number; toId: number } | null = null;
  if (tutorialMode && !opponent && winner === null) {
    const myPlanets = snapshot.planets.filter(p => p.owner === 1);
    const neutralPlanets = snapshot.planets.filter(p => p.owner === 0);
    const enemyPlanets = snapshot.planets.filter(p => p.owner === 2);
    if (tutorialStep === 1 && myPlanets.length > 0 && neutralPlanets.length > 0) {
      const home = [...myPlanets].sort((a, b) => b.ships - a.ships)[0];
      const best = [...neutralPlanets].sort(
        (a, b) =>
          b.growthRate / (Math.hypot(b.x - home.x, b.y - home.y) + 1) -
          a.growthRate / (Math.hypot(a.x - home.x, a.y - home.y) + 1)
      )[0];
      if (home && best) guideArrow = { fromId: home.id, toId: best.id };
    } else if (tutorialStep === 3 && myPlanets.length > 0 && enemyPlanets.length > 0 && snapshot.stats.p1Ships > snapshot.stats.p2Ships) {
      const src = [...myPlanets].sort((a, b) => b.ships - a.ships)[0];
      const dst = [...enemyPlanets].sort((a, b) => b.ships - a.ships)[0];
      if (src && dst) guideArrow = { fromId: src.id, toId: dst.id };
    }
  }
  const resultName = (w: GameState['winner']) =>
    w === 1 ? t('胜利 / VICTORY', 'VICTORY') : w === 2 ? t('战败 / DEFEAT', 'DEFEAT') : t('平局 / DRAW', 'DRAW');
  const currentReplay = snapshot.turn > 0 ? createCompactReplay({
    preset: config.preset,
    seed: config.seed,
    maxTurns: initial.maxTurns,
    p1Name: t('玩家', 'Player'),
    p2Name: config.bot.info.name,
    winner: winner ?? 'draw',
    totalTurns: snapshot.turn,
    orders: ordersLog.current,
  }) : null;
  const replayKb = currentReplay ? (estimateReplayBytes(currentReplay) / 1024).toFixed(1) : '0.0';
  const handleSaveReplay = () => {
    if (!currentReplay) return;
    saveLocalReplay(currentReplay);
    setSavedMsg(true);
    onProgress?.(recordReplaySaved());
  };
  return <div className="play-root">
    {!opponent && (
      <section className={replay && winner !== null ? 'panel setup' : 'panel setup setup-overlay'} style={{ display: 'grid', gap: '.65rem' }}>
        <div className="controls" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="difficulty-pills" role="group" aria-label={t('选择难度', 'Difficulty')}>
            {DIFFICULTY_PRESETS.map(dp => {
              const active = botId === dp.botId;
              return (
                <button
                  key={dp.id}
                  type="button"
                  className={active ? 'primary' : undefined}
                  aria-pressed={active}
                  onClick={() => {
                    setBotId(dp.botId);
                    begin(makeConfig(getBotById(dp.botId), preset, seed, hazardMode));
                  }}
                >
                  {t(dp.labelZh, dp.labelEn)}
                </button>
              );
            })}
          </div>
          <div className="controls">
            <button
              type="button"
              onClick={() => {
                const nextSeed = Math.floor(Math.random() * 90000) + 1000;
                setSeed(nextSeed);
                begin(makeConfig(getBotById(botId), 'random', nextSeed, hazardMode));
              }}
            >
              {t('🎲 换一张图', '🎲 New Map')}
            </button>
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced(v => !v)}
            >
              {showAdvanced ? t('▲ 收起自定义', '▲ Hide Custom') : t('⚙️ 自定义战局', '⚙️ Custom Match')}
            </button>
          </div>
        </div>
        {showAdvanced && (
          <div className="controls" style={{ paddingTop: '.55rem', borderTop: '1px solid var(--line)', flexWrap: 'wrap' }}>
            <BotSelect
              label={t('蓝方操盘', 'Blue Pilot')}
              value={pilotId}
              onChange={setPilotId}
              customScripts={customScripts}
              manualOptionLabel={t('🖐️ 手动操作', '🖐️ Manual Play')}
              includeBuiltins={false}
            />
            <BotSelect label={t('红方对手', 'Red Opponent')} value={botId} onChange={setBotId} />
            <MapFields preset={preset} seed={seed} setPreset={setPreset} setSeed={setSeed}
              onRandom={s => begin(makeConfig(getBotById(botId), 'random', s, hazardMode))} />
            <label>{t('星域地形', 'Sector Terrain')}
              <select value={hazardMode} onChange={e => {
                const nextMode = e.target.value as HazardMode;
                setHazardMode(nextMode);
                begin(makeConfig(getBotById(botId), preset, seed, nextMode, fleetIntercept, space3d, enableSupernova));
              }}>
                <option value="none">{t('经典 2010', 'Classic 2010')}</option>
                <option value="asteroid">{t('☄️ 陨石带 + ⚡ 航道', '☄️ Asteroid + ⚡ Lanes')}</option>
                <option value="blackhole">{t('🕳️ 黑洞禁飞 + ⚡ 航道', '🕳️ Black Hole + ⚡ Lanes')}</option>
                <option value="fog">{t('🌫️ 战争迷雾 + ⚡ 航道', '🌫️ Fog of War + ⚡ Lanes')}</option>
              </select>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
              <input
                type="checkbox"
                checked={fleetIntercept}
                onChange={e => {
                  const nextVal = e.target.checked;
                  setFleetIntercept(nextVal);
                  begin(makeConfig(getBotById(botId), preset, seed, hazardMode, nextVal, space3d, enableSupernova));
                }}
              />
              <span>{t('✈️ 空战截击 (同航线对撞)', '✈️ Fleet Intercept (Head-on)')}</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
              <input
                type="checkbox"
                checked={space3d}
                onChange={e => {
                  const nextVal = e.target.checked;
                  setSpace3d(nextVal);
                  begin(makeConfig(getBotById(botId), preset, seed, hazardMode, fleetIntercept, nextVal, enableSupernova));
                }}
              />
              <span>{t('🌐 真 3D 坐标 (XYZ)', '🌐 True 3D (XYZ)')}</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexDirection: 'row' }}>
              <input
                type="checkbox"
                checked={enableSupernova}
                onChange={e => {
                  const nextVal = e.target.checked;
                  setEnableSupernova(nextVal);
                  begin(makeConfig(getBotById(botId), preset, seed, hazardMode, fleetIntercept, space3d, nextVal));
                }}
              />
              <span>{t('💥 超新星爆发 (T25)', '💥 Supernova (T25)')}</span>
            </label>
            <button className="primary" onClick={() => begin(makeConfig(getBotById(botId), preset, seed, hazardMode, fleetIntercept, space3d, enableSupernova))}>{t('部署新对局', 'Deploy Match')}</button>
          </div>
        )}
      </section>
    )}
    {replay && winner !== null ? <><button onClick={() => setReplay(false)}>{t('‹ 返回战果', '‹ Back to Report')}</button>
      <Replay match={{ winner, turns: snapshot.turn, history: history.current, finalStats: snapshot.stats }} blue={blueLabel ?? t('玩家', 'Player')} red={config.bot.info.name} preset={config.preset} cosmetics={cosmetics} topology={config.topology} replaySeed={config.seed} hazardMode={hazardMode} turnOrders={ordersLog.current} /></> :
    <div className="game-layout client-battle"><section className="panel battle-panel">
      <div className="battle-stage"><SpaceCanvas key={round} {...cosmetics} snapshot={snapshot} preset={config.preset} topology={config.topology} wonders={config.wonders} turnMs={auto ? 1000 / speed : 300}
        selected={selected} orders={orders} sendRatio={ratio} guideArrow={guideArrow} callout={callout} onSelect={winner === null ? select : undefined} onSend={send} />
      <div className="battle-float-top">
        <div className="battle-title"><span className="blue">{blueLabel ?? t('玩家指挥部', 'Player Command')}</span><b className="mono">T{snapshot.turn} / {initial.maxTurns} · #{config.seed}</b><span className="red">{config.bot.info.name}</span></div>
        <div className="battle-float-metrics"><b className="blue">{snapshot.stats.p1Ships} {t('舰', 'Ships')} · +{snapshot.stats.p1Growth}</b><span className="mono">VS</span><b className="red">{snapshot.stats.p2Ships} {t('舰', 'Ships')} · +{snapshot.stats.p2Growth}</b></div>
      </div>
      <div className="battle-float-side">
      {opponent && initialPilotBot && (
        <div className="controls" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <span className="hint">
            {pilotId === '__arena_pilot__'
              ? t('🤖 脚本实时托管中：点击/拖拽星球即可随时人工干预，本回合优先执行你的指令。', '🤖 Script live pilot active: click/drag planets anytime to override this turn.')
              : t('🖐️ 当前为纯手动接管模式。', '🖐️ Pure manual control active.')}
          </span>
          <button
            type="button"
            aria-pressed={pilotId === '__arena_pilot__'}
            onClick={() => setPilotId(p => (p === '__arena_pilot__' ? 'manual' : '__arena_pilot__'))}
          >
            {pilotId === '__arena_pilot__'
              ? t('🖐️ 切换纯手动接管', '🖐️ Switch to Manual')
              : t('🤖 恢复脚本托管', '🤖 Resume Script Pilot')}
          </button>
        </div>
      )}
      {config.topology?.fogOfWar && (() => {
        const intel = computeFogIntel(
          snapshot,
          prevSnapshotRef.current,
          1,
          config.topology.fogOfWar.sensorRadius,
          config.topology.fogOfWar.jammingClouds
        );
        return (
          <div className="wonder-banner" aria-label={t('迷雾情报辅助', 'Fog of War Intel')}>
            <span className="eyebrow">FOG INTEL</span>
            <span className="wonder-pill">🛰️ {t(`雷达覆盖敌星 ${intel.radarPlanetsCount}/${intel.totalEnemyPlanets}`, `Radar ${intel.radarPlanetsCount}/${intel.totalEnemyPlanets}`)}</span>
            <span className="wonder-pill">👁️ {t(`可见敌舰 ${intel.visibleEnemyFleetsCount} 支 (${intel.visibleEnemyFleetShips} 舰)`, `Visible ${intel.visibleEnemyFleetsCount} (${intel.visibleEnemyFleetShips})`)}</span>
            <span className="wonder-pill">📈 {t(`敌方产能 +${intel.enemyGrowth}/T`, `Enemy Growth +${intel.enemyGrowth}/T`)}</span>
            {intel.suspectedHiddenLaunches.map((h) => (
              <span key={h.planetId} className="wonder-pill hazard-asteroid">
                ⚠️ {t(`疑似迷雾出兵 #${h.planetId} (-${h.shipDrop})`, `Hidden Launch #${h.planetId} (-${h.shipDrop})`)}
              </span>
            ))}
          </div>
        );
      })()}
      {tutorialMode && !opponent && winner === null && (
        <div className="tutorial-strip" role="region" aria-label={t('3 步实战引导', '3-Step Live Tutorial')}>
          <div className="tutorial-steps">
            <span className={tutorialStep === 1 ? 'active' : 'done'}>{t('1. 拖线发兵', '1. Drag to Launch')}</span>
            <span className={tutorialStep === 2 ? 'active' : tutorialStep > 2 ? 'done' : ''}>{t('2. 占星产兵', '2. Capture & Grow')}</span>
            <span className={tutorialStep === 3 ? 'active' : ''}>{t('3. 攻下敌星', '3. Crush Enemy')}</span>
          </div>
          <p className="tutorial-hint">
            {tutorialStep === 1
              ? t('按住蓝色母星，沿着发光箭头拖向中立星即可发兵并自动开战！', 'Drag from your blue homeworld along the glowing arrow to launch ships and auto-start!')
              : tutorialStep === 2
                ? t('舰队飞行中！等它占领中立星后就会自动为你源源不断产兵。', 'Fleets inbound! Once captured, the planet produces ships automatically.')
                : t('框选多个蓝色星球，集火攻下红色敌方星球赢得首胜！', 'Box-select your blue planets and focus fire on red planets for victory!')}
          </p>
          <button type="button" onClick={() => onCompleteTutorial?.()}>{t('跳过引导', 'Skip')}</button>
        </div>
      )}
      </div>
      {winner !== null && showResult && <div className="result-overlay"><div className="panel"><p className="eyebrow">MISSION REPORT / T{snapshot.turn}</p><h2>{resultName(winner)}</h2>
        <div className="report-stats-grid">
          <div className="report-stat"><span>{t('⚡ 回合数', '⚡ Turns')}</span><b className="mono">T{snapshot.turn}</b></div>
          <div className="report-stat"><span>{t('🪐 占领星球', '🪐 Captures')}</span><b className="mono">{capturesRef.current}</b></div>
          <div className="report-stat"><span>{t('🚀 累计出兵', '🚀 Ships Sent')}</span><b className="mono">{totalSentRef.current}</b></div>
        </div>
        {reward && <><p className="blue">+{reward.xpGained} XP</p>{earnedPower !== null && <p className="mono">{t('获得 PVE 战力值：', 'Earned PvE Power: ')}<b className="blue">+{earnedPower}</b></p>}{reward.newlyUnlocked.map(a => <p key={a.id}>{a.icon} {a.name}</p>)}</>}
        <div className="controls">
          {winner === 1 && onStartSpire && !opponent && (
            <button className="primary" onClick={onStartSpire}>{t('⚔️ 挑战 35 层星海肉鸽', '⚔️ Enter 35F Cosmic Spire')}</button>
          )}
          <button className={winner === 1 && onStartSpire && !opponent ? undefined : 'primary'} onClick={() => setReplay(true)}>{t('▶ 查看回放', '▶ Watch Replay')}</button>
          {!opponent && <button onClick={() => begin(config)}>{t('🔄 再来一局', '🔄 Rematch')}</button>}
          <button onClick={() => setShowResult(false)}>{t('关闭', 'Close')}</button>
        </div>
        {currentReplay && <div className="controls" style={{ marginTop: '.5rem' }}>
          <button onClick={handleSaveReplay}>{savedMsg ? t('✓ 已保存录像', '✓ Saved Replay') : t(`💾 保存录像 (${replayKb} KB)`, `💾 Save Replay (${replayKb} KB)`)}</button>
          <button onClick={() => downloadReplayJson(currentReplay)}>{t('📤 导出 .json', '📤 Export .json')}</button>
        </div>}
      </div></div>}
      <div className="battle-float-dock"><div className="transport controls battle-controls"><span className="ratio-label">{t('出兵比例', 'Send')}</span><div className="segmented" aria-label={t('出兵比例', 'Send Ratio')}>{ratios.map((r, i) => <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)}>{r * 100}% <kbd>{i + 1}</kbd></button>)}</div>
        <button className="primary" disabled={winner !== null} onClick={step}>{t('下一回合', 'Next Turn')} <kbd>Space</kbd></button>
        <button aria-pressed={auto} disabled={winner !== null} onClick={() => setAuto(a => !a)}>{auto ? t('Ⅱ 停止实时', 'Ⅱ Pause') : t('▶ 实时推进', '▶ Auto Play')}</button>
        <label>{t('回合/秒', 'Turns/s')}<select value={speed} onChange={e => setSpeed(Number(e.target.value))}>{[0.8, 1.2, 2].map(v => <option key={v} value={v}>{v.toFixed(1)}</option>)}</select></label></div></div>
      <button type="button" className="feed-toggle" aria-expanded={feedOpen} onClick={() => setFeedOpen(v => !v)}>{feedOpen ? t('✕ 收起', '✕ Hide') : t('📋 战况', '📋 Feed')}</button>
      {feedOpen && <aside className="panel readout feed-drawer"><p className="eyebrow">TACTICAL FEED / {t('战况', 'STATUS')}</p>
      <div className="battle-metrics"><b className="blue">{snapshot.stats.p1Ships} {t('舰', 'Ships')} · +{snapshot.stats.p1Growth}</b><b className="red">{snapshot.stats.p2Ships} {t('舰', 'Ships')} · +{snapshot.stats.p2Growth}</b></div>
      <WinRateBar
        p1Label={t('玩家', 'Player')}
        p2Label={config.bot.info.name}
        p1Ships={snapshot.stats.p1Ships}
        p2Ships={snapshot.stats.p2Ships}
        p1Growth={snapshot.stats.p1Growth}
        p2Growth={snapshot.stats.p2Growth}
        turn={snapshot.turn}
        maxTurns={initial.maxTurns}
        winner={winner}
      />
      <p className="hint">{t('点击或 Shift 多选，空白处拖框；点击敌星、右击任意目标或拖线下令。Esc 清除选择和指令。', 'Click or Shift-click to select, drag empty space to box-select. Click target, right-click, or drag to send fleets. Esc clears.')}</p>
      <p className="mono">{t(`已选 ${selected.size} · 已排队 ${orders.length}`, `Selected ${selected.size} · Queued ${orders.length}`)}</p>
      {currentReplay && <div className="controls">
        <button onClick={handleSaveReplay}>{savedMsg ? t('✓ 已保存', '✓ Saved') : t(`💾 保存录像 (${replayKb} KB)`, `💾 Save (${replayKb} KB)`)}</button>
        <button onClick={() => downloadReplayJson(currentReplay)}>{t('📤 导出 .json', '📤 Export .json')}</button>
      </div>}
      {winner !== null && !showResult && <button onClick={() => setShowResult(true)}>{t('查看战果', 'View Report')}</button>}
      <ol className="ticker" aria-label={t('战况播报', 'Battle Ticker')}>{log.length ? log.map(e => <li key={e.id}>{e.text}</li>) : <li>{t('等待舰队指令。', 'Awaiting fleet orders.')}</li>}</ol>
    </aside>}
      </div>
    </section></div>}
  </div>;
}

export interface HallEntry { nickname: string; botId: string; turns: number; score: number }
const hallKey = 'planet_wars_hall_ui_v1';
export function loadHall(): HallEntry[] {
  try { const data: unknown = JSON.parse(localStorage.getItem(hallKey) ?? '[]'); return Array.isArray(data) ? data : []; } catch { return []; }
}
function saveHallEntry(entry: HallEntry) {
  try { localStorage.setItem(hallKey, JSON.stringify([...loadHall(), entry].sort((a, b) => b.score - a.score).slice(0, 30))); } catch { /* Storage unavailable. */ }
}