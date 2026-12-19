import { useEffect, useState } from 'react';
import type { MatchResult } from '../core/engine';
import type { FleetSkinId, PlanetSkinId, ThemeId } from '../core/progression';
import type { TurnSnapshot } from '../core/types';
import { encodeShareReplayHash, type CompactReplay } from '../core/replay';
import type { HazardMode, SpireTopology } from '../core/roguelike';
import type { Preset } from './gameSetup';
import { useI18n } from '../utils/i18n';
import { outcomeLabel } from './Controls';
import { SpaceCanvas } from './SpaceCanvas';
import { StatsChart } from './StatsChart';
import { WinRateBar } from './WinRateBar';

export interface Cosmetics {
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  planetSkinId?: PlanetSkinId;
  seed?: number;
  playerColor?: number;
  backdropId?: string;
}

export interface ReplayTelemetry {
  blueMs: number;
  redMs: number;
  blueAvgMs?: number;
  redAvgMs?: number;
  blueOrders: number;
  redOrders: number;
  ticker: readonly { id: number; text: string }[];
}

export interface ReplayProps {
  match?: MatchResult;
  snapshots?: readonly TurnSnapshot[];
  maxTurns?: number;
  blue: string;
  red: string;
  preset: Preset;
  cosmetics: Cosmetics;
  topology?: SpireTopology;
  heatmaps?: readonly Readonly<Record<number, number>>[];
  replaySeed?: number;
  hazardMode?: HazardMode;
  turnOrders?: CompactReplay['orders'];
  isLive?: boolean;
  isComplete?: boolean;
  autoStart?: boolean;
  onStepForward?: () => void;
  onFastForward?: () => void;
  telemetry?: ReplayTelemetry;
}

export function Replay({
  match,
  snapshots,
  maxTurns,
  blue,
  red,
  preset,
  cosmetics,
  topology,
  heatmaps,
  replaySeed,
  hazardMode,
  turnOrders,
  isLive = false,
  isComplete,
  autoStart = false,
  onStepForward,
  onFastForward,
  telemetry,
}: ReplayProps) {
  const { t } = useI18n();
  const frames = snapshots ?? match?.history ?? [];
  const end = Math.max(0, frames.length - 1);
  const complete = isComplete ?? !isLive;
  const totalTurns = maxTurns ?? match?.turns ?? frames[end]?.turn ?? 0;

  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(autoStart);
  const [animated, setAnimated] = useState(autoStart);
  const [speed, setSpeed] = useState(1);
  const [jumpToEnd, setJumpToEnd] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(() => Boolean(heatmaps && heatmaps.length > 0));
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const safeCursor = Math.min(cursor, end);
  const snapshot = frames[safeCursor];
  const canAdvanceFrontier = isLive && !complete && Boolean(onStepForward);
  const active = playing && (safeCursor < end || canAdvanceFrontier);
  const turnMs = (isLive ? 1000 : 340) / speed;

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (safeCursor < end) {
        setCursor(Math.min(safeCursor + 1, end));
      } else if (canAdvanceFrontier) {
        onStepForward?.();
        setCursor(end + 1);
      }
    }, turnMs);
    return () => window.clearInterval(timer);
  }, [active, canAdvanceFrontier, end, onStepForward, safeCursor, turnMs]);

  useEffect(() => {
    if (jumpToEnd && complete) {
      setCursor(end);
      setJumpToEnd(false);
    }
  }, [complete, end, jumpToEnd]);

  if (!snapshot) return null;

  const seek = (turn: number) => {
    setPlaying(false);
    setAnimated(false);
    setCursor(Math.max(0, Math.min(turn, end)));
  };

  const handleTogglePlay = () => {
    if (active) {
      setPlaying(false);
      setAnimated(false);
    } else {
      if (safeCursor >= end && complete) setCursor(0);
      setAnimated(true);
      setPlaying(true);
    }
  };

  const handleStepNext = () => {
    if (safeCursor < end) {
      seek(safeCursor + 1);
    } else if (canAdvanceFrontier) {
      setPlaying(false);
      setAnimated(true);
      onStepForward?.();
      setCursor(end + 1);
    }
  };

  const handleFastForward = () => {
    if (!onFastForward) return;
    setPlaying(false);
    setAnimated(false);
    setJumpToEnd(true);
    onFastForward();
  };

  const handleCopyShareLink = async () => {
    const seed = replaySeed ?? cosmetics.seed ?? 1;
    const hash = encodeShareReplayHash({
      v: 1,
      blue,
      red,
      preset,
      seed,
      hazardMode,
      maxTurns: totalTurns,
      winner: frames[end]?.winner ?? undefined,
      totalTurns: frames[end]?.turn,
      orders: turnOrders,
    });
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(url);
      setShareNotice(t('✓ 战报链接已复制！', '✓ Replay link copied!'));
    } catch {
      setShareNotice(t('复制受限，请复制地址栏链接', 'Clipboard unavailable'));
    }
    window.setTimeout(() => setShareNotice(null), 2600);
  };

  const handleExportJson = () => {
    const seed = replaySeed ?? cosmetics.seed ?? 1;
    const payload = {
      version: 1,
      blue,
      red,
      preset,
      seed,
      hazardMode: hazardMode ?? 'none',
      totalTurns: frames[end]?.turn ?? 0,
      winner: frames[end]?.winner ?? null,
      orders: turnOrders ?? [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `planet-wars-replay-${preset}-T${payload.totalTurns}.json`;
    a.click();
    URL.revokeObjectURL(href);
  };

  return (
    <div className="game-layout">
      <section className="panel battle-panel">
        <div className="battle-title">
          <span className="blue">{blue}</span>
          <span className="eyebrow">{isLive ? (complete ? t('LIVE · 已终局', 'LIVE · Finished') : t('LIVE · 实时演算', 'LIVE · Simulating')) : 'VS'}</span>
          <span className="red">{red}</span>
        </div>
        {topology?.kingOfTheHill && (
          <div className="wonder-banner" aria-label={t('占点夺旗比分', 'King of the Hill Score')}>
            <span className="eyebrow">🚩 KING OF THE HILL</span>
            <span className="wonder-pill blue mono">
              {t('蓝方', 'Blue')} {topology.kingOfTheHill.p1Score} / {topology.kingOfTheHill.targetScore}
            </span>
            <span className="wonder-pill red mono">
              {t('红方', 'Red')} {topology.kingOfTheHill.p2Score} / {topology.kingOfTheHill.targetScore}
            </span>
          </div>
        )}
        <SpaceCanvas
          {...cosmetics}
          snapshot={snapshot}
          preset={preset}
          topology={topology}
          planetHeatmap={showHeatmap && heatmaps ? heatmaps[safeCursor] : undefined}
          animate={animated}
          turnMs={turnMs}
        />
        <div className="transport">
          <label className="scrubber">
            <span>
              {t('回放进度', 'Replay')} · <b className="mono">{snapshot.turn} / {totalTurns}</b>
              {isLive && !complete && <span className="mono hint"> · {t(`已演算 ${end} 回合`, `${end} turns computed`)}</span>}
            </span>
            <input
              type="range"
              min="0"
              max={end}
              value={safeCursor}
              onChange={(e) => seek(Number(e.target.value))}
            />
          </label>
          <div className="controls">
            <button onClick={() => seek(safeCursor - 1)} disabled={safeCursor === 0}>
              {t('‹ 上一回合', '‹ Prev')}
            </button>
            <button className="primary" onClick={handleTogglePlay}>
              {active ? t('Ⅱ 暂停', 'Ⅱ Pause') : t('▶ 播放', '▶ Play')}
            </button>
            <button onClick={handleStepNext} disabled={safeCursor >= end && !canAdvanceFrontier}>
              {t('下一回合 ›', 'Next ›')}
            </button>
            <label>
              {t('速度', 'Speed')}
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {[0.5, 1, 2, 4, 8].map((v) => (
                  <option key={v} value={v}>
                    {v}×
                  </option>
                ))}
              </select>
            </label>
            {isLive && !complete && onFastForward && (
              <button onClick={handleFastForward}>{t('⚡ 一键快进至终局', '⚡ Fast Forward to End')}</button>
            )}
            {heatmaps && heatmaps.length > 0 && (
              <button type="button" aria-pressed={showHeatmap} onClick={() => setShowHeatmap((v) => !v)}>
                {t('🔥 思考热力图', '🔥 Decision Heatmap')}
              </button>
            )}
            <button type="button" onClick={() => void handleCopyShareLink()}>
              {t('🔗 复制战报链接', '🔗 Share Link')}
            </button>
            <button type="button" onClick={handleExportJson}>
              {t('📥 导出录像 JSON', '📥 Export JSON')}
            </button>
            {shareNotice && <span className="hint blue">{shareNotice}</span>}
          </div>
        </div>
      </section>
      <aside className="panel readout">
        <p className="eyebrow">TELEMETRY / {t('交战遥测', 'COMBAT TELEMETRY')}</p>
        <h3>{outcomeLabel(snapshot.winner, t)}</h3>
        <WinRateBar
          p1Label={blue}
          p2Label={red}
          p1Ships={snapshot.stats.p1Ships}
          p2Ships={snapshot.stats.p2Ships}
          p1Growth={snapshot.stats.p1Growth}
          p2Growth={snapshot.stats.p2Growth}
          turn={snapshot.turn}
          maxTurns={totalTurns}
          winner={snapshot.winner}
        />
        {telemetry && (
          <>
            <div className="battle-metrics">
              <span className="blue">{t('蓝方', 'Blue')} {telemetry.blueMs.toFixed(2)} ms/{t('回合', 'turn')}</span>
              <span className="red">{t('红方', 'Red')} {telemetry.redMs.toFixed(2)} ms/{t('回合', 'turn')}</span>
            </div>
            <div className="mono hint" style={{ fontSize: '.76rem' }}>
              {t('本回合指令:', 'Orders:')} <b className="blue">{telemetry.blueOrders}</b> vs <b className="red">{telemetry.redOrders}</b>
              {telemetry.blueAvgMs !== undefined && telemetry.redAvgMs !== undefined && (
                <> · {t('均值', 'Avg')} {telemetry.blueAvgMs.toFixed(2)} / {telemetry.redAvgMs.toFixed(2)} ms</>
              )}
            </div>
          </>
        )}
        <StatsChart history={frames} cursor={safeCursor} />
        {telemetry && (
          <ol className="ticker" aria-label={t('实时战况播报', 'Live Battle Ticker')}>
            {telemetry.ticker.length > 0 ? (
              telemetry.ticker.map((entry) => <li key={entry.id}>{entry.text}</li>)
            ) : (
              <li>{t('等待首回合演算…', 'Awaiting first turn…')}</li>
            )}
          </ol>
        )}
      </aside>
    </div>
  );
}
