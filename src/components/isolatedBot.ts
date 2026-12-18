import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
import { validateCustomScript } from '../core/customBot';
import type { Bot, BotGameView, Order } from '../core/types';

// No host objects/functions enter the VM. Each turn starts with a fresh heap and
// has execution, memory and output limits, even when a script passes validation.
export async function createIsolatedBot(id: string, name: string, code: string): Promise<Bot> {
  const validation = validateCustomScript(code);
  if (!validation.ok) throw new Error(validation.error ?? '脚本校验失败');
  const quick = await getQuickJS();
  const userSource = `'use strict';\n${code}`;
  const runnerSource = `(() => {
    'use strict';
    const payload = JSON.parse(globalThis.__pw_raw);
    delete globalThis.__pw_raw;
    const view = payload.view;
    const distMatrix = payload.distMatrix;
    view.distance = (a, b) => {
      const row = distMatrix && distMatrix[a];
      const v = row ? row[b] : null;
      return typeof v === 'number' ? v : Infinity;
    };
    const result = typeof decideOrders === 'function' ? decideOrders(view) : [];
    return JSON.stringify(result);
  })()`;

  function execute(viewData?: string): string {
    const runtime = quick.newRuntime();
    runtime.setMemoryLimit(8 * 1024 * 1024);
    runtime.setMaxStackSize(192 * 1024);
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 35));
    const vm = runtime.newContext();
    try {
      const userResult = vm.evalCode(userSource, 'user_bot.js');
      if (userResult.error) {
        userResult.error.dispose();
        throw new Error(`${name}：脚本语法、运行或资源限制错误。`);
      }
      userResult.value.dispose();

      if (viewData === undefined) return '[]';

      const rawHandle = vm.newString(viewData);
      vm.setProp(vm.global, '__pw_raw', rawHandle);
      rawHandle.dispose();

      const runResult = vm.evalCode(runnerSource, 'tactics.js');
      if (runResult.error) {
        runResult.error.dispose();
        throw new Error(`${name}：脚本语法、运行或资源限制错误。`);
      }
      try {
        return vm.typeof(runResult.value) === 'string' ? vm.getString(runResult.value) : '[]';
      } finally {
        runResult.value.dispose();
      }
    } finally {
      vm.dispose();
      runtime.dispose();
    }
  }

  execute();

  return {
    info: { id, name, level: 4, description: '隔离执行的 JS 策略', tagline: '自定义规则', color: '#38bdf8' },
    decideOrders(view: BotGameView): Order[] {
      const n = view.planets.length;
      const distMatrix: (number | null)[][] = [];
      for (let i = 0; i < n; i++) {
        const row: (number | null)[] = [];
        for (let j = 0; j < n; j++) {
          const d = view.distance(i, j);
          row.push(Number.isFinite(d) ? d : null);
        }
        distMatrix.push(row);
      }
      const data = JSON.stringify({ view, distMatrix });
      const response = execute(data);
      if (response.length > 32_768) throw new Error(`${name}：指令输出过长。`);
      const raw: unknown = JSON.parse(response);
      if (!Array.isArray(raw)) return [];
      const orders: Order[] = [];
      for (const item of raw.slice(0, 50)) {
        if (!item || typeof item !== 'object') continue;
        const { sourceId, destinationId, ships } = item as Partial<Order>;
        if (
          !Number.isInteger(sourceId) ||
          !Number.isInteger(destinationId) ||
          sourceId === destinationId ||
          typeof ships !== 'number' ||
          !Number.isFinite(ships) ||
          ships < 1
        ) {
          continue;
        }
        orders.push({ sourceId: sourceId as number, destinationId: destinationId as number, ships: Math.floor(ships) });
      }
      return orders;
    },
  };
}