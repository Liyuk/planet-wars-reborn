import { Modal } from './Modal';
import { useI18n } from '../utils/i18n';

interface OnboardingModalProps {
  onClose: () => void;
  onStartMode: (tab: 'play' | 'roguelike' | 'spectate') => void;
}

export function OnboardingModal({ onClose, onStartMode }: OnboardingModalProps) {
  const { t } = useI18n();

  return (
    <Modal title={t('新手引导 · 30 秒上手 Planet Wars', 'Commander Guide · 30-Second Briefing')} onClose={onClose}>
      <div style={{ display: 'grid', gap: '.85rem' }}>
        <section
          style={{
            padding: '.85rem 1rem',
            background: '#0a1324',
            border: '1px solid var(--line)',
            borderRadius: 10,
          }}
        >
          <h3 style={{ margin: '0 0 .45rem', fontSize: '1rem', color: 'var(--blue)' }}>
            {t('① 30 秒极速上手', '1. 30-Second Quick Rules')}
          </h3>
          <p style={{ margin: 0, lineHeight: 1.55 }}>
            {t(
              '占领高产星扩兵 → 派遣舰队抢占战略要点 → 灭光敌军或 200 回合总兵力领先获胜。',
              'Capture high-growth planets to build fleets → seize key choke points → eliminate all enemy ships or lead in total ships at Turn 200.',
            )}
          </p>
        </section>

        <section
          style={{
            padding: '.85rem 1rem',
            background: '#0a1324',
            border: '1px solid var(--line)',
            borderRadius: 10,
          }}
        >
          <h3 style={{ margin: '0 0 .45rem', fontSize: '1rem', color: 'var(--blue)' }}>
            {t('② 操作指南（PC & 移动端）', '2. Controls (PC & Mobile)')}
          </h3>
          <ul className="rules" style={{ margin: 0, lineHeight: 1.55 }}>
            <li>
              {t('点击 / ', 'Click / ')}
              <kbd>Shift</kbd>
              {t(
                ' 多选 / 拖拽框选己方星球，点击 / 右键 / 拖拽目标星球出兵',
                ' multi-select / drag-box owned planets, then click / right-click / drag to a target planet to launch fleets',
              )}
            </li>
            <li>
              <kbd>1</kbd>–<kbd>4</kbd>
              {t(' 切换 25% / 50% / 75% / 100% 比例，', ' switch 25% / 50% / 75% / 100% send ratio, ')}
              <kbd>Space</kbd>
              {t(' 推进回合，', ' advance turn, ')}
              <kbd>Esc</kbd>
              {t(' 清空，滚轮缩放 / 右键拖拽平移', ' clear selection, scroll to zoom / right-drag to pan')}
            </li>
            <li>
              {t(
                '移动端直接单指点选、拖拽发兵或框选',
                'On mobile, tap to select, drag to send fleets or box-select',
              )}
            </li>
          </ul>
        </section>

        <section
          style={{
            padding: '.85rem 1rem',
            background: '#0a1324',
            border: '1px solid var(--line)',
            borderRadius: 10,
          }}
        >
          <h3 style={{ margin: '0 0 .6rem', fontSize: '1rem', color: 'var(--blue)' }}>
            {t('③ 立刻爽一把', '3. Jump Right In')}
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '.6rem' }}>
            <button
              type="button"
              className="primary"
              style={{ padding: '.75rem .9rem', fontWeight: 600 }}
              onClick={() => onStartMode('play')}
            >
              {t('🚀 立刻爽一把：人机对战', '🚀 Quick Play vs AI')}
            </button>
            <button
              type="button"
              style={{ padding: '.75rem .9rem', fontWeight: 600 }}
              onClick={() => onStartMode('roguelike')}
            >
              {t('⚔️ 挑战 35 层星海肉鸽', '⚔️ 35-Floor Roguelike Spire')}
            </button>
            <button
              type="button"
              style={{ padding: '.75rem .9rem', fontWeight: 600 }}
              onClick={() => onStartMode('spectate')}
            >
              {t('◎ 看 AI 赛博斗蛐蛐', '◎ Watch AI vs AI')}
            </button>
          </div>
        </section>
      </div>
    </Modal>
  );
}
