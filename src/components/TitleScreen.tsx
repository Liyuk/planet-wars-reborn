import { useMemo, useState } from 'react';
import { createInitialState, createSnapshot } from '../core/engine';
import type { ThemeId } from '../core/progression';
import { useI18n } from '../utils/i18n';
import type { Cosmetics } from './Replay';
import { SpaceCanvas } from './SpaceCanvas';
import { makeMap } from './gameSetup';
import { type RenderMode } from './MapToolbar';

const RENDER_MODE_KEY = 'pw_render_mode_v1';

type TitleTab =
  | 'play'
  | 'roguelike'
  | 'coop'
  | 'spectate'
  | 'friend-room'
  | 'challenge'
  | 'workshop'
  | 'star-arena'
  | 'arena'
  | 'leaderboard'
  | 'profile';

interface TitleScreenProps {
  cosmetics: Cosmetics;
  rankTitle: string;
  rankColor: string;
  xp: number;
  muted: boolean;
  nickname: string | null;
  onNavigate: (tab: TitleTab) => void;
  onToggleSfx: () => void;
  onToggleLang: () => void;
  onLogin: () => void;
}

function readRenderMode(): RenderMode {
  try {
    const saved = localStorage.getItem(RENDER_MODE_KEY);
    if (saved === '2d' || saved === '3d') return saved;
  } catch {
    // Storage unavailable.
  }
  return '3d';
}

export function TitleScreen({
  cosmetics,
  rankTitle,
  rankColor,
  xp,
  muted,
  nickname,
  onNavigate,
  onToggleSfx,
  onToggleLang,
  onLogin,
}: TitleScreenProps) {
  const { t } = useI18n();
  const [renderMode, setRenderMode] = useState<RenderMode>(readRenderMode);
  const snapshot = useMemo(() => createSnapshot(createInitialState(makeMap('twin-bridges', 2010))), []);

  const toggleRenderMode = () => {
    const next: RenderMode = renderMode === '3d' ? '2d' : '3d';
    try {
      localStorage.setItem(RENDER_MODE_KEY, next);
    } catch {
      // Storage unavailable.
    }
    setRenderMode(next);
  };

  return (
    <div className="title-screen">
      <div className="title-bg">
        <SpaceCanvas
          key={renderMode}
          snapshot={snapshot}
          themeId={cosmetics.themeId as ThemeId}
          fleetSkinId={cosmetics.fleetSkinId}
          planetSkinId={cosmetics.planetSkinId}
          playerColor={cosmetics.playerColor}
          backdropId={cosmetics.backdropId}
          preset="twin-bridges"
          seed={2010}
          animate={false}
        />
      </div>
      <div className="title-vignette" />
      <div className="title-map-toolbar-slot">
        <button
          type="button"
          className="hud-icon"
          aria-pressed={renderMode === '3d'}
          onClick={toggleRenderMode}
          title={t('切换 2D / 3D 星图渲染', 'Toggle 2D / 3D star map')}
        >
          {renderMode === '3d' ? '3D' : '2D'}
        </button>
      </div>
      <header className="title-hud">
        <button className="title-rank" type="button" style={{ color: rankColor }} onClick={() => onNavigate('profile')}>
          🎖️ {rankTitle} <b className="mono">{xp} XP</b>
        </button>
        <div className="title-hud-actions">
          <button className="hud-icon" type="button" aria-pressed={muted} onClick={onToggleSfx}>
            {muted ? t('音效关', 'SFX Off') : t('音效开', 'SFX On')}
          </button>
          <button className="hud-icon" type="button" onClick={onToggleLang}>{t('中 / EN', '中 / EN')}</button>
          <button className="hud-icon" type="button" onClick={onLogin}>
            {nickname ?? t('登录', 'Login')}
          </button>
        </div>
      </header>
      <div className="title-center">
        <p className="eyebrow">PLANET WARS REBORN</p>
        <h1>PLANET WARS</h1>
        <p className="title-sub">{t('2010 Google AI Challenge 重构版', '2010 Google AI Challenge Remake')}</p>
        <div className="title-actions">
          <button className="primary title-cta" type="button" onClick={() => onNavigate('roguelike')}>
            {t('⚔️ 星海肉鸽 · 35 层爬塔', '⚔️ Cosmic Spire · 35F')}
          </button>
          <button className="title-cta" type="button" onClick={() => onNavigate('play')}>
            {t('🚀 快速对战 · 1v1 / 2v2', '🚀 Quick Play · 1v1 / 2v2')}
          </button>
          <button className="title-cta" type="button" onClick={() => onNavigate('star-arena')}>
            {t('🏟️ 竞技场 & 好友联机', '🏟️ Arena & Friends')}
          </button>
          <div className="title-quick">
            <button type="button" onClick={() => onNavigate('coop')}>{t('2v2 合作', '2v2 Co-op')}</button>
            <button type="button" onClick={() => onNavigate('spectate')}>{t('观战', 'Watch')}</button>
            <button type="button" onClick={() => onNavigate('friend-room')}>{t('好友房间', 'Friend Room')}</button>
            <button type="button" onClick={() => onNavigate('challenge')}>{t('自定义挑战', 'Challenge')}</button>
            <button type="button" onClick={() => onNavigate('workshop')}>{t('脚本工坊', 'Workshop')}</button>
          </div>
        </div>
      </div>
      <p className="title-watch">2010 GOOGLE AI CHALLENGE · PLANET WARS</p>
    </div>
  );
}
