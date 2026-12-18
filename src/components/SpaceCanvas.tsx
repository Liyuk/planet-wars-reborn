import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { useEffect, useRef, useState } from 'react';
import { THEMES, type FleetSkinId, type ThemeId } from '../core/progression';
import type { Fleet, Order, Planet, TurnSnapshot } from '../core/types';
import { soundEngine } from '../utils/sound';
import type { Preset } from './gameSetup';

interface Props {
  snapshot: TurnSnapshot;
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  preset?: Preset;
  turnMs?: number;
  animate?: boolean;
  selected?: ReadonlySet<number>;
  orders?: readonly Order[];
  sendRatio?: number;
  onSelect?: (ids: number[], additive: boolean) => void;
  onSend?: (sources: readonly number[], target: number, ratio: number) => void;
}
interface Particle { sprite: Sprite; life: number; ttl: number; vx: number; vy: number; ring: boolean }
interface Flight { sprite: Sprite; x: number; y: number; dx: number; dy: number; from: number; to: number; color: number; arrived: boolean }
const radius = (p: Planet) => 0.42 + p.growthRate * 0.085;
const emptySelection: ReadonlySet<number> = new Set();
const emptyOrders: readonly Order[] = [];

function texture(app: Application, g: Graphics) {
  const result = app.renderer.generateTexture(g);
  g.destroy();
  return result;
}

export function SpaceCanvas(props: Props) {
  const latest = useRef(props);
  latest.current = props;
  const host = useRef<HTMLDivElement>(null);
  const reset = useRef<() => void>(() => {});
  const [error, setError] = useState(false);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; planet: Planet } | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const app = new Application();
    let disposed = false;
    let cleanup: (() => void) | undefined;
    async function mount(node: HTMLDivElement) {
      await app.init({ preference: 'webgl', preferWebGLVersion: 2, antialias: true, autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2), backgroundColor: 0x070b14 });
      if (disposed) { app.destroy(true); return; }
      const canvas = app.canvas;
      node.prepend(canvas);
      canvas.setAttribute('aria-label', '星图战术视图');
      canvas.tabIndex = -1;
      const world = new Container(), stars = new Container(), nebula = new Container(), planets = new Container(), fleets = new Container(), particles = new Container();
      const ring = new Graphics(), orders = new Graphics(), gesture = new Graphics();
      app.stage.addChild(nebula, stars, world, gesture);
      world.addChild(ring, orders, fleets, planets, particles);

      const dot = texture(app, new Graphics().circle(0, 0, 8).fill(0xffffff));
      const ripple = texture(app, new Graphics().circle(0, 0, 32).stroke({ width: 2, color: 0xffffff }));
      const shipTextures: Record<FleetSkinId, Texture> = {
        chevron: texture(app, new Graphics().poly([12, 0, -9, 7, -5, 0, -9, -7]).fill(0xffffff)),
        lance: texture(app, new Graphics().poly([17, 0, -8, 4, -4, 0, -8, -4]).fill(0xffffff)),
        starwing: texture(app, new Graphics().poly([13, 0, 0, 4, -5, 9, -9, 3, -6, 0, -9, -3, -5, -9, 0, -4]).fill(0xffffff)),
      };
      const glowCanvas = document.createElement('canvas');
      glowCanvas.width = glowCanvas.height = 128;
      const ctx = glowCanvas.getContext('2d');
      if (ctx) {
        const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
        gradient.addColorStop(0, '#ffffff'); gradient.addColorStop(0.4, '#ffffff50'); gradient.addColorStop(1, '#ffffff00');
        ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
      }
      const glow = Texture.from(glowCanvas);
      const haze: Sprite[] = [];
      for (let i = 0; i < 3; i++) {
        const cloud = new Sprite(glow); cloud.anchor.set(0.5); cloud.alpha = 0.15;
        haze.push(cloud); nebula.addChild(cloud);
      }
      const sky = new Graphics();
      stars.addChild(sky);
      const pool: Particle[] = [];
      for (let i = 0; i < 500; i++) {
        const sprite = new Sprite(dot); sprite.anchor.set(0.5); sprite.visible = false;
        particles.addChild(sprite); pool.push({ sprite, life: 0, ttl: 0, vx: 0, vy: 0, ring: false });
      }
      let cursor = 0;
      function emit(x: number, y: number, vx: number, vy: number, color: number, ttl: number, isRing = false) {
        const p = pool[cursor]; cursor = (cursor + 1) % pool.length;
        p.life = p.ttl = ttl; p.vx = vx; p.vy = vy; p.ring = isRing;
        p.sprite.texture = isRing ? ripple : dot;
        p.sprite.tint = color; p.sprite.position.set(x, y); p.sprite.alpha = 1;
        p.sprite.scale.set(isRing ? 0.018 : 0.008); p.sprite.visible = true;
      }
      const flightViews = new Map<number, Flight>();
      const activeFlights: Flight[] = [];
      const flightPool: Sprite[] = [];
      let old: TurnSnapshot | undefined, prior = new Map<number, Fleet>();
      let lastSelection: ReadonlySet<number>, lastOrders: readonly Order[], lastTheme: ThemeId, lastSkin: FleetSkinId, lastPreset: Preset | undefined;
      let elapsed = 0, sparkTime = 0, shake = 0;
      let width = 1, height = 1, fit = 1;
      const centerX = 15, centerY = 15;
      let zoom = 1, targetZoom = 1, panX = 0, panY = 0, targetX = 0, targetY = 0;
      let anchorX = 0, anchorY = 0, anchorWorldX = 0, anchorWorldY = 0, anchored = false;
      let cx = 0, cy = 0, scale = 1;
      let drag: { id: number; button: number; x: number; y: number; panX: number; panY: number; source?: Planet; moved: boolean; pan: boolean } | null = null;
      reset.current = () => { targetZoom = 1; targetX = targetY = 0; anchored = false; };
      const resize = () => {
        width = Math.max(1, node.clientWidth); height = Math.max(1, node.clientHeight);
        app.renderer.resize(width, height);
        fit = Math.min(width, height) / 33;
        sky.clear();
        let seed = 781;
        for (let i = 0; i < 260; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const x = (seed / 4294967296) * (width + 160) - 80;
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          sky.circle(x, (seed / 4294967296) * (height + 160) - 80, i % 9 === 0 ? 1.3 : 0.65)
            .fill({ color: i % 3 ? 0xd9edff : 0x87bbfc, alpha: 0.23 + (i % 7) * 0.07 });
        }
        for (let i = 0; i < haze.length; i++) {
          haze[i].position.set(width * (0.17 + i * 0.33), height * (i % 2 ? 0.7 : 0.34));
          haze[i].width = Math.max(width * 0.56, 210); haze[i].height = height * 0.92;
        }
      };
      resize();
      const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(node);

      const getPlanet = (id: number) => latest.current.snapshot.planets[id];
      const hit = (x: number, y: number) => {
        const wx = (x - cx) / scale, wy = (y - cy) / scale;
        let best: Planet | undefined, nearest = Infinity;
        for (const p of latest.current.snapshot.planets) {
          const d = Math.hypot(wx - p.x, wy - p.y);
          if (d < nearest && d < Math.max(radius(p) + 0.24, 10 / scale)) { nearest = d; best = p; }
        }
        return best;
      };
      const coordinates = (ev: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      };
      const wheel = (ev: WheelEvent) => {
        ev.preventDefault();
        const { x, y } = coordinates(ev);
        anchorX = x; anchorY = y; anchorWorldX = (x - cx) / scale; anchorWorldY = (y - cy) / scale; anchored = true;
        targetZoom = Math.min(4, Math.max(0.6, targetZoom * Math.exp(-ev.deltaY * (ev.deltaMode ? 0.035 : 0.0015))));
      };
      const down = (ev: PointerEvent) => {
        if (drag || ev.button > 2) return;
        const { x, y } = coordinates(ev), source = hit(x, y);
        const pan = ev.button === 1 || (ev.button === 2 && !source);
        if (!pan && !latest.current.onSelect) return;
        ev.preventDefault(); canvas.focus({ preventScroll: true }); canvas.setPointerCapture(ev.pointerId); anchored = false;
        drag = { id: ev.pointerId, button: ev.button, x, y, source, pan, panX: targetX, panY: targetY, moved: false };
        setTooltip(null);
      };
      const move = (ev: PointerEvent) => {
        const { x, y } = coordinates(ev);
        if (!drag) {
          const planet = hit(x, y);
          setTooltip(planet ? { x: Math.min(x + 12, Math.max(0, width - 153)), y: Math.max(4, y - 52), planet } : null);
          canvas.style.cursor = planet ? 'pointer' : 'crosshair';
          return;
        }
        if (drag.id !== ev.pointerId) return;
        const dx = x - drag.x, dy = y - drag.y;
        if (Math.hypot(dx, dy) > 5) drag.moved = true;
        if (drag.pan) { targetX = drag.panX + dx; targetY = drag.panY + dy; return; }
        gesture.clear();
        if (!drag.moved || drag.button !== 0) return;
        const color = THEMES[latest.current.themeId].p1;
        if (drag.source?.owner === 1) gesture.moveTo(drag.x, drag.y).lineTo(x, y).stroke({ color, alpha: 0.8, width: 1 });
        else if (!drag.source) gesture.rect(Math.min(x, drag.x), Math.min(y, drag.y), Math.abs(dx), Math.abs(dy))
          .fill({ color, alpha: 0.15 }).stroke({ color, width: 1 });
      };
      const end = (ev: PointerEvent) => {
        if (!drag || drag.id !== ev.pointerId) return;
        const start = drag; drag = null; gesture.clear();
        if (ev.type !== 'pointerup' || start.pan) return;
        const { x, y } = coordinates(ev), target = hit(x, y);
        const { selected = emptySelection, onSelect, onSend, sendRatio = 0.5, snapshot } = latest.current;
        if (start.button === 2) { if (target) onSend?.([...selected], target.id, sendRatio); return; }
        if (start.moved) {
          if (start.source?.owner === 1 && target) {
            if (start.source.id !== target.id) onSend?.(selected.has(start.source.id) ? [...selected] : [start.source.id], target.id, sendRatio);
          } else if (!start.source) {
            const left = Math.min(x, start.x), right = Math.max(x, start.x), top = Math.min(y, start.y), bottom = Math.max(y, start.y);
            const ids = snapshot.planets.filter(p => p.owner === 1 && p.x * scale + cx >= left && p.x * scale + cx <= right && p.y * scale + cy >= top && p.y * scale + cy <= bottom).map(p => p.id);
            onSelect?.(ids, ev.shiftKey);
          }
        } else if (target?.owner === 1) onSelect?.([target.id], ev.shiftKey);
        else if (target) onSend?.([...selected], target.id, sendRatio);
        else if (!ev.shiftKey) onSelect?.([], false);
      };
      const leave = () => setTooltip(null);
      const context = (ev: Event) => ev.preventDefault();
      const events = new AbortController(), signal = events.signal;
      canvas.addEventListener('wheel', wheel, { passive: false, signal });
      canvas.addEventListener('pointerdown', down, { signal }); canvas.addEventListener('pointermove', move, { signal });
      canvas.addEventListener('pointerup', end, { signal }); canvas.addEventListener('pointercancel', end, { signal });
      canvas.addEventListener('lostpointercapture', end, { signal });
      canvas.addEventListener('pointerleave', leave, { signal }); canvas.addEventListener('contextmenu', context, { signal });

      function rebuild(p: Props) {
        const { snapshot, themeId, fleetSkinId, preset, selected = emptySelection, orders: queued = emptyOrders } = p;
        const theme = THEMES[themeId];
        const color = (owner: number) => owner === 1 ? theme.p1 : owner === 2 ? theme.p2 : theme.neutral;
        if (themeId !== lastTheme || preset !== lastPreset || !old) {
          app.renderer.background.color = theme.bg;
          haze[0].tint = theme.p1; haze[1].tint = 0x6e43df; haze[2].tint = theme.p2;
          ring.clear();
          if (preset === 'singularity-void') {
            for (let i = 0; i < 8; i++) ring.ellipse(15, 15, 1.8 + i * 0.27, 0.85 + i * 0.19)
              .stroke({ color: i % 2 ? theme.p1 : 0xb492ff, width: 0.07, alpha: 0.65 / (1 + i * 0.35) });
            ring.circle(15, 15, 0.8).fill(0x010207).stroke({ color: 0xb492ff, alpha: 0.45, width: 0.06 });
          }
        }
        if (old !== snapshot || lastTheme !== themeId || lastSelection !== selected) {
          for (const child of planets.removeChildren()) child.destroy({ children: true });
          for (const planet of snapshot.planets) {
            const r = radius(planet), c = color(planet.owner), active = selected.has(planet.id);
            const marker = new Graphics().circle(0, 0, r + 0.22).fill({ color: c, alpha: active ? 0.26 : 0.09 })
              .circle(0, 0, r).fill({ color: c, alpha: 0.24 }).stroke({ color: c, width: 0.067, alpha: 0.94 });
            if (active) marker.circle(0, 0, r + 0.19).stroke({ color: 0xe4faff, width: 0.055 });
            marker.position.set(planet.x, planet.y);
            const label = new Text({ text: String(planet.ships), style: { fontFamily: 'monospace', fontWeight: 'bold', fontSize: 21, fill: 0xf1f8ff } });
            label.anchor.set(0.5); label.scale.set(0.021); marker.addChild(label);
            for (let i = 0; i < planet.growthRate; i++) marker.circle((i - (planet.growthRate - 1) / 2) * 0.14, r + 0.34, 0.033).fill(c);
            planets.addChild(marker);
          }
        }
        if (lastOrders !== queued || lastTheme !== themeId || old !== snapshot) {
          orders.clear();
          for (const order of queued) {
            const a = getPlanet(order.sourceId), b = getPlanet(order.destinationId);
            if (!a || !b) continue;
            const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
            for (let i = 0.7; i < d - 0.55; i += 0.48) {
              const j = Math.min(i + 0.27, d - 0.55);
              orders.moveTo(a.x + dx * i / d, a.y + dy * i / d).lineTo(a.x + dx * j / d, a.y + dy * j / d);
            }
          }
          orders.stroke({ color: theme.p1, width: 0.055, alpha: 0.86 });
        }
        if (snapshot !== old || lastSkin !== fleetSkinId || lastTheme !== themeId) {
          const forward = p.animate !== false && old?.turn === snapshot.turn - 1;
          if (snapshot !== old && !forward) {
            shake = 0;
            for (const particle of pool) { particle.life = 0; particle.sprite.visible = false; }
          }
          const next = new Map(snapshot.fleets.map(f => [f.id, f]));
          const visible = new Map(next);
          let impact = false, capture = false, launch = false;
          if (forward) {
            for (const [id, f] of prior) {
              if (next.has(id) || f.turnsRemaining !== 1) continue;
              visible.set(id, f);
              const dest = getPlanet(f.destinationId);
              if (!dest || old?.planets[dest.id]?.owner === f.owner) continue;
              impact = true;
              for (let i = 0; i < 16; i++) {
                const a = Math.random() * Math.PI * 2, speed = 0.003 + Math.random() * 0.005;
                emit(dest.x, dest.y, Math.cos(a) * speed, Math.sin(a) * speed, color(f.owner), 460);
              }
            }
            for (const planet of snapshot.planets) if (old?.planets[planet.id]?.owner !== planet.owner) {
              capture = true; shake = 5; emit(planet.x, planet.y, 0, 0, color(planet.owner), 620, true);
            }
          }
          for (const [id, view] of flightViews) if (!visible.has(id)) {
            view.sprite.visible = false; flightPool.push(view.sprite); flightViews.delete(id);
          }
          activeFlights.length = 0;
          for (const [id, f] of visible) {
            const a = getPlanet(f.sourceId), b = getPlanet(f.destinationId);
            if (!a || !b) continue;
            const previous = prior.get(id), arrived = !next.has(id);
            const to = arrived ? 1 : 1 - f.turnsRemaining / f.totalTurns;
            const from = forward ? previous ? 1 - previous.turnsRemaining / f.totalTurns : 0 : to;
            if (forward && !previous) launch = true;
            let view = flightViews.get(id);
            if (!view) {
              const sprite = flightPool.pop() ?? new Sprite();
              if (!sprite.parent) { sprite.anchor.set(0.5); fleets.addChild(sprite); }
              view = { sprite, x: a.x, y: a.y, dx: b.x - a.x, dy: b.y - a.y, from, to, color: color(f.owner), arrived };
              flightViews.set(id, view);
            }
            activeFlights.push(view);
            view.from = from; view.to = to; view.arrived = arrived; view.color = color(f.owner);
            view.sprite.visible = true; view.sprite.texture = shipTextures[fleetSkinId]; view.sprite.tint = view.color;
            view.sprite.rotation = Math.atan2(view.dy, view.dx); view.sprite.scale.set(0.022 + Math.min(f.ships, 150) * 0.00008);
          }
          if (launch) soundEngine.playLaunch();
          if (impact) soundEngine.playImpact();
          if (capture) soundEngine.playCapture();
          if (old !== snapshot) elapsed = forward ? 0 : Infinity;
          prior = next;
        }
        old = snapshot; lastSkin = fleetSkinId; lastTheme = themeId; lastPreset = preset; lastSelection = selected; lastOrders = queued;
      }

      app.ticker.add(ticker => {
        const p = latest.current;
        const dt = Math.min(ticker.deltaMS, 50), ease = 1 - Math.exp(-dt / 75);
        if (old !== p.snapshot || lastTheme !== p.themeId || lastSkin !== p.fleetSkinId || lastPreset !== p.preset ||
            lastSelection !== (p.selected ?? emptySelection) || lastOrders !== (p.orders ?? emptyOrders)) rebuild(p);
        zoom += (targetZoom - zoom) * ease;
        scale = fit * zoom;
        if (anchored) {
          panX = targetX = anchorX - width / 2 - (anchorWorldX - centerX) * scale;
          panY = targetY = anchorY - height / 2 - (anchorWorldY - centerY) * scale;
        } else { panX += (targetX - panX) * ease; panY += (targetY - panY) * ease; }
        shake *= Math.exp(-dt / 110);
        cx = width / 2 + panX - centerX * scale + Math.sin(ticker.lastTime * 0.09) * shake;
        cy = height / 2 + panY - centerY * scale + Math.cos(ticker.lastTime * 0.07) * shake;
        world.position.set(cx, cy); world.scale.set(scale);
        stars.position.set(Math.max(-65, Math.min(65, panX * 0.15)), Math.max(-65, Math.min(65, panY * 0.15)));
        nebula.position.set(stars.x * 0.5, stars.y * 0.5);
        elapsed += dt; sparkTime += dt;
        const progress = Math.min(1, elapsed / Math.max(16, p.turnMs ?? 340)), spark = sparkTime >= 75;
        if (spark) sparkTime %= 75;
        for (let i = 0; i < activeFlights.length; i++) {
          const f = activeFlights[i];
          if (progress === 1 && f.arrived) { f.sprite.visible = false; continue; }
          const t = f.from + (f.to - f.from) * progress;
          f.sprite.position.set(f.x + f.dx * t, f.y + f.dy * t);
          if (spark && progress < 1 && p.animate !== false) emit(f.sprite.x, f.sprite.y, -f.dx * 0.00013, -f.dy * 0.00013, f.color, 230);
        }
        for (let i = 0; i < pool.length; i++) {
          const particle = pool[i];
          if (particle.life <= 0) continue;
          particle.life -= dt;
          const alpha = Math.max(0, particle.life / particle.ttl);
          particle.sprite.visible = alpha > 0;
          particle.sprite.alpha = alpha * 0.82;
          particle.sprite.x += particle.vx * dt; particle.sprite.y += particle.vy * dt;
          if (particle.ring) particle.sprite.scale.set(0.018 + (1 - alpha) * 0.07);
        }
      });
      cleanup = () => {
        events.abort(); resizeObserver.disconnect(); app.destroy(true, { children: true });
        dot.destroy(true); ripple.destroy(true); glow.destroy(true);
        for (const skin of Object.values(shipTextures)) skin.destroy(true);
      };
    }
    void mount(el).catch(() => {
      if (app.renderer && !cleanup) app.destroy(true, { children: true });
      if (!disposed) setError(true);
    });
    return () => { disposed = true; reset.current = () => {}; cleanup?.(); };
  }, []);

  const hovered = tooltip && props.snapshot.planets[tooltip.planet.id];
  return <div className="space-canvas" ref={host}>
    {error && <p className="canvas-error" role="alert">无法启动 WebGL 星图。请检查浏览器的硬件加速设置。</p>}
    <div className="canvas-tag"><span className="status-dot" /> 星图战术视图</div>
    <button className="camera-reset" onClick={() => reset.current()}>⌖ 重置镜头</button>
    {tooltip && hovered && <div className="planet-tooltip" style={{ left: tooltip.x, top: tooltip.y }}>
      星球 #{hovered.id} · {['中立', '蓝方', '红方'][hovered.owner]}<br />{hovered.ships} 舰 · 产能 +{hovered.growthRate}
    </div>}
  </div>;
}