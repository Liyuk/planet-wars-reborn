import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { planetDistance } from '../core/engine';
import { THEMES, type FleetSkinId, type PlanetSkinId, type ThemeId } from '../core/progression';
import { SUPERNOVA_COUNTDOWN, type PlanetWonder } from '../core/roguelike';
import type { Fleet, Order, Planet, TurnSnapshot } from '../core/types';
import { soundEngine } from '../utils/sound';
import type { Preset } from './gameSetup';

interface Props {
  snapshot: TurnSnapshot;
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  planetSkinId?: PlanetSkinId;
  preset?: Preset;
  seed?: number;
  slotOwners?: Readonly<Record<number, 0 | 1 | 2 | 3 | 4>>;
  fleetSlots?: Readonly<Record<number, 1 | 2 | 3 | 4>>;
  turnMs?: number;
  animate?: boolean;
  selected?: ReadonlySet<number>;
  orders?: readonly Order[];
  wonders?: readonly PlanetWonder[];
  sendRatio?: number;
  onSelect?: (ids: number[], additive: boolean) => void;
  onSend?: (sources: readonly number[], target: number, ratio: number) => void;
}
interface Particle { sprite: Sprite; life: number; ttl: number; vx: number; vy: number; ring: boolean }
interface Flight {
  root: Container; ships: Sprite[]; exhaust: Sprite; aura: Sprite;
  id: number; x: number; y: number; dx: number; dy: number; from: number; to: number;
  owner: 1 | 2; color: number; tier: number; arrived: boolean;
}
interface PlanetView {
  root: Container; surface: Sprite; halo: Sprite; crown: Sprite; orbit: Container; pips: Sprite[];
  wonderRing: Sprite; label: Text; countdown: Container; counter: Text;
  radius: number; phase: number; wonder?: PlanetWonder['type'];
}
interface Route { root: Container; line: Sprite; arrow: Sprite; pulse: Sprite; length: number }
const radius = (p: Planet) => 0.42 + p.growthRate * 0.085;
const emptySelection: ReadonlySet<number> = new Set();
const emptyOrders: readonly Order[] = [];
const emptyWonders: readonly PlanetWonder[] = [];
const TAU = Math.PI * 2;
const formationX = [0, -0.46, -0.46, -0.91, -0.91];
const formationY = [0, -0.31, 0.31, -0.58, 0.58];
const actionLabels = ['占领中立', '增援己星', '进攻敌星'];
const actionColors = [0xfbd681, 0x8ceeff, 0xff819c];
const uiFont = 'system-ui, sans-serif';
const liftTint = (color: number, white: number) => {
  const keep = 1 - white, bias = white * 255;
  return (((color >>> 16) * keep + bias) << 16) | ((((color >>> 8) & 255) * keep + bias) << 8) | (((color & 255) * keep + bias) | 0);
};

function bakePlanetSkin(skin: PlanetSkinId, variant: number) {
  const size = skin === 'dyson-ring' ? 160 : 128, half = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  if (skin === 'terrestrial') {
    const image = ctx.createImageData(size, size);
    const craters = [];
    for (let i = 0; i < 5; i++) {
      const seed = variant * 7 + i;
      craters.push({ x: Math.sin(seed * 9.17) * 0.68, y: Math.cos(seed * 4.89) * 0.68,
        r: 0.065 + 0.08 * (1 + Math.sin(seed * 1.65)) / 2 });
    }
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - half) / (half - 1), v = (y + 0.5 - half) / (half - 1);
      const rr = u * u + v * v;
      if (rr >= 1) continue;
      const z = Math.sqrt(1 - rr);
      const light = Math.max(0, -0.46 * u - 0.51 * v + 0.73 * z);
      const rim = (1 - z) ** 3 * (0.65 + light * 0.45);
      const lat = v + (variant - 2) * 0.14 * u;
      let terrain = 0.07 * Math.sin(lat * (17 + 3 * variant) + Math.sin(u * 5 + z * 3))
        + 0.027 * Math.sin(lat * 41 + Math.cos(u * 21) * 0.8);
      for (const c of craters) {
        const dx = u - c.x, dy = v - c.y, d2 = (dx * dx + dy * dy) / (c.r * c.r);
        if (d2 < 1.45) terrain += d2 < 0.78 ? -0.09 * (1 - d2 * 0.5) : 0.065 * (1.45 - d2);
      }
      const shade = Math.min(1, 0.12 + light * 0.72 + rim * 0.84 + terrain * (0.35 + light * 0.65));
      const i = (y * size + x) * 4;
      image.data[i] = 255 * shade;
      image.data[i + 1] = 255 * Math.min(1, shade + rim * 0.035);
      image.data[i + 2] = 255 * Math.min(1, shade + rim * 0.09);
      image.data[i + 3] = 255 * Math.min(1, (1 - Math.sqrt(rr)) * (half - 1));
    }
    ctx.putImageData(image, 0, 0);
    return Texture.from(canvas);
  }

  if (skin === 'cyber-grid') {
    const r = half - 3;
    ctx.save();
    ctx.beginPath(); ctx.arc(half, half, r, 0, TAU); ctx.clip();
    const core = ctx.createRadialGradient(half * 0.76, half * 0.72, 4, half, half, r);
    core.addColorStop(0, '#203a58');
    core.addColorStop(0.55, '#0b182e');
    core.addColorStop(1, '#040914');
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, size, size);
    ctx.translate(half, half);
    ctx.rotate((variant - 2) * 0.22);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.lineWidth = 1.6;
    for (const ry of [0.28, 0.58]) {
      ctx.beginPath(); ctx.ellipse(0, 0, r, r * ry, 0, 0, TAU); ctx.stroke();
    }
    for (const rx of [0.32, 0.68]) {
      ctx.beginPath(); ctx.ellipse(0, 0, r * rx, r, 0, 0, TAU); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke();
    ctx.restore();
    ctx.beginPath(); ctx.arc(half, half, r - 0.5, 0, TAU);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'; ctx.lineWidth = 6; ctx.stroke();
    ctx.beginPath(); ctx.arc(half, half, r - 0.5, 0, TAU);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.4; ctx.stroke();
    return Texture.from(canvas);
  }

  if (skin === 'crystal-core') {
    const sides = 8;
    const outer: { x: number; y: number }[] = [];
    const inner: { x: number; y: number }[] = [];
    const rot = variant * 0.37;
    for (let i = 0; i < sides; i++) {
      const a = rot + (i * TAU) / sides;
      const rOut = 55 + 7 * Math.sin(i * 2.3 + variant * 1.9);
      const rIn = 21 + 4 * Math.cos(i * 1.7 + variant);
      outer.push({ x: half + rOut * Math.cos(a), y: half + rOut * Math.sin(a) });
      inner.push({ x: half + rIn * Math.cos(a + 0.16), y: half + rIn * Math.sin(a + 0.16) });
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const a = rot + ((i + 0.5) * TAU) / sides;
      const light = 0.5 + 0.5 * (-0.55 * Math.cos(a) - 0.65 * Math.sin(a));
      const shade = Math.round(70 + light * 165);
      ctx.beginPath();
      ctx.moveTo(outer[i].x, outer[i].y);
      ctx.lineTo(outer[j].x, outer[j].y);
      ctx.lineTo(inner[j].x, inner[j].y);
      ctx.lineTo(inner[i].x, inner[i].y);
      ctx.closePath();
      ctx.fillStyle = `rgb(${shade}, ${Math.min(255, shade + 10)}, ${Math.min(255, shade + 22)})`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      if (i === 0) ctx.moveTo(inner[i].x, inner[i].y);
      else ctx.lineTo(inner[i].x, inner[i].y);
    }
    ctx.closePath();
    const coreGrad = ctx.createRadialGradient(half - 4, half - 4, 2, half, half, 26);
    coreGrad.addColorStop(0, '#ffffff');
    coreGrad.addColorStop(0.6, '#e2f1ff');
    coreGrad.addColorStop(1, '#9cc2e8');
    ctx.fillStyle = coreGrad;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    return Texture.from(canvas);
  }

  // dyson-ring
  const coreR = 54;
  const tilt = -0.38 + (variant - 2) * 0.14;
  const drawRings = (front: boolean) => {
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(tilt);
    const startA = front ? 0 : Math.PI;
    const endA = front ? Math.PI : TAU;
    ctx.lineCap = 'butt';
    ctx.setLineDash([15, 6]);
    ctx.beginPath();
    ctx.ellipse(0, 0, 74, 22, 0, startA, endA);
    ctx.strokeStyle = front ? '#fcd34d' : '#b45309';
    ctx.lineWidth = front ? 5 : 4;
    ctx.stroke();
    ctx.setLineDash([9, 8]);
    ctx.beginPath();
    ctx.ellipse(0, 0, 64, 17, 0, startA, endA);
    ctx.strokeStyle = front ? '#fef3c7' : '#d97706';
    ctx.lineWidth = front ? 2.4 : 2;
    ctx.stroke();
    ctx.restore();
  };
  drawRings(false);
  const sphere = ctx.createRadialGradient(half - 18, half - 18, 4, half, half, coreR);
  sphere.addColorStop(0, '#f8fafc');
  sphere.addColorStop(0.5, '#94a3b8');
  sphere.addColorStop(1, '#1e293b');
  ctx.beginPath(); ctx.arc(half, half, coreR, 0, TAU);
  ctx.fillStyle = sphere; ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)'; ctx.lineWidth = 1.4; ctx.stroke();
  drawRings(true);
  return Texture.from(canvas);
}

function bakeShip(app: Application, skin: FleetSkinId) {
  const g = new Graphics();
  if (skin === 'chevron') {
    g.poly([18, 0, -12, 11, -8, 3, -15, 0, -8, -3, -12, -11]).fill(0xc1dbee);
    g.poly([15, 0, -10, 9, -5, 1]).fill(0x4c6c8c);
    g.poly([15, 0, -10, -9, -5, -1]).fill(0x87adca);
  } else if (skin === 'lance') {
    g.poly([23, 0, 4, 4, -12, 7, -9, 2, -15, 0, -9, -2, -12, -7, 4, -4]).fill(0xc1dbee);
    g.poly([19, 0, 1, 3, -10, 5, -6, 0]).fill(0x4c6c8c);
    g.poly([19, 0, 1, -3, -10, -5, -6, 0]).fill(0x87adca);
  } else {
    g.poly([17, 0, 5, 4, -6, 13, -14, 8, -9, 2, -14, 0, -9, -2, -14, -8, -6, -13, 5, -4]).fill(0xc1dbee);
    g.poly([10, 0, -6, 11, -12, 8, -5, 1]).fill(0x4c6c8c);
    g.poly([10, 0, -6, -11, -12, -8, -5, -1]).fill(0x87adca);
  }
  g.poly([10, 0, 0, 2.4, -7, 0, 0, -2.4]).fill(0xf4fbff)
    .ellipse(-11, 0, 5.4, 2.5).fill(0x81d8ff)
    .ellipse(-12, 0, 3.8, 1.1).fill(0xffffff);
  // A common pivot for all three silhouettes and their exhaust.
  g.rect(-24, -15, 48, 30).fill({ color: 0xffffff, alpha: 0 });
  return texture(app, g);
}

function texture(app: Application, g: Graphics) {
  const result = app.renderer.generateTexture(g);
  g.destroy();
  return result;
}

export function SpaceCanvas(props: Props) {
  const latest = useRef(props);
  const host = useRef<HTMLDivElement>(null);
  const reset = useRef<() => void>(() => {});
  const sync = useRef<() => void>(() => {});
  useLayoutEffect(() => { latest.current = props; sync.current(); }, [props]);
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
      const routes = new Container(), hud = new Container();
      app.stage.addChild(nebula, stars, world, gesture, hud);
      world.addChild(ring, orders, routes, fleets, planets, particles);

      const dot = texture(app, new Graphics().circle(0, 0, 8).fill(0xffffff));
      const ripple = texture(app, new Graphics().circle(0, 0, 32).stroke({ width: 2, color: 0xffffff }));
      const shipTextures: Record<FleetSkinId, Texture> = {
        chevron: bakeShip(app, 'chevron'), lance: bakeShip(app, 'lance'), starwing: bakeShip(app, 'starwing'),
      };
      const skinSurfaces: Record<PlanetSkinId, Texture[]> = {
        terrestrial: Array.from({ length: 5 }, (_, i) => bakePlanetSkin('terrestrial', i)),
        'cyber-grid': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('cyber-grid', i)),
        'crystal-core': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('crystal-core', i)),
        'dyson-ring': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('dyson-ring', i)),
      };
      const halo = texture(app, new Graphics().circle(0, 0, 44).stroke({ width: 7, color: 0x8dddff, alpha: 0.24 })
        .circle(0, 0, 44).stroke({ width: 2, color: 0xe4faff })
        .circle(0, 0, 49).stroke({ width: 1, color: 0xc7eeff, alpha: 0.38 }));
      const crown = texture(app, new Graphics().circle(0, 0, 44).stroke({ width: 4, color: 0xe69231, alpha: 0.35 })
        .circle(0, 0, 44).stroke({ width: 1.6, color: 0xffdc79 })
        .poly([0, -49, 3, -44, 0, -39, -3, -44]).fill(0xffebad)
        .poly([0, 49, 3, 44, 0, 39, -3, 44]).fill(0xffebad));
      const pip = texture(app, new Graphics().circle(0, 0, 5).fill(0x071323)
        .circle(0, 0, 3.1).fill(0xffffff));
      const arrow = texture(app, new Graphics().poly([0, 0, -14, 6, -10, 0, -14, -6]).fill(0xffffff));
      const gate = new Graphics().circle(0, 0, 43).stroke({ width: 1, color: 0x40e9ff, alpha: 0.65 });
      for (let i = 0; i < 3; i++) {
        const a = i * TAU / 3;
        gate.beginPath().arc(0, 0, 45, a, a + 1.15).stroke({ width: 5, color: 0x20bbef, alpha: 0.36 })
          .beginPath().arc(0, 0, 45, a, a + 1.15).stroke({ width: 1.8, color: 0xb2fcff })
          .circle(45 * Math.cos(a), 45 * Math.sin(a), 2.8).fill(0xc2fcff);
      }
      const hex = [0, -48, 41.57, -24, 41.57, 24, 0, 48, -41.57, 24, -41.57, -24];
      const flare = new Graphics().circle(0, 0, 43).stroke({ width: 9, color: 0xf52b57, alpha: 0.34 })
        .circle(0, 0, 43).stroke({ width: 2, color: 0xff476e });
      const spikes: number[] = [];
      for (let i = 0; i < 32; i++) {
        const a = i * TAU / 32, r = i % 2 ? 46 : i % 4 ? 51 : 56;
        spikes.push(r * Math.cos(a), r * Math.sin(a));
      }
      flare.poly(spikes).stroke({ width: 1.6, color: 0xff7591, alpha: 0.75 });
      const wonderTextures = {
        'warp-gate': texture(app, gate),
        fortress: texture(app, new Graphics().poly(hex).stroke({ width: 6, color: 0xf6a02a, alpha: 0.28 })
          .poly(hex).stroke({ width: 2.2, color: 0xffd58a })),
        supernova: texture(app, flare),
      };
      function centered(tex: Texture, parent: Container) {
        const sprite = new Sprite(tex);
        sprite.anchor.set(0.5); parent.addChild(sprite);
        return sprite;
      }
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
      for (let i = 0; i < 8; i++) {
        const cloud = new Sprite(glow); cloud.anchor.set(0.5); cloud.alpha = 0.14;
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
      const flightPool: Flight[] = [], planetViews: PlanetView[] = [], routePool: Route[] = [];
      let routeCount = 0;
      let old: TurnSnapshot | undefined, prior = new Map<number, Fleet>(), next = new Map<number, Fleet>();
      const wonderById = new Map<number, PlanetWonder>();
      const reservedById = new Map<number, number>();
      let lastSelection: ReadonlySet<number>, lastOrders: readonly Order[], lastTheme: ThemeId, lastSkin: FleetSkinId, lastPlanetSkin: PlanetSkinId | undefined, lastPreset: Preset | undefined, lastSeed: number | undefined;
      let lastWonders: readonly PlanetWonder[], lastRatio: number, lastCanSend: boolean;
      let lastSlotOwners: Props['slotOwners'], lastFleetSlots: Props['fleetSlots'];
      let hoverId: number | undefined, previewTarget: Planet | undefined;
      const badge = new Container();
      const badgeBg = new Graphics().roundRect(-112, -26, 224, 26, 6).fill(0x0a1324)
        .roundRect(-112, -26, 224, 26, 6).stroke({ width: 1, color: 0xffffff, alpha: 0.7 });
      const badgeText = new Text({ style: { fontFamily: uiFont, fontSize: 12, fontWeight: 'bold', fill: 0xf3faff } });
      badgeText.anchor.set(0.5); badgeText.y = -13;
      badge.addChild(badgeBg, badgeText); hud.addChild(badge); badge.visible = false;
      let elapsed = 0, sparkTime = 0, shake = 0;
      let width = 1, height = 1, fit = 1;
      const centerX = 15, centerY = 15;
      let zoom = 1, targetZoom = 1, panX = 0, panY = 0, targetX = 0, targetY = 0;
      let anchorX = 0, anchorY = 0, anchorWorldX = 0, anchorWorldY = 0, anchored = false;
      let cx = 0, cy = 0, scale = 1;
      let drag: { id: number; button: number; x: number; y: number; panX: number; panY: number; source?: Planet; moved: boolean; pan: boolean } | null = null;
      reset.current = () => { targetZoom = 1; targetX = targetY = 0; anchored = false; };
      function updateBackdrop(themeId: ThemeId, preset: Preset | undefined, seedVal: number | undefined) {
        const theme = THEMES[themeId];
        app.renderer.background.color = theme.bg;
        let rng = ((seedVal ?? 42) ^ 0x9e3779b9) >>> 0;
        const nextRand = () => {
          rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
          return rng / 4294967296;
        };
        const minDim = Math.max(240, Math.min(width, height));
        const baseW = Math.max(width * 0.45, 190);
        const baseH = Math.max(height * 0.55, 190);
        ring.clear();

        if (preset === 'spiral-galaxy') {
          const baseAngle = nextRand() * TAU;
          const palette = [theme.p1, 0x6366f1, theme.p2, 0x38bdf8];
          for (let i = 0; i < haze.length; i++) {
            const arm = i % 2;
            const step = Math.floor(i / 2);
            const dist = (0.08 + step * 0.11) * minDim;
            const angle = baseAngle + arm * Math.PI + step * 0.68;
            haze[i].position.set(width * 0.5 + Math.cos(angle) * dist, height * 0.5 + Math.sin(angle) * dist * 0.78);
            haze[i].width = baseW * (1.05 - step * 0.12);
            haze[i].height = baseH * (0.95 - step * 0.10);
            haze[i].tint = palette[i % palette.length];
            haze[i].alpha = step === 0 ? 0.18 : 0.13;
          }
          for (let arm = 0; arm < 2; arm++) {
            const start = baseAngle + arm * Math.PI;
            for (let s = 0; s < 14; s++) {
              const t0 = s / 14, t1 = (s + 1) / 14;
              const r0 = 1.8 + t0 * 11.5, r1 = 1.8 + t1 * 11.5;
              const a0 = start + t0 * 2.1, a1 = start + t1 * 2.1;
              ring.moveTo(15 + Math.cos(a0) * r0, 15 + Math.sin(a0) * r0)
                .lineTo(15 + Math.cos(a1) * r1, 15 + Math.sin(a1) * r1);
            }
          }
          ring.stroke({ color: theme.p1, width: 0.06, alpha: 0.20 });
        } else if (preset === 'nebula-ring') {
          const offset = nextRand() * TAU;
          const palette = [theme.p1, 0x38bdf8, 0x8b5cf6, theme.p2];
          for (let i = 0; i < haze.length; i++) {
            if (i === 0) {
              haze[i].position.set(width * 0.5, height * 0.5);
              haze[i].width = baseW * 0.7; haze[i].height = baseH * 0.7;
              haze[i].tint = 0x1e1b4b; haze[i].alpha = 0.10;
            } else {
              const a = offset + ((i - 1) * TAU) / (haze.length - 1);
              haze[i].position.set(width * 0.5 + Math.cos(a) * minDim * 0.34, height * 0.5 + Math.sin(a) * minDim * 0.28);
              haze[i].width = baseW * 0.78; haze[i].height = baseH * 0.72;
              haze[i].tint = palette[i % palette.length]; haze[i].alpha = 0.15;
            }
          }
          ring.circle(15, 15, 8.6).stroke({ color: theme.p1, width: 0.07, alpha: 0.18 })
            .circle(15, 15, 10.8).stroke({ color: theme.p2, width: 0.05, alpha: 0.14 });
        } else if (preset === 'twin-archipelago') {
          const tilt = (nextRand() - 0.5) * 0.6;
          for (let i = 0; i < haze.length; i++) {
            const side = i < 4 ? -1 : 1;
            const jx = (nextRand() - 0.5) * 0.18;
            const jy = (nextRand() - 0.5) * 0.26;
            haze[i].position.set(width * (0.5 + side * 0.28 + jx), height * (0.5 + side * tilt * 0.3 + jy));
            haze[i].width = baseW * (0.75 + nextRand() * 0.35);
            haze[i].height = baseH * (0.72 + nextRand() * 0.35);
            haze[i].tint = side < 0 ? (i % 2 ? 0x38bdf8 : theme.p1) : (i % 2 ? 0xa855f7 : theme.p2);
            haze[i].alpha = 0.14;
          }
          ring.moveTo(15, 2).lineTo(15, 28).stroke({ color: 0x64748b, width: 0.05, alpha: 0.14 });
        } else if (preset === 'singularity-void') {
          const palette = [theme.p2, 0x6e43df, theme.p1, 0x4c1d95];
          for (let i = 0; i < haze.length; i++) {
            const a = (i * TAU) / haze.length + nextRand() * 0.4;
            const d = (0.08 + (i % 3) * 0.11) * minDim;
            haze[i].position.set(width * 0.5 + Math.cos(a) * d, height * 0.5 + Math.sin(a) * d * 0.72);
            haze[i].width = baseW * (0.65 + (i % 2) * 0.35);
            haze[i].height = baseH * (0.65 + (i % 2) * 0.3);
            haze[i].tint = palette[i % palette.length];
            haze[i].alpha = i < 4 ? 0.17 : 0.11;
          }
          for (let i = 0; i < 8; i++) ring.ellipse(15, 15, 1.8 + i * 0.27, 0.85 + i * 0.19)
            .stroke({ color: i % 2 ? theme.p1 : 0xb492ff, width: 0.07, alpha: 0.65 / (1 + i * 0.35) });
          ring.circle(15, 15, 0.8).fill(0x010207).stroke({ color: 0xb492ff, alpha: 0.45, width: 0.06 });
        } else {
          // random / default seeded nebula
          const palette = [theme.p1, 0x6e43df, theme.p2, 0x0ea5e9];
          for (let i = 0; i < haze.length; i++) {
            haze[i].position.set(width * (0.12 + nextRand() * 0.76), height * (0.14 + nextRand() * 0.72));
            haze[i].width = baseW * (0.7 + nextRand() * 0.55);
            haze[i].height = baseH * (0.68 + nextRand() * 0.55);
            haze[i].tint = palette[i % palette.length];
            haze[i].alpha = 0.11 + nextRand() * 0.07;
          }
        }
      }

      const resize = () => {
        width = Math.max(1, node.clientWidth); height = Math.max(1, node.clientHeight);
        app.renderer.resize(width, height);
        fit = Math.min(width, height) / 33;
        sky.clear();
        let skySeed = 781;
        for (let i = 0; i < 260; i++) {
          skySeed = (Math.imul(skySeed, 1664525) + 1013904223) >>> 0;
          const x = (skySeed / 4294967296) * (width + 160) - 80;
          skySeed = (Math.imul(skySeed, 1664525) + 1013904223) >>> 0;
          sky.circle(x, (skySeed / 4294967296) * (height + 160) - 80, i % 9 === 0 ? 1.3 : 0.65)
            .fill({ color: i % 3 ? 0xd9edff : 0x87bbfc, alpha: 0.23 + (i % 7) * 0.07 });
        }
        updateBackdrop(latest.current.themeId, latest.current.preset, latest.current.seed);
      };
      resize();
      const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(node);

      const getPlanet = (id: number) => latest.current.snapshot.planets[id];
      const hit = (x: number, y: number) => {
        const wx = (x - cx) / scale, wy = (y - cy) / scale;
        let best: Planet | undefined, nearest = Infinity;
        const list = latest.current.snapshot.planets;
        for (let i = 0; i < list.length; i++) {
          const p = list[i], d = Math.hypot(wx - p.x, wy - p.y);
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
        if (!pan && (!latest.current.onSelect && !latest.current.onSend || latest.current.snapshot.winner !== null)) return;
        ev.preventDefault(); canvas.focus({ preventScroll: true }); canvas.setPointerCapture(ev.pointerId); anchored = false;
        drag = { id: ev.pointerId, button: ev.button, x, y, source, pan, panX: targetX, panY: targetY, moved: false };
        setHover(pan ? undefined : source?.id, true);
        setTooltip(null);
      };
      const move = (ev: PointerEvent) => {
        const { x, y } = coordinates(ev);
        if (!drag) {
          const planet = hit(x, y);
          setHover(planet?.id);
          setTooltip(planet ? { x: Math.min(x + 12, Math.max(0, width - 153)),
            y: previewTarget ? Math.min(y + 16, height - 86) : Math.max(4, y - 52), planet } : null);
          canvas.style.cursor = planet ? 'pointer' : 'crosshair';
          return;
        }
        if (drag.id !== ev.pointerId) return;
        const dx = x - drag.x, dy = y - drag.y;
        const beganDrag = !drag.moved && Math.hypot(dx, dy) > 5;
        if (beganDrag) drag.moved = true;
        if (drag.pan) { targetX = drag.panX + dx; targetY = drag.panY + dy; return; }
        const target = hit(x, y);
        setHover(drag.moved && drag.button === 0 && drag.source?.owner !== 1 ? undefined : target?.id, beganDrag);
        gesture.clear();
        if (!drag.moved || drag.button !== 0) return;
        const color = THEMES[latest.current.themeId].p1;
        if (drag.source?.owner === 1 && !target) gesture.moveTo(drag.x, drag.y).lineTo(x, y).stroke({ color, alpha: 0.65, width: 1 });
        else if (!drag.source) gesture.rect(Math.min(x, drag.x), Math.min(y, drag.y), Math.abs(dx), Math.abs(dy))
          .fill({ color, alpha: 0.15 }).stroke({ color, width: 1 });
      };
      const end = (ev: PointerEvent) => {
        if (!drag || drag.id !== ev.pointerId) return;
        const start = drag; drag = null; gesture.clear();
        if (ev.type !== 'pointerup') { setHover(undefined, true); return; }
        const { x, y } = coordinates(ev), target = hit(x, y);
        setHover(target?.id, true);
        if (start.pan) return;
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
      const leave = () => { setHover(undefined); setTooltip(null); };
      const context = (ev: Event) => ev.preventDefault();
      const events = new AbortController(), signal = events.signal;
      canvas.addEventListener('wheel', wheel, { passive: false, signal });
      canvas.addEventListener('pointerdown', down, { signal }); canvas.addEventListener('pointermove', move, { signal });
      canvas.addEventListener('pointerup', end, { signal }); canvas.addEventListener('pointercancel', end, { signal });
      canvas.addEventListener('lostpointercapture', end, { signal });
      canvas.addEventListener('pointerleave', leave, { signal }); canvas.addEventListener('contextmenu', context, { signal });

      function setHover(id: number | undefined, force = false) {
        if (hoverId === id && !force) return;
        hoverId = id;
        updatePreview(latest.current);
      }

      function updatePreview(p: Props) {
        const target = hoverId === undefined ? undefined : getPlanet(hoverId);
        const selected = p.selected ?? emptySelection;
        const direct = drag?.moved && drag.button === 0 ? drag.source : undefined;
        const only = direct?.owner === 1 && !selected.has(direct.id) ? direct.id : undefined;
        const previousCount = routeCount;
        routeCount = 0;
        let total = 0, soon = Infinity, late = 0;
        if (target && p.onSend && p.snapshot.winner === null && (selected.size || only !== undefined)) {
          const targetSlot = p.slotOwners?.[target.id];
          const isAlly = targetSlot === 2;
          const actionLabel = isAlly ? '增援友军' : actionLabels[target.owner];
          const color = isAlly ? 0x4ade80 : actionColors[target.owner];
          for (const source of p.snapshot.planets) {
            if (source.owner !== 1 || source.id === target.id || (only === undefined ? !selected.has(source.id) : source.id !== only)) continue;
            const ships = Math.floor((source.ships - (reservedById.get(source.id) ?? 0)) * (p.sendRatio ?? 0.5));
            if (ships <= 0) continue;
            let eta = planetDistance(source, target);
            if (wonderById.get(source.id)?.type === 'warp-gate') eta = Math.max(1, Math.ceil(eta / 2));
            total += ships; soon = Math.min(soon, eta); late = Math.max(late, eta);
            const dx = target.x - source.x, dy = target.y - source.y, d = Math.hypot(dx, dy);
            if (d === 0) continue;
            const inset = radius(source) + 0.18, length = d - inset - radius(target) - 0.25;
            if (length < 0.15) continue;
            let route = routePool[routeCount];
            if (!route) {
              const root = new Container(), line = new Sprite(Texture.WHITE), head = new Sprite(arrow), pulse = new Sprite(glow);
              line.anchor.set(0, 0.5); line.alpha = 0.50;
              head.anchor.set(1, 0.5); head.scale.set(0.031);
              pulse.anchor.set(0.5); pulse.height = 0.23;
              root.addChild(line, pulse, head); routes.addChild(root);
              route = { root, line, arrow: head, pulse, length };
              routePool.push(route);
            }
            routeCount++;
            route.length = length;
            route.root.visible = true; route.root.position.set(source.x + dx / d * inset, source.y + dy / d * inset);
            route.root.rotation = Math.atan2(dy, dx);
            route.line.width = length; route.line.height = 0.095;
            route.arrow.x = length; route.arrow.tint = route.line.tint = route.pulse.tint = color;
            route.pulse.width = Math.min(1.65, length * 0.75);
          }
          if (total > 0) {
            const eta = soon === late ? String(late) : `${soon}–${late}`;
            // Relics and daily mutators aren't part of the canvas props.
            badgeText.text = `+${total} 舰  ·  ${p.wonders ? '≈' : ''}${eta} 回合  ·  ${actionLabel}`;
            badgeBg.tint = color;
          }
        }
        for (let i = routeCount; i < previousCount; i++) routePool[i].root.visible = false;
        previewTarget = total > 0 ? target : undefined;
        badge.visible = previewTarget !== undefined;
      }

      function createPlanetView(): PlanetView {
        const root = new Container(), orbit = new Container(), countdown = new Container();
        const selectionHalo = centered(halo, root), gold = centered(crown, root);
        const wonderRing = centered(Texture.EMPTY, root), surface = centered(skinSurfaces.terrestrial[0], root);
        root.addChild(orbit);
        const label = new Text({ style: { fontFamily: 'monospace', fontWeight: 'bold', fontSize: 23, fill: 0xf5fbff,
          stroke: { color: 0x081022, width: 4, join: 'round' } } });
        label.anchor.set(0.5); label.scale.set(0.023); root.addChild(label);
        const counter = new Text({ style: { fontFamily: uiFont, fontSize: 10, fontWeight: 'bold', fill: 0xffced9 } });
        counter.anchor.set(0.5);
        countdown.addChild(new Graphics().roundRect(-19, -8, 38, 16, 5).fill(0x250b1b)
          .roundRect(-19, -8, 38, 16, 5).stroke({ width: 1, color: 0xff688c }), counter);
        root.addChild(countdown); planets.addChild(root);
        return { root, surface, halo: selectionHalo, crown: gold, orbit, pips: [], wonderRing, label, countdown, counter, radius: 0, phase: 0 };
      }

      function createFlight(): Flight {
        const root = new Container();
        const aura = centered(glow, root), exhaust = centered(glow, root);
        const ships = Array.from({ length: 5 }, () => centered(Texture.EMPTY, root));
        fleets.addChild(root);
        return { root, ships, exhaust, aura, id: 0, x: 0, y: 0, dx: 0, dy: 0, from: 0, to: 0, owner: 1, color: 0xffffff, tier: 0, arrived: false };
      }

      function rebuild(p: Props) {
        const { snapshot, themeId, fleetSkinId, planetSkinId = 'terrestrial', preset, seed, slotOwners, fleetSlots,
          selected = emptySelection, orders: queued = emptyOrders, wonders = emptyWonders, sendRatio = 0.5 } = p;
        const canSend = !!p.onSend;
        if (old === snapshot && themeId === lastTheme && fleetSkinId === lastSkin && planetSkinId === lastPlanetSkin &&
            preset === lastPreset && seed === lastSeed && slotOwners === lastSlotOwners && fleetSlots === lastFleetSlots &&
            selected === lastSelection && queued === lastOrders && wonders === lastWonders && sendRatio === lastRatio && canSend === lastCanSend) return;
        const theme = THEMES[themeId];
        const ownerColor = (owner: number) => owner === 1 ? theme.p1 : owner === 2 ? theme.p2 : theme.neutral;
        const slotColor = (slot: number) =>
          slot === 1 ? theme.p1 : slot === 2 ? 0x22c55e : slot === 3 ? theme.p2 : slot === 4 ? 0xf97316 : theme.neutral;
        const planetColor = (planet: Planet) => {
          const slot = slotOwners?.[planet.id];
          return slot !== undefined ? slotColor(slot) : ownerColor(planet.owner);
        };
        const fleetColor = (fleet: Fleet) => {
          const slot = fleetSlots?.[fleet.id];
          return slot !== undefined ? slotColor(slot) : ownerColor(fleet.owner);
        };
        if (themeId !== lastTheme || preset !== lastPreset || seed !== lastSeed || !old) {
          updateBackdrop(themeId, preset, seed);
        }
        if (lastWonders !== wonders) {
          wonderById.clear();
          for (const w of wonders) wonderById.set(w.planetId, w);
        }
        if (old !== snapshot || lastTheme !== themeId || lastPlanetSkin !== planetSkinId ||
            lastSlotOwners !== slotOwners || lastSelection !== selected || lastWonders !== wonders) {
          const skinList = skinSurfaces[planetSkinId] ?? skinSurfaces.terrestrial;
          for (let i = 0; i < snapshot.planets.length; i++) {
            const planet = snapshot.planets[i], r = radius(planet), c = planetColor(planet);
            const v = planetViews[i] ?? (planetViews[i] = createPlanetView());
            v.radius = r; v.phase = planet.id * 2.39996;
            v.root.visible = true; v.root.position.set(planet.x, planet.y);
            v.surface.texture = skinList[planet.id % skinList.length];
            // Preserve the owner hue without crushing the lit side of the sphere.
            v.surface.tint = liftTint(c, 0.23); v.surface.scale.set(r / 63);
            v.label.text = String(planet.ships);
            v.halo.visible = selected.has(planet.id);
            v.crown.visible = planet.growthRate >= 5; v.crown.scale.set((r + 0.11) / 44);
            const count = planet.growthRate, distance = r + 0.29;
            for (let j = 0; j < count; j++) {
              const point = v.pips[j] ?? (v.pips[j] = centered(pip, v.orbit));
              const a = j * TAU / count;
              point.position.set(distance * Math.cos(a), distance * Math.sin(a));
              point.scale.set(j === 0 ? 0.024 : 0.020); point.tint = liftTint(c, 0.54); point.visible = true;
            }
            for (let j = count; j < v.pips.length; j++) v.pips[j].visible = false;
            const w = wonderById.get(planet.id), countdown = w?.countdown ?? SUPERNOVA_COUNTDOWN;
            v.wonder = w?.type;
            v.wonderRing.visible = !!w;
            v.countdown.visible = w?.type === 'supernova';
            if (w) {
              v.wonderRing.texture = wonderTextures[w.type];
              v.wonderRing.scale.set((r + 0.46) / 45);
              v.wonderRing.rotation = 0; v.wonderRing.alpha = 1;
              if (w.type === 'supernova') v.counter.text = `☄️${countdown}`;
            }
          }
          for (let i = snapshot.planets.length; i < planetViews.length; i++) planetViews[i].root.visible = false;
        }
        if (lastOrders !== queued || lastTheme !== themeId || old !== snapshot) {
          orders.clear(); reservedById.clear();
          for (const order of queued) {
            reservedById.set(order.sourceId, (reservedById.get(order.sourceId) ?? 0) + order.ships);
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
        if (snapshot !== old) {
          const forward = p.animate !== false && old?.turn === snapshot.turn - 1;
          if (!forward) {
            shake = 0;
            for (const particle of pool) { particle.life = 0; particle.sprite.visible = false; }
          }
          next.clear();
          for (const f of snapshot.fleets) next.set(f.id, f);
          let impact = false, capture = false, launch = false;
          if (forward) {
            for (const [id, f] of prior) {
              if (next.has(id) || f.turnsRemaining !== 1) continue;
              const dest = getPlanet(f.destinationId);
              if (!dest || old?.planets[dest.id]?.owner === f.owner) continue;
              impact = true;
              for (let i = 0; i < 16; i++) {
                const a = Math.random() * Math.PI * 2, speed = 0.003 + Math.random() * 0.005;
                emit(dest.x, dest.y, Math.cos(a) * speed, Math.sin(a) * speed, fleetColor(f), 460);
              }
            }
            for (const planet of snapshot.planets) if (old?.planets[planet.id]?.owner !== planet.owner) {
              capture = true; shake = 5; emit(planet.x, planet.y, 0, 0, planetColor(planet), 620, true);
            }
          }
          for (const [id, view] of flightViews) if (!next.has(id) && !(forward && prior.get(id)?.turnsRemaining === 1)) {
            view.root.visible = false; flightPool.push(view); flightViews.delete(id);
          }
          activeFlights.length = 0;
          for (const f of next.values()) {
            if (forward && !prior.has(f.id)) launch = true;
            stageFlight(f, false, forward);
          }
          if (forward) for (const f of prior.values()) {
            if (!next.has(f.id) && f.turnsRemaining === 1) stageFlight(f, true, true);
          }
          if (launch) soundEngine.playLaunch();
          if (impact) soundEngine.playImpact();
          if (capture) soundEngine.playCapture();
          elapsed = forward ? 0 : Infinity;
          const reuse = prior; prior = next; next = reuse;
        }
        if (snapshot !== old || lastSkin !== fleetSkinId || lastTheme !== themeId || lastFleetSlots !== fleetSlots) {
          for (const view of activeFlights) {
            const slot = fleetSlots?.[view.id];
            view.color = slot !== undefined ? slotColor(slot) : ownerColor(view.owner);
            const { tier } = view;
            for (let i = 0; i < view.ships.length; i++) {
              const ship = view.ships[i];
              ship.visible = i < (tier === 0 ? 1 : tier === 1 ? 3 : 5);
              ship.texture = shipTextures[fleetSkinId];
              ship.tint = liftTint(view.color, i === 0 ? 0.64 : 0.38);
              ship.position.set(formationX[i] * (tier === 3 ? 1.25 : 1), formationY[i] * (tier === 3 ? 1.25 : 1));
              ship.scale.set(i === 0 ? tier === 3 ? 0.034 : 0.020 : tier === 3 ? 0.017 : 0.014);
            }
            view.aura.visible = tier === 3;
            view.aura.tint = view.color; view.aura.scale.set(0.018);
            view.exhaust.tint = view.color; view.exhaust.anchor.set(0.84, 0.5);
            view.exhaust.x = tier === 3 ? -0.46 : -0.24;
            view.exhaust.width = 0.78 + tier * 0.61; view.exhaust.height = 0.28 + tier * 0.23;
          }
        }
        old = snapshot; lastSkin = fleetSkinId; lastPlanetSkin = planetSkinId; lastTheme = themeId; lastPreset = preset; lastSeed = seed;
        lastSlotOwners = slotOwners; lastFleetSlots = fleetSlots; lastSelection = selected; lastOrders = queued;
        lastWonders = wonders; lastRatio = sendRatio; lastCanSend = canSend;
        updatePreview(p);
      }

      function stageFlight(f: Fleet, arrived: boolean, forward: boolean) {
        const a = getPlanet(f.sourceId), b = getPlanet(f.destinationId);
        if (!a || !b) return;
        let view = flightViews.get(f.id);
        if (!view) {
          view = flightPool.pop() ?? createFlight();
          flightViews.set(f.id, view);
        }
        const previous = prior.get(f.id);
        view.id = f.id;
        view.x = a.x; view.y = a.y; view.dx = b.x - a.x; view.dy = b.y - a.y;
        view.to = arrived ? 1 : 1 - f.turnsRemaining / f.totalTurns;
        view.from = forward ? previous ? 1 - previous.turnsRemaining / f.totalTurns : 0 : view.to;
        view.owner = f.owner; view.arrived = arrived;
        view.tier = f.ships >= 70 ? 3 : f.ships >= 30 ? 2 : f.ships >= 10 ? 1 : 0;
        view.root.visible = true; view.root.rotation = Math.atan2(view.dy, view.dx);
        activeFlights.push(view);
      }

      // Scene/text changes are committed above or in pointer handlers; frames only mutate pooled objects.
      app.ticker.add(ticker => {
        const p = latest.current;
        const dt = Math.min(ticker.deltaMS, 50), ease = 1 - Math.exp(-dt / 75);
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
        const time = ticker.lastTime * 0.001;
        for (let i = 0; i < p.snapshot.planets.length; i++) {
          const v = planetViews[i];
          v.orbit.rotation = time * 0.64 + v.phase;
          if (v.halo.visible) {
            const pulse = 0.5 + 0.5 * Math.sin(time * 4);
            v.halo.alpha = 0.57 + pulse * 0.43;
            v.halo.scale.set((v.radius + 0.31 + pulse * 0.10) / 44);
          }
          if (v.wonder === 'warp-gate') v.wonderRing.rotation = time * 1.05 + v.phase;
          else if (v.wonder === 'supernova') {
            const pulse = 0.5 + 0.5 * Math.sin(time * 5 + v.phase);
            v.wonderRing.alpha = 0.53 + 0.47 * pulse;
            v.wonderRing.scale.set((v.radius + 0.38 + 0.12 * pulse) / 45);
            v.countdown.scale.set(1 / scale);
            v.countdown.position.set(0, v.radius + 0.45 + 9 / scale);
          }
        }
        for (let i = 0; i < routeCount; i++) {
          const route = routePool[i], phase = (time * 2.8 / route.length + i * 0.19) % 1;
          route.pulse.x = phase * route.length;
          route.pulse.alpha = Math.min(1, phase * 9, (1 - phase) * 9);
        }
        if (previewTarget) {
          const x = previewTarget.x * scale + cx, y = previewTarget.y * scale + cy;
          const offset = (radius(previewTarget) + 0.57) * scale + 9;
          const badgeScale = Math.min(1, width / 232), margin = 116 * badgeScale;
          badge.scale.set(badgeScale);
          badge.position.set(Math.max(margin, Math.min(width - margin, x)),
            Math.max(34, Math.min(height - 7, y - offset >= 34 ? y - offset : y + offset + 26)));
        }
        for (let i = 0; i < activeFlights.length; i++) {
          const f = activeFlights[i];
          if (progress === 1 && f.arrived) { f.root.visible = false; continue; }
          const t = f.from + (f.to - f.from) * progress;
          const x = f.x + f.dx * t, y = f.y + f.dy * t;
          f.root.position.set(x, y);
          const flicker = 0.5 + 0.5 * Math.sin(time * 24 + i * 2.4);
          f.exhaust.alpha = 0.29 + f.tier * 0.15 + flicker * 0.16;
          if (f.tier === 3) f.aura.alpha = 0.54 + flicker * 0.27;
          if (spark && progress < 1 && p.animate !== false) {
            const vx = -f.dx * 0.00013, vy = -f.dy * 0.00013;
            emit(x, y, vx, vy, f.color, 200 + f.tier * 60);
            if (f.tier >= 2) emit(x, y, vx - vy * 0.33, vy + vx * 0.33, f.color | 0x909090, 290);
            if (f.tier === 3) emit(x, y, vx + vy * 0.33, vy - vx * 0.33, 0xcdedff, 330);
          }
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
        for (const tex of [...Object.values(skinSurfaces).flat(), halo, crown, pip, arrow, ...Object.values(shipTextures), ...Object.values(wonderTextures)]) tex.destroy(true);
      };
      sync.current = () => rebuild(latest.current);
      sync.current();
    }
    void mount(el).catch(() => {
      if (cleanup) { cleanup(); cleanup = undefined; }
      else if (app.renderer) app.destroy(true, { children: true });
      if (!disposed) { reset.current = sync.current = () => {}; setError(true); }
    });
    return () => { disposed = true; reset.current = sync.current = () => {}; cleanup?.(); };
  }, []);

  const hovered = tooltip && props.snapshot.planets[tooltip.planet.id];
  const hoveredSlot = hovered && props.slotOwners?.[hovered.id];
  const hoveredOwner = hoveredSlot === 2 ? '友军' : hoveredSlot === 3 ? '红方' : hoveredSlot === 4 ? '橙方' : hovered ? ['中立', '蓝方', '红方'][hovered.owner] : '';
  return <div className="space-canvas" ref={host}>
    {error && <p className="canvas-error" role="alert">无法启动 WebGL 星图。请检查浏览器的硬件加速设置。</p>}
    <div className="canvas-tag"><span className="status-dot" /> 星图战术视图</div>
    <button className="camera-reset" onClick={() => reset.current()}>⌖ 重置镜头</button>
    {props.onSend && <div style={{ position: 'absolute', left: 8, bottom: 8, maxWidth: 'calc(100% - 16px)',
      boxSizing: 'border-box', padding: '4px 8px', background: '#091323e8', border: '1px solid #55718a88',
      borderRadius: 6, color: '#c6d9eb', font: '11px/1.45 system-ui, sans-serif', pointerEvents: 'none' }}>
      左键/框选己方星球 · 点击/右键目标发兵 · 1-4改比例 · 滚轮缩放{' '}
      <b style={{ color: THEMES[props.themeId].accent }}>· {Math.round((props.sendRatio ?? 0.5) * 100)}%</b>
    </div>}
    {tooltip && hovered && <div className="planet-tooltip" style={{ left: tooltip.x, top: tooltip.y }}>
      星球 #{hovered.id} · {hoveredOwner}<br />{hovered.ships} 舰 · 产能 +{hovered.growthRate}
    </div>}
  </div>;
}