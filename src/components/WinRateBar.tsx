import { useI18n } from '../utils/i18n';

export interface WinRateParams {
  p1Ships: number;
  p2Ships: number;
  p1Growth: number;
  p2Growth: number;
  turn: number;
  maxTurns: number;
  winner?: 1 | 2 | 'draw' | null;
}

export interface WinRateBarProps extends WinRateParams {
  p1Label: string;
  p2Label: string;
}

export function computeWinProbability({
  p1Ships,
  p2Ships,
  p1Growth,
  p2Growth,
  turn,
  maxTurns,
  winner,
}: WinRateParams): { p1Pct: number; p2Pct: number } {
  if (winner === 1) return { p1Pct: 100, p2Pct: 0 };
  if (winner === 2) return { p1Pct: 0, p2Pct: 100 };
  if (winner === 'draw') return { p1Pct: 50, p2Pct: 50 };

  const horizon = Math.min(Math.max(0, maxTurns - turn), 35);
  const power1 = p1Ships + p1Growth * horizon * 1.15;
  const power2 = p2Ships + p2Growth * horizon * 1.15;
  const diff = (power1 - power2) / Math.max(40, power1 + power2);
  const p1Pct = Math.round(Math.max(1, Math.min(99, 100 / (1 + Math.exp(-diff * 6.5)))));
  const p2Pct = 100 - p1Pct;
  return { p1Pct, p2Pct };
}

export function WinRateBar({
  p1Label,
  p2Label,
  p1Ships,
  p2Ships,
  p1Growth,
  p2Growth,
  turn,
  maxTurns,
  winner,
}: WinRateBarProps) {
  const { t } = useI18n();
  const { p1Pct, p2Pct } = computeWinProbability({
    p1Ships,
    p2Ships,
    p1Growth,
    p2Growth,
    turn,
    maxTurns,
    winner,
  });

  return (
    <div
      className="winrate-bar"
      role="region"
      aria-label={t(
        `胜率评估：${p1Label} ${p1Pct}% vs ${p2Label} ${p2Pct}%`,
        `Win Probability: ${p1Label} ${p1Pct}% vs ${p2Label} ${p2Pct}%`
      )}
    >
      <div className="winrate-bar-head">
        <span className="winrate-side blue">
          <span className="winrate-label" title={p1Label}>
            {p1Label}
          </span>
          <b className="winrate-pct">{p1Pct}%</b>
        </span>
        <span className="winrate-title">{t('胜率', 'WIN RATE')}</span>
        <span className="winrate-side red">
          <b className="winrate-pct">{p2Pct}%</b>
          <span className="winrate-label" title={p2Label}>
            {p2Label}
          </span>
        </span>
      </div>
      <div className="winrate-bar-track" aria-hidden="true">
        <div className="winrate-bar-fill blue" style={{ width: `${p1Pct}%` }} />
        <div className="winrate-bar-fill red" style={{ width: `${p2Pct}%` }} />
        <div className="winrate-bar-tick" />
      </div>
    </div>
  );
}
