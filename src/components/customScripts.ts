import { loadUserProfile } from '../core/auth';
import { getBotById } from '../core/bots';
import { createStrategyBot, normalizeStrategyConfig, type StrategyConfig } from '../core/customBot';
import type { Bot } from '../core/types';
import { fetchScripts } from '../utils/workerApi';
import { createIsolatedBot } from './isolatedBot';

export interface CustomScriptOption {
  id: string;
  label: string;
  kind: 'draft' | 'cloud';
  mode: 'js' | 'config';
  code?: string;
  strategyConfig?: StrategyConfig;
  authorName?: string;
}

const DRAFT_KEY = 'planet_wars_workshop_draft_v1';

export async function loadCustomScriptOptions(): Promise<CustomScriptOption[]> {
  const options: CustomScriptOption[] = [];

  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const draft: unknown = JSON.parse(raw);
      if (draft && typeof draft === 'object') {
        const d = draft as {
          name?: unknown;
          mode?: unknown;
          code?: unknown;
          config?: unknown;
        };
        const draftName = typeof d.name === 'string' && d.name.trim() ? d.name.trim() : '未命名';
        options.push({
          id: 'custom:draft',
          label: `🛠️ 工坊草稿: ${draftName}`,
          kind: 'draft',
          mode: d.mode === 'js' ? 'js' : 'config',
          code: typeof d.code === 'string' ? d.code : undefined,
          strategyConfig:
            d.config && typeof d.config === 'object' ? (d.config as StrategyConfig) : undefined,
        });
      }
    }
  } catch {
    // Storage unavailable or invalid JSON.
  }

  try {
    const user = loadUserProfile();
    if (user) {
      const scripts = await fetchScripts();
      for (const s of scripts) {
        if (s.userId !== user.userId) continue;
        options.push({
          id: `custom:${s.id}`,
          label: s.name,
          kind: 'cloud',
          mode: s.mode === 'js' ? 'js' : 'config',
          code: s.code,
          strategyConfig: s.strategyConfig,
          authorName: s.authorName,
        });
      }
    }
  } catch {
    // Ignore fetch errors.
  }

  return options;
}

export async function resolveBotOrScript(
  id: string,
  options: readonly CustomScriptOption[]
): Promise<Bot> {
  const opt = options.find((o) => o.id === id);
  if (opt) {
    if (opt.mode === 'js') {
      return createIsolatedBot(opt.id, opt.label, opt.code ?? '');
    }
    return createStrategyBot(
      opt.id,
      opt.label,
      normalizeStrategyConfig(opt.strategyConfig ?? {})
    );
  }
  return getBotById(id);
}
