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

function scriptFingerprint(
  mode: 'js' | 'config',
  name: string,
  code?: string,
  strategyConfig?: StrategyConfig
): string {
  const payload =
    mode === 'js'
      ? (code ?? '').trim()
      : JSON.stringify(normalizeStrategyConfig(strategyConfig ?? {}));
  return `${mode}|${name.trim()}|${payload}`;
}

export async function loadCustomScriptOptions(): Promise<CustomScriptOption[]> {
  let draftOpt: CustomScriptOption | null = null;
  let draftFp: string | null = null;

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
        const draftMode = d.mode === 'js' ? 'js' : 'config';
        const draftCode = typeof d.code === 'string' ? d.code : undefined;
        const draftConfig =
          d.config && typeof d.config === 'object' ? (d.config as StrategyConfig) : undefined;
        draftOpt = {
          id: 'custom:draft',
          label: `🛠️ 工坊草稿: ${draftName}`,
          kind: 'draft',
          mode: draftMode,
          code: draftCode,
          strategyConfig: draftConfig,
        };
        draftFp = scriptFingerprint(draftMode, draftName, draftCode, draftConfig);
      }
    }
  } catch {
    // Storage unavailable or invalid JSON.
  }

  const cloudOpts: CustomScriptOption[] = [];
  const cloudFps = new Set<string>();
  try {
    const user = loadUserProfile();
    if (user) {
      const scripts = await fetchScripts();
      for (const s of scripts) {
        if (s.userId !== user.userId) continue;
        const mode = s.mode === 'js' ? 'js' : 'config';
        const fp = scriptFingerprint(mode, s.name, s.code, s.strategyConfig);
        if (cloudFps.has(fp)) continue;
        cloudFps.add(fp);
        cloudOpts.push({
          id: `custom:${s.id}`,
          label: s.name,
          kind: 'cloud',
          mode,
          code: s.code,
          strategyConfig: s.strategyConfig,
          authorName: s.authorName,
        });
      }
    }
  } catch {
    // Ignore fetch errors.
  }

  const options: CustomScriptOption[] = [];
  if (draftOpt && (!draftFp || !cloudFps.has(draftFp))) {
    options.push(draftOpt);
  }
  options.push(...cloudOpts);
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
