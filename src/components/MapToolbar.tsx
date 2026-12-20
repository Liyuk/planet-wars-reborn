import { useI18n } from '../utils/i18n';

export type RenderMode = '2d' | '3d';

export interface MapToolbarProps {
  zoom: number;
  isPanned: boolean;
  panMode: boolean;
  orbitMode?: boolean;
  renderMode: RenderMode;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  onTogglePan: () => void;
  onToggleOrbit?: () => void;
  onToggleRenderMode?: () => void;
}

export function MapToolbar({
  zoom,
  isPanned,
  panMode,
  orbitMode,
  renderMode,
  onZoomIn,
  onZoomOut,
  onReset,
  onTogglePan,
  onToggleOrbit,
  onToggleRenderMode,
}: MapToolbarProps) {
  const { t } = useI18n();
  const drifted = isPanned || Math.abs(zoom - 1) > 0.02;
  return (
    <div className="camera-reset" style={{ display: 'flex', gap: 4, alignItems: 'center', width: 'max-content' }}>
      <button type="button" onClick={onZoomOut} aria-label={t('缩小', 'Zoom out')}>−</button>
      <span className="mono" style={{ minWidth: 42, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
      <button type="button" onClick={onZoomIn} aria-label={t('放大', 'Zoom in')}>+</button>
      <button
        type="button"
        aria-pressed={drifted}
        className={drifted ? 'primary' : undefined}
        onClick={onReset}
      >
        {t('复位', 'Reset')}
      </button>
      <button type="button" aria-pressed={panMode} onClick={onTogglePan}>
        {panMode ? t('平移中', 'Panning') : t('平移', 'Pan')}
      </button>
      {renderMode === '3d' && onToggleOrbit && (
        <button type="button" aria-pressed={Boolean(orbitMode)} onClick={onToggleOrbit}>
          {t('🔄 旋转', '🔄 Orbit')}
        </button>
      )}
      {onToggleRenderMode && (
        <button type="button" aria-pressed={renderMode === '3d'} onClick={onToggleRenderMode}>
          {renderMode === '3d' ? '3D' : '2D'}
        </button>
      )}
    </div>
  );
}
