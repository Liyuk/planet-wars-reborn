import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
import { validateCustomScript } from '../core/customBot';
import type { Bot, BotGameView, Order } from '../core/types';

// No host objects/functions enter the VM. Each turn starts with a fresh heap and
// has execution, memory and output limits, even when a script passes validation.
export async function createIsolatedBot(id: string, name: string, code: string): Promise<Bot> {
  const validation = validateCustomScript(code);
  if (!validation.ok) throw new Error(validation.error ?? '脚本校验失败');
  const quick = await getQuickJS();
  const body = `function(view){\n'use strict';\n${code}\nreturn typeof decideOrders === 'function' ? decideOrders(view) : [];\n}`;
  function execute(source: string): string {
    const runtime = quick.newRuntime();
    runtime.setMemoryLimit(8 * 1024 * 1024);
    runtime.setMaxStackSize(192 * 1024);
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 35));
    const vm = runtime.newContext();
    try {
      const result = vm.evalCode(source, 'tactics.js');
      if (result.error) { result.error.dispose(); throw new Error(`${name}：脚本语法、运行或资源限制错误。`); }
      try { return vm.typeof(result.value) === 'string' ? vm.getString(result.value) : '[]'; }
      finally { result.value.dispose(); }
    } finally { vm.dispose(); runtime.dispose(); }
  }
  execute(`(${body}); '[]'`);
  return {
    info: { id, name, level: 4, description: '隔离执行的 JS 策略', tagline: '自定义规则', color: '#38bdf8' },
    decideOrders(view: BotGameView): Order[] {
      const data = JSON.stringify(view);
      const response = execute(`(() => {
        const encode = JSON.stringify;
        const view = ${data};
        view.distance = (a, b) => {
          const s = view.planets[a], d = view.planets[b];
          return s && d ? Math.ceil(Math.hypot(s.x - d.x, s.y - d.y)) : Infinity;
        };
        const value = (${body})(view);
        return encode(value);
      })()`);
      if (response.length > 32_768) throw new Error(`${name}：指令输出过长。`);
      const raw: unknown = JSON.parse(response);
      if (!Array.isArray(raw)) return [];
      const orders: Order[] = [];
      for (const item of raw.slice(0, 50)) {
        if (!item || typeof item !== 'object') continue;
        const { sourceId, destinationId, ships } = item;
        if (!Number.isInteger(sourceId) || !Number.isInteger(destinationId) || sourceId === destinationId || !Number.isFinite(ships) || ships < 1) continue;
        orders.push({ sourceId, destinationId, ships: Math.floor(ships) });
      }
      return orders;
    },
  };
}