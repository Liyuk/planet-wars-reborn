import { useCallback, useEffect, useRef, useState } from 'react';
import { createBotView, createInitialState, createSnapshot, stepTurn } from '../core/engine';
import {
  createCompactReplay,
  estimateReplayBytes,
  exportReplayJson,
  saveLocalReplay,
  type CompactReplay,
} from '../core/replay';
import type { Bot, GameState, Order, TurnSnapshot } from '../core/types';
import { recordPvEMatch, type ProgressionUpdateResult } from '../core/progression';
import { loadUserProfile } from '../core/auth';
import { submitPvEScore } from '../utils/workerApi';
import { soundEngine } from '../utils/sound';
import { ALL_BOTS, getBotById, makeMap, type Preset } from './gameSetup';
import { BotSelect, MapFields } from './Controls';
import { Replay, type Cosmetics } from './Replay';
import { SpaceCanvas } from './SpaceCanvas';

interface MatchConfig { bot: Bot; preset: Preset; seed: number }
interface PlayProps {
  cosmetics: Cosmetics;
  opponent?: Bot;
  onProgress?: (result: ProgressionUpdateResult) => void;
  onFinish?: (winner: Exclude<GameState['winner'], null>) => void;
}
interface Log { id: number; text: string }
const ratios = [0.25, 0.5, 0.75, 1];
const init = ({ preset, seed }: MatchConfig) => createInitialState(makeMap(preset, seed));
const resultName = (winner: GameState['winner']) => winner === 1 ? '胜利 / VICTORY' : winner === 2 ? '战败 / DEFEAT' : '平局 / DRAW';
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

export function PlayView({ cosmetics, opponent, onProgress, onFinish }: PlayProps) {
  const [botId, setBotId] = useState(ALL_BOTS[0].info.id);
  const [preset, setPreset] = useState<Preset>('random');
  const [seed, setSeed] = useState(2010);
  const [config, setConfig] = useState<MatchConfig>(() => ({ bot: opponent ?? ALL_BOTS[0], preset, seed }));
  const [initial] = useState(() => init(config));
  const [snapshot, setSnapshot] = useState(() => createSnapshot(initial));
  const [ratio, setRatio] = useState(0.5);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [auto, setAuto] = useState(false);
  const [speed, setSpeed] = useState(1.2);
  const [log, setLog] = useState<Log[]>([]);
  const [reward, setReward] = useState<ProgressionUpdateResult>();
  const [replay, setReplay] = useState(false);
  const [showResult, setShowResult] = useState(true);
  const [savedMsg, setSavedMsg] = useState(false);
  const [round, setRound] = useState(0);
  const state = useRef(initial), queued = useRef<Order[]>([]), history = useRef<TurnSnapshot[]>([snapshot]);
  const ordersLog = useRef<CompactReplay['orders']>([]);
  const logId = useRef(0), fleetMax = useRef(0), behind = useRef(false);
  const append = (message: string) => { const id = logId.current++; setLog(lines => [{ id, text: message }, ...lines].slice(0, 18)); };
  function begin(next: MatchConfig) {
    state.current = init(next); const frame = createSnapshot(state.current); history.current = [frame];
    queued.current = []; ordersLog.current = []; fleetMax.current = 0; behind.current = false;
    setOrders([]); setSelected(new Set()); setAuto(false); setReward(undefined); setReplay(false); setShowResult(true); setSavedMsg(false);
    setConfig(next); setSnapshot(frame); setLog([]); setRound(x => x + 1);
  }
  const step = useCallback(() => {
    const previous = state.current;
    if (previous.winner !== null) return;
    let next: GameState;
    let p2Orders: Order[];
    try {
      p2Orders = config.bot.decideOrders(createBotView(previous, 2));
      next = stepTurn(previous, queued.current, p2Orders);
    }
    catch (err) {
      setAuto(false);
      append(err instanceof Error ? err.message : '对手脚本运行失败。');
      return;
    }
    const p1Tuples = toTuples(queued.current);
    const p2Tuples = toTuples(p2Orders);
    if (p1Tuples.length || p2Tuples.length) {
      ordersLog.current.push({ t: previous.turn, p1: p1Tuples, p2: p2Tuples });
    }
    setSavedMsg(false);
    for (const order of queued.current) fleetMax.current = Math.max(fleetMax.current, order.ships);
    if (queued.current.length) append(`T${next.turn} · 蓝方发出 ${queued.current.length} 条舰队指令`);
    for (const p of next.planets) if (p.owner !== previous.planets[p.id].owner) append(`T${next.turn} · ${p.owner === 1 ? '蓝方' : '红方'}夺取星球 #${p.id}`);
    state.current = next; queued.current = []; setOrders([]);
    const frame = createSnapshot(next);
    history.current.push(frame); setSnapshot(frame);
    setSelected(ids => new Set([...ids].filter(id => next.planets[id]?.owner === 1)));
    if (frame.stats.p1Ships < frame.stats.p2Ships * 0.65) behind.current = true;
    if (next.winner !== null) {
      setAuto(false);
      if (next.winner === 1) soundEngine.playVictory();
      else if (next.winner === 2) soundEngine.playDefeat();
      onFinish?.(next.winner);
      if (!opponent) {
        const result = recordPvEMatch({ won: next.winner === 1, draw: next.winner === 'draw', turns: next.turn,
          botId: config.bot.info.id, botLevel: config.bot.info.level, mapId: config.preset, maxSingleFleet: fleetMax.current,
          wasBehind: behind.current, finalPlanetShare: frame.stats.p1Planets / frame.planets.length });
        setReward(result); onProgress?.(result);
        if (next.winner === 1) {
          const user = loadUserProfile();
          const score = config.bot.info.level * 1000 + Math.max(0, next.maxTurns - next.turn) * 10;
          const entry = { nickname: user?.nickname ?? '星际指挥官', botId: config.bot.info.id, turns: next.turn, score };
          saveHallEntry(entry);
          if (user) void submitPvEScore({ ...entry, userId: user.userId, token: user.token });
        }
      }
    }
  }, [config, onFinish, onProgress, opponent]);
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
      const reserved = next.reduce((n, o) => n + (o.sourceId === sourceId ? o.ships : 0), 0);
      const ships = Math.floor((p.ships - reserved) * sendRatio);
      if (ships > 0) next.push({ sourceId, destinationId, ships });
    }
    queued.current = next; setOrders(next);
  }
  const winner = snapshot.winner;
  const currentReplay = snapshot.turn > 0 ? createCompactReplay({
    preset: config.preset,
    seed: config.seed,
    maxTurns: initial.maxTurns,
    p1Name: '玩家',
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
  };
  return <>
    {!opponent && <section className="panel setup controls"><BotSelect label="红方对手" value={botId} onChange={setBotId} />
      <MapFields preset={preset} seed={seed} setPreset={setPreset} setSeed={setSeed}
        onRandom={s => begin({ bot: getBotById(botId), preset: 'random', seed: s })} />
      <button className="primary" onClick={() => begin({ bot: getBotById(botId), preset, seed })}>部署新对局</button></section>}
    {replay && winner !== null ? <><button onClick={() => setReplay(false)}>‹ 返回战果</button>
      <Replay match={{ winner, turns: snapshot.turn, history: history.current, finalStats: snapshot.stats }} blue="玩家" red={config.bot.info.name} preset={config.preset} cosmetics={cosmetics} /></> :
    <div className="game-layout"><section className="panel battle-panel">
      <div className="battle-title"><span className="blue">玩家指挥部</span><b className="mono">T{snapshot.turn} / {initial.maxTurns} · #{config.seed}</b><span className="red">{config.bot.info.name}</span></div>
      <div className="battle-stage"><SpaceCanvas key={round} {...cosmetics} snapshot={snapshot} preset={config.preset} turnMs={auto ? 1000 / speed : 300}
        selected={selected} orders={orders} sendRatio={ratio} onSelect={winner === null ? select : undefined} onSend={send} />
      {winner !== null && showResult && <div className="result-overlay"><div className="panel"><p className="eyebrow">MISSION REPORT / T{snapshot.turn}</p><h2>{resultName(winner)}</h2>
        {reward && <><p className="blue">+{reward.xpGained} XP</p>{reward.newlyUnlocked.map(a => <p key={a.id}>{a.icon} {a.name}</p>)}</>}
        <div className="controls"><button className="primary" onClick={() => setReplay(true)}>查看回放</button>{!opponent && <button onClick={() => begin(config)}>再战</button>}<button onClick={() => setShowResult(false)}>关闭</button></div>
        {currentReplay && <div className="controls" style={{ marginTop: '.5rem' }}>
          <button onClick={handleSaveReplay}>{savedMsg ? '✓ 已保存录像' : `💾 保存录像 (${replayKb} KB)`}</button>
          <button onClick={() => downloadReplayJson(currentReplay)}>📤 导出 .json</button>
        </div>}
      </div></div>}</div>
      <div className="transport controls"><div className="segmented" aria-label="出兵比例">{ratios.map((r, i) => <button key={r} aria-pressed={ratio === r} onClick={() => setRatio(r)}>{r * 100}% <kbd>{i + 1}</kbd></button>)}</div>
        <button className="primary" disabled={winner !== null} onClick={step}>下一回合 <kbd>Space</kbd></button>
        <button aria-pressed={auto} disabled={winner !== null} onClick={() => setAuto(a => !a)}>{auto ? 'Ⅱ 停止实时' : '▶ 实时推进'}</button>
        <label>回合/秒<select value={speed} onChange={e => setSpeed(Number(e.target.value))}>{[0.8, 1.2, 2].map(v => <option key={v} value={v}>{v.toFixed(1)}</option>)}</select></label></div>
    </section><aside className="panel readout"><p className="eyebrow">TACTICAL FEED / 战况</p>
      <div className="battle-metrics"><b className="blue">{snapshot.stats.p1Ships} 舰 · +{snapshot.stats.p1Growth}</b><b className="red">{snapshot.stats.p2Ships} 舰 · +{snapshot.stats.p2Growth}</b></div>
      <p className="hint">点击或 Shift 多选，空白处拖框；点击敌星、右击任意目标或拖线下令。Esc 清除选择和指令。</p>
      <p className="mono">已选 {selected.size} · 已排队 {orders.length}</p>
      {currentReplay && <div className="controls">
        <button onClick={handleSaveReplay}>{savedMsg ? '✓ 已保存' : `💾 保存录像 (${replayKb} KB)`}</button>
        <button onClick={() => downloadReplayJson(currentReplay)}>📤 导出 .json</button>
      </div>}
      {winner !== null && !showResult && <button onClick={() => setShowResult(true)}>查看战果</button>}
      <ol className="ticker" aria-label="战况播报">{log.length ? log.map(e => <li key={e.id}>{e.text}</li>) : <li>等待舰队指令。</li>}</ol>
    </aside></div>}
  </>;
}

export interface HallEntry { nickname: string; botId: string; turns: number; score: number }
const hallKey = 'planet_wars_hall_ui_v1';
export function loadHall(): HallEntry[] {
  try { const data: unknown = JSON.parse(localStorage.getItem(hallKey) ?? '[]'); return Array.isArray(data) ? data : []; } catch { return []; }
}
function saveHallEntry(entry: HallEntry) {
  try { localStorage.setItem(hallKey, JSON.stringify([...loadHall(), entry].sort((a, b) => b.score - a.score).slice(0, 30))); } catch { /* Storage unavailable. */ }
}