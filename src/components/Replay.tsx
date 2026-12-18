import { useEffect, useState } from 'react';
import type { MatchResult } from '../core/engine';
import type { FleetSkinId, ThemeId } from '../core/progression';
import type { Preset } from './gameSetup';
import { outcomeLabel } from './Controls';
import { SpaceCanvas } from './SpaceCanvas';
import { StatsChart } from './StatsChart';

export interface Cosmetics { themeId: ThemeId; fleetSkinId: FleetSkinId }
export function Replay({ match, blue, red, preset, cosmetics }: { match: MatchResult; blue: string; red: string; preset: Preset; cosmetics: Cosmetics }) {
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [animated, setAnimated] = useState(false);
  const [speed, setSpeed] = useState(1);
  const end = match.history.length - 1;
  const snapshot = match.history[cursor];
  const active = playing && cursor < end;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setCursor(i => Math.min(i + 1, end)), 340 / speed);
    return () => window.clearInterval(timer);
  }, [active, end, speed]);
  const seek = (turn: number) => { setPlaying(false); setAnimated(false); setCursor(Math.max(0, Math.min(turn, end))); };
  return <div className="game-layout">
    <section className="panel battle-panel">
      <div className="battle-title"><span className="blue">{blue}</span><span className="eyebrow">VS</span><span className="red">{red}</span></div>
      <SpaceCanvas {...cosmetics} snapshot={snapshot} preset={preset} animate={animated} turnMs={340 / speed} />
      <div className="transport">
        <label className="scrubber"><span>回放进度 · <b className="mono">{snapshot.turn} / {match.turns}</b></span>
          <input type="range" min="0" max={end} value={cursor} onChange={e => seek(Number(e.target.value))} /></label>
        <div className="controls"><button onClick={() => seek(cursor - 1)} disabled={!cursor}>‹ 上一回合</button>
          <button className="primary" onClick={() => { if (active) { setPlaying(false); setAnimated(false); } else { if (cursor === end) setCursor(0); setAnimated(true); setPlaying(true); } }}>{active ? 'Ⅱ 暂停' : '▶ 播放'}</button>
          <button onClick={() => seek(cursor + 1)} disabled={cursor === end}>下一回合 ›</button>
          <label>速度<select value={speed} onChange={e => setSpeed(Number(e.target.value))}>{[0.5, 1, 2, 4, 8].map(v => <option key={v} value={v}>{v}×</option>)}</select></label></div>
      </div>
    </section>
    <aside className="panel readout"><p className="eyebrow">TELEMETRY / 交战遥测</p><h3>{outcomeLabel(snapshot.winner)}</h3><StatsChart history={match.history} cursor={cursor} /></aside>
  </div>;
}