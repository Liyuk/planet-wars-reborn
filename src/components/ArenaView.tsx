import { useEffect, useRef, useState } from 'react';
import { simulateMatch } from '../core/engine';
import { recordArenaRun, type ProgressionUpdateResult } from '../core/progression';
import { ALL_BOTS, makeMap, type SpectateConfig } from './gameSetup';

interface Tally { wins: number; draws: number; games: number }
const seeds = [2010, 7331, 49157];
const n = ALL_BOTS.length;

export function ArenaView({ onSpectate, onProgress }: { onSpectate: (config: SpectateConfig) => void; onProgress: (result: ProgressionUpdateResult) => void }) {
  const [completed, setCompleted] = useState(0);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ elo: number[]; matrix: Tally[][] }>();
  const [error, setError] = useState('');
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const total = n * (n - 1) * seeds.length;
  async function run() {
    const controller = new AbortController(); job.current = controller;
    setCompleted(0); setRunning(true); setError('');
    const matrix = Array.from({ length: n }, () => Array.from({ length: n }, (): Tally => ({ wins: 0, draws: 0, games: 0 })));
    const elo = Array.from({ length: n }, () => 1200);
    let completed = 0;
    try {
      for (const seed of seeds) {
        const map = makeMap('random', seed);
        for (let blue = 0; blue < n; blue++) for (let red = 0; red < n; red++) {
          if (blue === red) continue;
          await new Promise<void>(resolve => window.setTimeout(resolve, 0));
          if (controller.signal.aborted) return;
          const { winner } = simulateMatch(map, ALL_BOTS[blue], ALL_BOTS[red], { recordHistory: false });
          const b = matrix[blue][red], r = matrix[red][blue];
          b.games++; r.games++;
          if (winner === 1) b.wins++; else if (winner === 2) r.wins++; else { b.draws++; r.draws++; }
          const expected = 1 / (1 + 10 ** ((elo[red] - elo[blue]) / 400));
          const adjustment = 24 * ((winner === 'draw' ? 0.5 : winner === 1 ? 1 : 0) - expected);
          elo[blue] += adjustment; elo[red] -= adjustment;
          setCompleted(++completed);
        }
      }
      setResult({ elo, matrix }); onProgress(recordArenaRun());
    } catch {
      setError('模拟中断，未记录本次成绩。');
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  }
  return <><section className="panel readout"><p className="eyebrow">OFFLINE BENCHMARK</p><h2>本地跑分赛</h2>
    <p className="hint">每对 AI 在三个固定种子上交换蓝红阵营，胜率计入半场平局。初始 Elo 1200，K=24。</p>
    <div className="controls"><button className="primary" disabled={running || n < 2} onClick={() => void run()}>运行循环赛</button>
      {running && <><progress value={completed} max={total} /><span className="mono">{completed} / {total}</span>
        <button onClick={() => { job.current?.abort(); setRunning(false); }}>取消</button></>}</div>
    {error && <p role="alert">{error}</p>}
  </section>{result && <div className="arena-grid"><section className="panel readout"><h3>Elo 排名</h3><table><thead><tr><th>指挥官</th><th>Elo</th></tr></thead><tbody>
    {ALL_BOTS.map((b, i) => ({ b, elo: result.elo[i] })).sort((a, b) => b.elo - a.elo).map(({ b, elo }) => <tr key={b.info.id}><td>{b.info.name}</td><td className="mono">{Math.round(elo)}</td></tr>)}
  </tbody></table></section><section className="panel readout"><h3>胜率矩阵</h3><p className="hint">行对列 · 点击格子观战首张星图</p><div className="table-scroll"><table className="matrix"><thead><tr><th>行 \ 列</th>{ALL_BOTS.map(b => <th key={b.info.id}>{b.info.name}</th>)}</tr></thead><tbody>
    {ALL_BOTS.map((blue, i) => <tr key={blue.info.id}><th>{blue.info.name}</th>{ALL_BOTS.map((red, j) => {
      const { wins, draws, games } = result.matrix[i][j];
      return <td key={red.info.id}>{games ? <button title={`${blue.info.name} vs ${red.info.name} · ${wins} 胜 ${draws} 平`} onClick={() => onSpectate({ blueId: blue.info.id, redId: red.info.id, preset: 'random', seed: seeds[0] })}>{Math.round(100 * (wins + draws * 0.5) / games)}%</button> : '—'}</td>;
    })}</tr>)}
  </tbody></table></div></section></div>}</>;
}