import type { TurnSnapshot, TurnStats } from '../core/types';

function Plot({ history, cursor, title, blue, red }: { history: readonly TurnSnapshot[]; cursor: number; title: string; blue: keyof TurnStats; red: keyof TurnStats }) {
  const past = history.slice(0, cursor + 1);
  const end = past.at(-1);
  const max = past.reduce((n, f) => Math.max(n, f.stats[blue], f.stats[red]), 1);
  const lastTurn = Math.max(1, history.at(-1)?.turn ?? 1);
  const x = (turn: number) => 8 + turn / lastTurn * 264;
  const y = (value: number) => 66 - value / max * 54;
  const points = (key: keyof TurnStats) => past.map(p => `${x(p.turn)},${y(p.stats[key])}`).join(' ');
  return <figure><figcaption>{title} <span className="mono"><b className="blue">{end?.stats[blue] ?? 0}</b> / <b className="red">{end?.stats[red] ?? 0}</b></span></figcaption>
    <svg viewBox="0 0 280 74" role="img" aria-label={`${title}，蓝方 ${end?.stats[blue] ?? 0}，红方 ${end?.stats[red] ?? 0}`}>
      <path d="M8 12H272M8 39H272M8 66H272" className="chart-grid" />
      <polyline points={points(blue)} className="chart-line blue" /><polyline points={points(red)} className="chart-line red" />
      {end && <><circle cx={x(end.turn)} cy={y(end.stats[blue])} r="2.7" className="blue" /><circle cx={x(end.turn)} cy={y(end.stats[red])} r="2.7" className="red" /></>}
    </svg></figure>;
}

export function StatsChart({ history, cursor }: { history: readonly TurnSnapshot[]; cursor: number }) {
  return <div className="charts"><Plot history={history} cursor={cursor} title="舰船总数" blue="p1Ships" red="p2Ships" />
    <Plot history={history} cursor={cursor} title="总产能 / 回合" blue="p1Growth" red="p2Growth" /></div>;
}