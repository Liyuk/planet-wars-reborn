import { describe, expect, it } from 'vitest';
import { createBotView, createInitialState } from '../core/engine';
import { createIsolatedBot } from './isolatedBot';

const view = createBotView(createInitialState([
  { id: 0, x: 0, y: 0, owner: 1, ships: 30, growthRate: 3 },
  { id: 1, x: 3, y: 4, owner: 2, ships: 20, growthRate: 2 },
]), 1);

describe('isolated workshop scripts', () => {
  it('exposes game data and distance, validates orders, and leaves the host view intact', async () => {
    const bot = await createIsolatedBot('test', 'Test', `function decideOrders(view) {
      const source = view.myPlanets[0];
      const target = view.enemyPlanets[0];
      source.ships = 1;
      return [null, { sourceId: source.id, destinationId: target.id, ships: view.distance(source.id, target.id) + 0.9 }];
    }`);
    expect(bot.decideOrders(view)).toEqual([{ sourceId: 0, destinationId: 1, ships: 5 }]);
    expect(view.myPlanets[0].ships).toBe(30);
  });

  it('rejects invalid source before starting a match', async () => {
    await expect(createIsolatedBot('bad', 'Invalid', 'function decideOrders(')).rejects.toThrow('脚本语法');
  });

  it('interrupts a script that exceeds its execution budget', async () => {
    const bot = await createIsolatedBot('loop', 'Loop', 'function decideOrders() { while (true) {} }');
    expect(() => bot.decideOrders(view)).toThrow('资源限制');
  });

  it('rejects wrapper-breakout payloads safely', async () => {
    const payload = `function decideOrders(){ return []; } }; return 'pwned'; //`;
    await expect(createIsolatedBot('breakout', 'Breakout', payload)).rejects.toThrow('脚本语法');
  });

  it('blocks host-escape attempts via validateCustomScript and QuickJS isolation', async () => {
    const escapedPayloads = [
      `function decideOrders(){ return globalThis; }`,
      `function decideOrders(){ return ({}).constructor; }`,
      `function decideOrders(){ return fetch('https://evil.example'); }`,
      `function decideOrders(){ return WebAssembly; }`,
      `function decideOrders(){ return []; }\0`,
    ];
    for (const payload of escapedPayloads) {
      await expect(createIsolatedBot('escape', 'Escape', payload)).rejects.toThrow();
    }
  });

  it('preserves custom topology view.distance (Infinity blocked routes and hyperspace turns)', async () => {
    const topoView = {
      ...view,
      distance: (a: number, b: number) => (a === 0 && b === 1 ? Infinity : 2),
    };
    const bot = await createIsolatedBot('topo', 'Topo', `function decideOrders(view) {
      const blocked = !Number.isFinite(view.distance(0, 1));
      const rev = view.distance(1, 0);
      return blocked && rev === 2 ? [{ sourceId: 0, destinationId: 1, ships: 5 }] : [];
    }`);
    expect(bot.decideOrders(topoView)).toEqual([{ sourceId: 0, destinationId: 1, ships: 5 }]);
  });
});
