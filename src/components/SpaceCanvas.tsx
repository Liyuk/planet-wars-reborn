import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { planetDistance } from '../core/engine';
import { THEMES, type FleetSkinId, type PlanetSkinId, type ThemeId } from '../core/progression';
import { FOG_JAMMING_CLOSE_RANGE, getSpireRouteInfo, isFleetVisibleToPlayer, SUPERNOVA_COUNTDOWN, type PlanetWonder, type SpireTopology } from '../core/roguelike';
import type { Fleet, GameState, Order, Planet, TurnSnapshot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { soundEngine } from '../utils/sound';
import type { Preset } from './gameSetup';
import { MapToolbar, type RenderMode } from './MapToolbar';

interface Props {
  snapshot: TurnSnapshot;
  themeId: ThemeId;
  fleetSkinId: FleetSkinId;
  planetSkinId?: PlanetSkinId;
  preset?: Preset;
  seed?: number;
  playerColor?: number;
  backdropId?: string;
  slotOwners?: Readonly<Record<number, 0 | 1 | 2 | 3 | 4>>;
  fleetSlots?: Readonly<Record<number, 1 | 2 | 3 | 4>>;
  turnMs?: number;
  animate?: boolean;
  selected?: ReadonlySet<number>;
  orders?: readonly Order[];
  wonders?: readonly PlanetWonder[];
  topology?: SpireTopology;
  planetHeatmap?: Readonly<Record<number, number>>;
  sendRatio?: number;
  guideArrow?: { fromId: number; toId: number } | null;
  callout?: { id: number; text: string; tone?: 'blue' | 'gold' | 'red' } | null;
  skillEffect?: { id: number; type: 'warp-surge' | 'emp-freeze' | 'mobilize'; targets: Array<{ x: number; y: number; z?: number }> } | null;
  onSelect?: (ids: number[], additive: boolean) => void;
  onSend?: (sources: readonly number[], target: number, ratio: number) => void;
}

export type SpaceCanvasProps = Props;

type RenderToggle = {
  renderMode?: RenderMode;
  onToggleRenderMode?: () => void;
};

const RENDER_MODE_KEY = 'pw_render_mode_v1';
const SpaceCanvas3D = lazy(() => import('./SpaceCanvas3D'));

function readRenderMode(): RenderMode {
  try {
    const saved = localStorage.getItem(RENDER_MODE_KEY);
    if (saved === '2d' || saved === '3d') return saved;
  } catch {
    // Storage unavailable — keep the 3D default.
  }
  return '3d';
}

function writeRenderMode(mode: RenderMode) {
  try {
    localStorage.setItem(RENDER_MODE_KEY, mode);
  } catch {
    // Storage unavailable.
  }
}

class Canvas3DBoundary extends Component<{ onError: () => void; children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  componentDidCatch(): void {
    this.props.onError();
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

function GalacticLoading({ onToggle }: { onToggle: () => void }) {
  const { t } = useI18n();
  return (
    <div className="space-canvas" aria-busy="true">
      <div className="canvas-tag"><span className="status-dot" /> {t('三维银河星图', 'Galactic Star Map')}</div>
      <p className="canvas-error">{t('正在加载三维星图…', 'Loading 3D star map…')}</p>
      <MapToolbar
        zoom={1}
        isPanned={false}
        panMode={false}
        renderMode="3d"
        onZoomIn={() => {}} 
        onZoomOut={() => {}} 
        onReset={() => {}} 
        onTogglePan={() => {}} 
        onToggleRenderMode={onToggle}
      />
    </div>
  );
}
interface Particle { sprite: Sprite; life: number; ttl: number; vx: number; vy: number; ring: boolean }
interface Flight {
  root: Container; ships: Sprite[]; exhaust: Sprite; aura: Sprite;
  id: number; x: number; y: number; dx: number; dy: number; from: number; to: number;
  owner: 1 | 2; color: number; tier: number; arrived: boolean;
}
interface PlanetView {
  root: Container; surface: Sprite; idRing: Sprite; halo: Sprite; crown: Sprite; orbit: Container; pips: Sprite[];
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
const actionLabelsEn = ['Capture Neutral', 'Reinforce', 'Attack Enemy'];
const actionColors = [0xfbd681, 0x8ceeff, 0xff819c];
const uiFont = 'system-ui, sans-serif';
const NEUTRAL_COLOR = 0x94a3b8;
const liftTint = (color: number, white: number) => {
  const keep = 1 - white, bias = white * 255;
  return (((color >>> 16) * keep + bias) << 16) | ((((color >>> 8) & 255) * keep + bias) << 8) | (((color & 255) * keep + bias) | 0);
};

function bakePlanetSkin(skin: PlanetSkinId, variant: number) {
  const size = skin === 'dyson-ring' || skin === 'saturn-halo' || skin === 'quantum-orb' ? 160 : 128;
  const half = size / 2;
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

  if (skin === 'volcanic-forge') {
    const r = half - 3;
    ctx.save();
    ctx.beginPath(); ctx.arc(half, half, r, 0, TAU); ctx.clip();
    const crust = ctx.createRadialGradient(half - 14, half - 14, 4, half, half, r);
    crust.addColorStop(0, '#3a343b');
    crust.addColorStop(0.55, '#1e1a20');
    crust.addColorStop(1, '#0c0a0e');
    ctx.fillStyle = crust;
    ctx.fillRect(0, 0, size, size);

    // Glowing magma crack lines (bright white/warm core so tinting preserves owner/neutral hue)
    const rot = variant * 0.55;
    ctx.translate(half, half);
    ctx.rotate(rot);
    for (let pass = 0; pass < 2; pass++) {
      ctx.strokeStyle = pass === 0 ? 'rgba(255, 224, 184, 0.48)' : '#ffffff';
      ctx.lineWidth = pass === 0 ? 5.2 : 1.9;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6 + Math.sin(variant + i) * 0.2;
        const midR = r * (0.42 + 0.14 * Math.cos(i * 1.9 + variant));
        const endR = r * 0.96;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 6, Math.sin(a) * 6);
        ctx.lineTo(Math.cos(a + 0.22) * midR, Math.sin(a + 0.22) * midR);
        ctx.lineTo(Math.cos(a - 0.12) * endR, Math.sin(a - 0.12) * endR);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.38, 0.4, 2.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.62, 3.3, 5.1);
      ctx.stroke();
    }
    ctx.restore();
    // Warm ember rim
    ctx.beginPath(); ctx.arc(half, half, r - 1, 0, TAU);
    ctx.strokeStyle = 'rgba(255, 232, 200, 0.45)'; ctx.lineWidth = 5; ctx.stroke();
    ctx.beginPath(); ctx.arc(half, half, r - 0.5, 0, TAU);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.0; ctx.stroke();
    return Texture.from(canvas);
  }

  if (skin === 'saturn-halo') {
    const coreR = 48;
    const tilt = -0.42 + (variant - 2) * 0.12;
    const drawTwinRings = (front: boolean) => {
      ctx.save();
      ctx.translate(half, half);
      ctx.rotate(tilt);
      const startA = front ? 0 : Math.PI;
      const endA = front ? Math.PI : TAU;
      ctx.beginPath();
      ctx.ellipse(0, 0, 75, 23, 0, startA, endA);
      ctx.strokeStyle = front ? 'rgba(255, 255, 255, 0.72)' : 'rgba(220, 232, 245, 0.38)';
      ctx.lineWidth = front ? 5.5 : 4.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, 64, 18, 0, startA, endA);
      ctx.strokeStyle = front ? 'rgba(255, 255, 255, 0.52)' : 'rgba(200, 218, 236, 0.28)';
      ctx.lineWidth = front ? 3.2 : 2.5;
      ctx.stroke();
      ctx.restore();
    };
    drawTwinRings(false);
    ctx.save();
    ctx.beginPath(); ctx.arc(half, half, coreR, 0, TAU); ctx.clip();
    const gas = ctx.createRadialGradient(half - 16, half - 16, 4, half, half, coreR);
    gas.addColorStop(0, '#ffffff');
    gas.addColorStop(0.55, '#b8c7d9');
    gas.addColorStop(1, '#263347');
    ctx.fillStyle = gas;
    ctx.fillRect(0, 0, size, size);
    // Subtle atmospheric latitude bands
    ctx.translate(half, half);
    ctx.rotate(tilt);
    for (const [yOff, h, alpha] of [
      [-24, 6, 0.18], [-11, 7, 0.24], [3, 8, 0.16], [17, 6, 0.26], [30, 5, 0.18],
    ] as const) {
      ctx.fillStyle = `rgba(12, 18, 32, ${alpha})`;
      ctx.fillRect(-coreR, yOff, coreR * 2, h);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(-coreR, yOff + h, coreR * 2, 1.5);
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(half, half, coreR, 0, TAU);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'; ctx.lineWidth = 1.4; ctx.stroke();
    drawTwinRings(true);
    return Texture.from(canvas);
  }

  if (skin === 'quantum-orb') {
    const coreR = 44;
    const sphere = ctx.createRadialGradient(half - 10, half - 10, 3, half, half, coreR);
    sphere.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    sphere.addColorStop(0.32, 'rgba(215, 238, 255, 0.65)');
    sphere.addColorStop(0.72, 'rgba(72, 108, 148, 0.36)');
    sphere.addColorStop(1, 'rgba(18, 32, 54, 0.85)');
    ctx.beginPath(); ctx.arc(half, half, coreR, 0, TAU);
    ctx.fillStyle = sphere; ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)'; ctx.lineWidth = 1.8; ctx.stroke();

    // Bright inner core dot
    const pulse = ctx.createRadialGradient(half, half, 1, half, half, 16);
    pulse.addColorStop(0, '#ffffff');
    pulse.addColorStop(0.45, 'rgba(255, 255, 255, 0.85)');
    pulse.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = pulse;
    ctx.beginPath(); ctx.arc(half, half, 16, 0, TAU); ctx.fill();

    // Dual crossed orbital ellipses
    const baseRot = (variant - 2) * 0.16;
    for (const angle of [baseRot + 0.58, baseRot - 0.58]) {
      ctx.save();
      ctx.translate(half, half);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(0, 0, 71, 24, 0, 0, TAU);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, 71, 24, 0, 0, TAU);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(71, 0, 3.6, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(-71, 0, 3.6, 0, TAU); ctx.fill();
      ctx.restore();
    }
    return Texture.from(canvas);
  }

  if (skin === 'citadel-hex') {
    const r = 55;
    const rot = -Math.PI / 2 + (variant % 2) * (Math.PI / 6);
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * TAU) / 6;
      pts.push({ x: half + r * Math.cos(a), y: half + r * Math.sin(a) });
    }
    // Faceted hexagonal armor plating
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      const a = rot + ((i + 0.5) * TAU) / 6;
      const light = 0.5 + 0.5 * (-0.55 * Math.cos(a) - 0.65 * Math.sin(a));
      const shade = Math.round(62 + light * 155);
      ctx.beginPath();
      ctx.moveTo(half, half);
      ctx.lineTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[j].x, pts[j].y);
      ctx.closePath();
      ctx.fillStyle = `rgb(${shade}, ${Math.min(255, shade + 8)}, ${Math.min(255, shade + 18)})`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    // Outer hex rim
    ctx.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    // Inner armored bastion ring
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * TAU) / 6;
      const x = half + 26 * Math.cos(a), y = half + 26 * Math.sin(a);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    // 6 turret ticks around the perimeter
    for (let i = 0; i < 6; i++) {
      const a = rot + (i * TAU) / 6;
      ctx.save();
      ctx.translate(half + (r + 1) * Math.cos(a), half + (r + 1) * Math.sin(a));
      ctx.rotate(a);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-4, -3.5, 9, 7);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-4, -3.5, 9, 7);
      ctx.restore();
    }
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
  } else if (skin === 'crescent') {
    // Curved sweeping crescent blade with inner plasma edge
    g.poly([17, 0, 5, 10, -11, 14, -15, 11, -3, 5, -7, 0, -3, -5, -15, -11, -11, -14, 5, -10]).fill(0xc1dbee);
    g.poly([14, 0, 4, 8, -10, 12, -4, 3]).fill(0x4c6c8c);
    g.poly([14, 0, 4, -8, -10, -12, -4, -3]).fill(0x87adca);
    g.poly([13, 0, 2, 5, -5, 0, 2, -5]).stroke({ width: 1.5, color: 0xf4fbff });
  } else if (skin === 'valkyrie') {
    // Forward-swept twin-wing interceptor with twin engine dots
    g.poly([18, 0, 7, 3, 13, 11, 4, 13, -11, 7, -14, 2, -14, -2, -11, -7, 4, -13, 13, -11, 7, -3]).fill(0xc1dbee);
    g.poly([12, 0, 11, 10, 4, 11, -9, 5]).fill(0x4c6c8c);
    g.poly([12, 0, 11, -10, 4, -11, -9, -5]).fill(0x87adca);
    g.circle(-12, 4.5, 2.2).fill(0xffffff).circle(-12, -4.5, 2.2).fill(0xffffff);
  } else if (skin === 'trident') {
    // 3-pronged heavy cruiser hull with central spear
    g.poly([22, 0, 8, 3, 14, 9, 4, 11, -12, 11, -15, 5, -11, 2, -11, -2, -15, -5, -12, -11, 4, -11, 14, -9, 8, -3]).fill(0xc1dbee);
    g.poly([19, 0, 6, 2, -10, 3, -10, -3, 6, -2]).fill(0x87adca);
    g.poly([12, 8, 2, 9, -11, 9, -13, 6]).fill(0x4c6c8c);
    g.poly([12, -8, 2, -9, -11, -9, -13, -6]).fill(0x87adca);
  } else if (skin === 'phoenix') {
    // Wide swept feathered wings + glowing tail plume
    g.poly([19, 0, 6, 4, -2, 14, -11, 13, -6, 7, -14, 6, -9, 2, -17, 0, -9, -2, -14, -6, -6, -7, -11, -13, -2, -14, 6, -4]).fill(0xc1dbee);
    g.poly([12, 0, -1, 12, -9, 11, -4, 4]).fill(0x4c6c8c);
    g.poly([12, 0, -1, -12, -9, -11, -4, -4]).fill(0x87adca);
    g.poly([-8, 0, -15, 3, -20, 0, -15, -3]).fill(0xfef08a);
  } else {
    // starwing
    g.poly([17, 0, 5, 4, -6, 13, -14, 8, -9, 2, -14, 0, -9, -2, -14, -8, -6, -13, 5, -4]).fill(0xc1dbee);
    g.poly([10, 0, -6, 11, -12, 8, -5, 1]).fill(0x4c6c8c);
    g.poly([10, 0, -6, -11, -12, -8, -5, -1]).fill(0x87adca);
  }
  g.poly([10, 0, 0, 2.4, -7, 0, 0, -2.4]).fill(0xf4fbff)
    .ellipse(-11, 0, 5.4, 2.5).fill(0x81d8ff)
    .ellipse(-12, 0, 3.8, 1.1).fill(0xffffff);
  // A common pivot for all silhouettes and their exhaust.
  g.rect(-24, -15, 48, 30).fill({ color: 0xffffff, alpha: 0 });
  return texture(app, g);
}

function texture(app: Application, g: Graphics) {
  const result = app.renderer.generateTexture(g);
  g.destroy();
  return result;
}

type ResolvedBackdropId = 'deep-cosmos' | 'carina-nebula' | 'crab-remnant' | 'andromeda-core' | 'event-horizon';

function resolveBackdropId(backdropId: string | undefined, preset: Preset | undefined): ResolvedBackdropId {
  if (backdropId === 'deep-cosmos' || backdropId === 'carina-nebula' || backdropId === 'crab-remnant' ||
      backdropId === 'andromeda-core' || backdropId === 'event-horizon') {
    return backdropId;
  }
  if (preset === 'spiral-galaxy') return 'andromeda-core';
  if (preset === 'nebula-ring') return 'carina-nebula';
  if (preset === 'singularity-void') return 'event-horizon';
  if (preset === 'twin-archipelago') return 'crab-remnant';
  return 'deep-cosmos';
}

function bakeSectorBackdrop(vista: ResolvedBackdropId, preset: Preset | undefined, seedVal: number | undefined): Texture {
  const W = 1024, H = 640;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  let rng = ((seedVal ?? 42) ^ 0x9e3779b9) >>> 0;
  const tag = `${vista}:${preset ?? ''}`;
  for (let i = 0; i < tag.length; i++) rng = (Math.imul(rng ^ tag.charCodeAt(i), 1664525) + 1013904223) >>> 0;
  const rand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const paintCloud = (
    x: number, y: number, rx: number, ry: number, rot: number,
    stops: readonly [number, string][], composite: GlobalCompositeOperation = 'screen'
  ) => {
    ctx.save();
    ctx.globalCompositeOperation = composite;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, ry / Math.max(1, rx));
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    for (const [offset, color] of stops) grad.addColorStop(offset, color);
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, rx, 0, TAU); ctx.fill();
    ctx.restore();
  };

  const paintStars = (count: number, cx = W * 0.5, cy = H * 0.5, spreadX = W * 0.55, spreadY = H * 0.55,
    palette = ['#f8fafc', '#bae6fd', '#e0e7ff', '#fde68a', '#fbcfe8'], glowChance = 0.08) => {
    for (let i = 0; i < count; i++) {
      const r1 = (rand() + rand() - 1);
      const r2 = (rand() + rand() - 1);
      const x = cx + r1 * spreadX;
      const y = cy + r2 * spreadY;
      if (x < -10 || x > W + 10 || y < -10 || y > H + 10) continue;
      const col = palette[Math.floor(rand() * palette.length)];
      const size = 0.4 + Math.pow(rand(), 3) * 1.9;
      const alpha = 0.35 + rand() * 0.65;
      if (rand() < glowChance) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, size * 6.5);
        g.addColorStop(0, col);
        g.addColorStop(0.3, `${col}55`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, size * 6.5, 0, TAU); ctx.fill();
        if (size > 1.35) {
          ctx.save();
          ctx.strokeStyle = `${col}88`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(x - size * 5, y); ctx.lineTo(x + size * 5, y);
          ctx.moveTo(x, y - size * 5); ctx.lineTo(x, y + size * 5);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.globalAlpha = alpha;
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x, y, size, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  };

  const paintMilkyWay = (angle: number, c1: string, c2: string, dustStrength = 0.55) => {
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.rotate(angle);
    for (let i = 0; i < 9; i++) {
      const lx = (i - 4) * 135 + (rand() - 0.5) * 60;
      const ly = (rand() - 0.5) * 55;
      paintCloud(W * 0.5 + Math.cos(angle) * lx - Math.sin(angle) * ly,
        H * 0.5 + Math.sin(angle) * lx + Math.cos(angle) * ly,
        210 + rand() * 90, 75 + rand() * 45, angle + (rand() - 0.5) * 0.25,
        [[0, i % 2 ? c1 : c2], [0.55, 'rgba(30, 41, 82, 0.06)'], [1, 'rgba(0,0,0,0)']]);
    }
    // Dark dust lane occlusion
    ctx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 12; i++) {
      const dx = (i - 5.5) * 105 + (rand() - 0.5) * 40;
      const dy = (rand() - 0.5) * 28;
      const grad = ctx.createRadialGradient(dx, dy, 0, dx, dy, 95 + rand() * 65);
      grad.addColorStop(0, `rgba(2, 4, 12, ${dustStrength})`);
      grad.addColorStop(1, 'rgba(2, 4, 12, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.ellipse(dx, dy, 130, 32 + rand() * 20, (rand() - 0.5) * 0.2, 0, TAU); ctx.fill();
    }
    ctx.restore();
  };

  if (vista === 'deep-cosmos') {
    const bg = ctx.createRadialGradient(W * 0.48, H * 0.44, 40, W * 0.5, H * 0.5, W * 0.72);
    bg.addColorStop(0, '#091128'); bg.addColorStop(0.55, '#040816'); bg.addColorStop(1, '#020309');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    paintMilkyWay(-0.42 + (rand() - 0.5) * 0.2, 'rgba(56, 189, 248, 0.09)', 'rgba(99, 102, 241, 0.08)', 0.52);
    for (let i = 0; i < 3; i++) {
      const cx = W * (0.2 + rand() * 0.6), cy = H * (0.2 + rand() * 0.6);
      paintCloud(cx, cy, 170, 120, rand() * TAU, [[0, 'rgba(56, 189, 248, 0.11)'], [1, 'rgba(0,0,0,0)']]);
      paintStars(70, cx, cy, 110, 80, ['#e0f2fe', '#93c5fd', '#c7d2fe'], 0.14);
    }
    paintStars(340, W * 0.5, H * 0.5, W * 0.56, H * 0.56);
  } else if (vista === 'carina-nebula') {
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#04121d'); bg.addColorStop(0.5, '#0b0820'); bg.addColorStop(1, '#030b14');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    paintMilkyWay(-0.35, 'rgba(20, 184, 166, 0.13)', 'rgba(236, 72, 153, 0.12)', 0.45);
    const clouds: [number, number, number, number, string][] = [
      [0.28, 0.38, 280, 190, 'rgba(6, 182, 212, 0.22)'],
      [0.68, 0.46, 300, 210, 'rgba(236, 72, 153, 0.20)'],
      [0.48, 0.62, 250, 160, 'rgba(168, 85, 247, 0.17)'],
      [0.75, 0.25, 210, 150, 'rgba(45, 212, 191, 0.16)'],
      [0.22, 0.72, 220, 150, 'rgba(244, 63, 94, 0.14)'],
    ];
    for (const [fx, fy, rx, ry, col] of clouds) {
      paintCloud(W * fx, H * fy, rx, ry, rand() * TAU, [[0, col], [0.55, col.replace(/[\d.]+\)$/, '0.07)')], [1, 'rgba(0,0,0,0)']]);
    }
    // Dark cosmic dust pillars with bright ionized rims
    for (let p = 0; p < 3; p++) {
      const px = W * (0.26 + p * 0.24 + (rand() - 0.5) * 0.06);
      const pw = 36 + rand() * 26;
      const topY = H * (0.22 + rand() * 0.18);
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      const pGrad = ctx.createLinearGradient(px, topY, px, H);
      pGrad.addColorStop(0, 'rgba(6, 182, 212, 0.28)');
      pGrad.addColorStop(0.08, 'rgba(6, 10, 24, 0.88)');
      pGrad.addColorStop(1, 'rgba(3, 5, 14, 0.94)');
      ctx.fillStyle = pGrad;
      ctx.beginPath();
      ctx.moveTo(px - pw * 0.45, H);
      ctx.quadraticCurveTo(px - pw * 0.7, H * 0.65, px - pw * 0.35, topY + 20);
      ctx.quadraticCurveTo(px, topY - 12, px + pw * 0.35, topY + 24);
      ctx.quadraticCurveTo(px + pw * 0.75, H * 0.65, px + pw * 0.55, H);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    paintStars(120, W * 0.48, H * 0.44, 240, 160, ['#a5f3fc', '#f5d0fe', '#ffffff'], 0.16);
    paintStars(260);
  } else if (vista === 'crab-remnant') {
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.5, 20, W * 0.5, H * 0.5, W * 0.68);
    bg.addColorStop(0, '#180c18'); bg.addColorStop(0.45, '#090b1a'); bg.addColorStop(1, '#02040a');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const cx = W * (0.48 + (rand() - 0.5) * 0.08), cy = H * (0.48 + (rand() - 0.5) * 0.08);
    paintCloud(cx, cy, 290, 230, 0.2, [[0, 'rgba(34, 211, 238, 0.22)'], [0.45, 'rgba(249, 115, 22, 0.15)'], [1, 'rgba(0,0,0,0)']]);
    paintCloud(cx - 50, cy + 30, 220, 170, -0.4, [[0, 'rgba(239, 68, 68, 0.18)'], [1, 'rgba(0,0,0,0)']]);
    // Supernova filaments
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const filColors = ['#fb923c', '#f87171', '#22d3ee', '#fdba74'];
    for (let i = 0; i < 34; i++) {
      const a = (i / 34) * TAU + (rand() - 0.5) * 0.18;
      const len = 140 + rand() * 170;
      const cpx = cx + Math.cos(a + (rand() - 0.5) * 0.45) * len * 0.55;
      const cpy = cy + Math.sin(a + (rand() - 0.5) * 0.45) * len * 0.45;
      const ex = cx + Math.cos(a) * len, ey = cy + Math.sin(a) * len * 0.78;
      const col = filColors[i % filColors.length];
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.18 + rand() * 0.24;
      ctx.lineWidth = 3.2 + rand() * 2.8;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 14);
      ctx.quadraticCurveTo(cpx, cpy, ex, ey); ctx.stroke();
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    ctx.restore();
    paintCloud(cx, cy, 52, 52, 0, [[0, 'rgba(224, 242, 254, 0.75)'], [0.35, 'rgba(56, 189, 248, 0.28)'], [1, 'rgba(0,0,0,0)']]);
    paintStars(110, cx, cy, 240, 180, ['#67e8f9', '#fed7aa', '#ffffff'], 0.15);
    paintStars(240);
  } else if (vista === 'andromeda-core') {
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.5, 30, W * 0.5, H * 0.5, W * 0.7);
    bg.addColorStop(0, '#1a1106'); bg.addColorStop(0.5, '#070918'); bg.addColorStop(1, '#02030a');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const cx = W * 0.5, cy = H * 0.5, tilt = -0.34 + (rand() - 0.5) * 0.16;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.scale(1, 0.44);
    ctx.globalCompositeOperation = 'screen';
    // Outer blue-violet spiral arms
    for (let arm = 0; arm < 2; arm++) {
      for (let s = 0; s < 16; s++) {
        const t = s / 15;
        const a = arm * Math.PI + t * 2.9;
        const rad = 55 + t * 340;
        const gx = Math.cos(a) * rad, gy = Math.sin(a) * rad;
        const col = t < 0.35 ? 'rgba(251, 191, 36, 0.20)' : 'rgba(96, 165, 250, 0.16)';
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, 95 + t * 40);
        g.addColorStop(0, col); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(gx, gy, 95 + t * 40, 0, TAU); ctx.fill();
      }
    }
    // Golden galactic core bulge
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 220);
    core.addColorStop(0, 'rgba(254, 240, 138, 0.72)');
    core.addColorStop(0.25, 'rgba(245, 158, 11, 0.36)');
    core.addColorStop(0.6, 'rgba(180, 83, 9, 0.14)');
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.arc(0, 0, 220, 0, TAU); ctx.fill();
    ctx.restore();
    paintStars(130, cx, cy, 320, 150, ['#fef08a', '#93c5fd', '#ffffff'], 0.15);
    paintStars(260);
  } else {
    // event-horizon
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.5, 25, W * 0.5, H * 0.5, W * 0.68);
    bg.addColorStop(0, '#19051c'); bg.addColorStop(0.5, '#070412'); bg.addColorStop(1, '#010207');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    const cx = W * 0.5, cy = H * 0.5, tilt = -0.22 + (rand() - 0.5) * 0.14;
    paintCloud(cx, cy, 340, 200, tilt, [[0, 'rgba(147, 51, 234, 0.20)'], [0.5, 'rgba(220, 38, 38, 0.13)'], [1, 'rgba(0,0,0,0)']]);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.globalCompositeOperation = 'screen';
    // Gravitational lensing halo arc
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = i % 2 ? 'rgba(244, 63, 94, 0.32)' : 'rgba(192, 132, 252, 0.28)';
      ctx.lineWidth = 8 - i * 1.6;
      ctx.beginPath(); ctx.ellipse(0, 0, 108 + i * 14, 92 + i * 10, 0, 0, TAU); ctx.stroke();
    }
    // Back half of accretion disk
    for (let i = 0; i < 6; i++) {
      ctx.strokeStyle = i < 2 ? 'rgba(251, 113, 133, 0.48)' : 'rgba(168, 85, 247, 0.28)';
      ctx.lineWidth = 14 - i * 1.8;
      ctx.beginPath(); ctx.ellipse(0, 0, 145 + i * 32, 42 + i * 9, 0, Math.PI, TAU); ctx.stroke();
    }
    ctx.restore();
    // Pitch-black event horizon shadow + razor photon ring
    ctx.save();
    ctx.fillStyle = '#010104';
    ctx.beginPath(); ctx.arc(cx, cy, 74, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(253, 164, 175, 0.85)';
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(cx, cy, 75, 0, TAU); ctx.stroke();
    ctx.restore();
    // Front half of accretion disk
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 6; i++) {
      ctx.strokeStyle = i < 2 ? 'rgba(254, 205, 211, 0.56)' : 'rgba(225, 29, 72, 0.34)';
      ctx.lineWidth = 13 - i * 1.7;
      ctx.beginPath(); ctx.ellipse(0, 0, 145 + i * 32, 42 + i * 9, 0, 0, Math.PI); ctx.stroke();
    }
    ctx.restore();
    paintStars(260, W * 0.5, H * 0.5, W * 0.56, H * 0.56, ['#f8fafc', '#f5d0fe', '#fecdd3'], 0.08);
  }

  return Texture.from(canvas);
}

function SpaceCanvas2D(props: Props & RenderToggle) {
  const { lang, t } = useI18n();
  const langRef = useRef(lang);
  const latest = useRef(props);
  const host = useRef<HTMLDivElement>(null);
  const sync = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    latest.current = props;
    langRef.current = lang;
    host.current?.querySelector('canvas')?.setAttribute('aria-label', lang === 'en' ? 'Tactical Star Map' : '星图战术视图');
    sync.current();
  }, [props, lang]);
  const [error, setError] = useState(false);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; planet: Planet } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isPanned, setIsPanned] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const cameraRef = useRef({ zoom: 1, panX: 0, panY: 0, targetZoom: 1, targetPanX: 0, targetPanY: 0, panMode: false });

  const syncResetFlag = () => {
    const cam = cameraRef.current;
    setIsPanned(Math.abs(cam.targetPanX) > 1 || Math.abs(cam.targetPanY) > 1);
  };

  const handleZoomIn = () => {
    const cam = cameraRef.current;
    const prevZoom = cam.targetZoom;
    const nextZoom = Math.min(2.5, Number((prevZoom + 0.25).toFixed(2)));
    const ratio = nextZoom / prevZoom;
    cam.targetZoom = nextZoom;
    cam.targetPanX *= ratio;
    cam.targetPanY *= ratio;
    setZoom(nextZoom);
    syncResetFlag();
  };

  const handleZoomOut = () => {
    const cam = cameraRef.current;
    const prevZoom = cam.targetZoom;
    const nextZoom = Math.max(0.65, Number((prevZoom - 0.25).toFixed(2)));
    if (Math.abs(nextZoom - 1) < 0.001) {
      cam.targetZoom = 1;
      cam.targetPanX = 0;
      cam.targetPanY = 0;
    } else {
      const ratio = nextZoom / prevZoom;
      cam.targetZoom = nextZoom;
      cam.targetPanX *= ratio;
      cam.targetPanY *= ratio;
    }
    setZoom(nextZoom);
    syncResetFlag();
  };

  const handleResetCamera = () => {
    const cam = cameraRef.current;
    cam.targetZoom = 1;
    cam.targetPanX = 0;
    cam.targetPanY = 0;
    setZoom(1);
    setIsPanned(false);
  };

  const handleTogglePanMode = () => {
    setPanMode(prev => {
      const next = !prev;
      cameraRef.current.panMode = next;
      return next;
    });
  };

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
      canvas.setAttribute('aria-label', langRef.current === 'en' ? 'Tactical Star Map' : '星图战术视图');
      canvas.tabIndex = -1;
      const world = new Container(), stars = new Container(), nebula = new Container(), planets = new Container(), fleets = new Container(), particles = new Container();
      const ring = new Graphics(), topologyGfx = new Graphics(), orders = new Graphics(), guideGfx = new Graphics(), gesture = new Graphics();
      const fogLayer = new Container(), jammingOverlayGfx = new Graphics();
      const fogCanvas = document.createElement('canvas');
      fogCanvas.width = 320;
      fogCanvas.height = 320;
      const fogCtx = fogCanvas.getContext('2d');
      const fogTexture = Texture.from(fogCanvas);
      const fogSprite = new Sprite(fogTexture);
      fogSprite.position.set(-20, -20);
      fogSprite.width = 70;
      fogSprite.height = 70;
      fogLayer.addChild(fogSprite);
      fogLayer.visible = false;
      const routes = new Container(), hud = new Container();
      app.stage.addChild(nebula, stars, world, gesture, hud);
      world.addChild(ring, topologyGfx, orders, routes, guideGfx, fleets, fogLayer, planets, jammingOverlayGfx, particles);

      const dot = texture(app, new Graphics().circle(0, 0, 8).fill(0xffffff));
      const ripple = texture(app, new Graphics().circle(0, 0, 32).stroke({ width: 2, color: 0xffffff }));
      const shipTextures: Record<FleetSkinId, Texture> = {
        chevron: bakeShip(app, 'chevron'),
        lance: bakeShip(app, 'lance'),
        starwing: bakeShip(app, 'starwing'),
        crescent: bakeShip(app, 'crescent'),
        valkyrie: bakeShip(app, 'valkyrie'),
        trident: bakeShip(app, 'trident'),
        phoenix: bakeShip(app, 'phoenix'),
      };
      const skinSurfaces: Record<PlanetSkinId, Texture[]> = {
        terrestrial: Array.from({ length: 5 }, (_, i) => bakePlanetSkin('terrestrial', i)),
        'cyber-grid': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('cyber-grid', i)),
        'crystal-core': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('crystal-core', i)),
        'dyson-ring': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('dyson-ring', i)),
        'volcanic-forge': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('volcanic-forge', i)),
        'saturn-halo': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('saturn-halo', i)),
        'quantum-orb': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('quantum-orb', i)),
        'citadel-hex': Array.from({ length: 5 }, (_, i) => bakePlanetSkin('citadel-hex', i)),
      };
      const halo = texture(app, new Graphics().circle(0, 0, 44).stroke({ width: 7, color: 0x8dddff, alpha: 0.24 })
        .circle(0, 0, 44).stroke({ width: 2, color: 0xe4faff })
        .circle(0, 0, 49).stroke({ width: 1, color: 0xc7eeff, alpha: 0.38 }));
      const factionRing = texture(app, new Graphics()
        .circle(0, 0, 44).stroke({ width: 5.5, color: 0x040812, alpha: 0.78 })
        .circle(0, 0, 44).stroke({ width: 2.6, color: 0xffffff })
        .circle(0, 0, 47).stroke({ width: 1.2, color: 0xffffff, alpha: 0.36 }));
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
      const backdropSprite = new Sprite(Texture.EMPTY);
      backdropSprite.anchor.set(0.5);
      nebula.addChild(backdropSprite);
      let backdropTex: Texture | null = null;
      let lastBackdropKey = '';
      const haze: Sprite[] = [];
      for (let i = 0; i < 8; i++) {
        const cloud = new Sprite(glow); cloud.anchor.set(0.5); cloud.alpha = 0.08;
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
      let lastPlayerColor: number | undefined, lastBackdropId: string | undefined;
      let lastWonders: readonly PlanetWonder[], lastTopology: SpireTopology | undefined, lastHeatmap: Props['planetHeatmap'], lastRatio: number, lastCanSend: boolean;
      let lastSlotOwners: Props['slotOwners'], lastFleetSlots: Props['fleetSlots'];
      let hoverId: number | undefined, previewTarget: Planet | undefined;
      const badge = new Container();
      const badgeBg = new Graphics().roundRect(-112, -26, 224, 26, 6).fill(0x0a1324)
        .roundRect(-112, -26, 224, 26, 6).stroke({ width: 1, color: 0xffffff, alpha: 0.7 });
      const badgeText = new Text({ style: { fontFamily: uiFont, fontSize: 12, fontWeight: 'bold', fill: 0xf3faff } });
      badgeText.anchor.set(0.5); badgeText.y = -13;
      badge.addChild(badgeBg, badgeText); hud.addChild(badge); badge.visible = false;
      let elapsed = 0, sparkTime = 0, shake = 0, lastSkillEffectId = 0;
      let width = 1, height = 1, fit = 1;
      let centerX = 15, centerY = 15, worldW = 33, worldH = 33;
      let lastBoundsKey = '';
      let cx = 0, cy = 0, scale = 1;
      const updateMapBounds = (planetsList: Planet[]) => {
        let nextCx = 15, nextCy = 15, nextW = 33, nextH = 33;
        if (planetsList.length > 0) {
          let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (const pl of planetsList) {
            const r = radius(pl);
            if (pl.x - r < minX) minX = pl.x - r;
            if (pl.x + r > maxX) maxX = pl.x + r;
            if (pl.y - r < minY) minY = pl.y - r;
            if (pl.y + r > maxY) maxY = pl.y + r;
          }
          nextCx = (minX + maxX) / 2;
          nextCy = (minY + maxY) / 2;
          nextW = Math.max(28, (maxX - minX) + 6.4);
          nextH = Math.max(28, (maxY - minY) + 7.2);
        }
        const key = `${nextCx.toFixed(2)}|${nextCy.toFixed(2)}|${nextW.toFixed(2)}|${nextH.toFixed(2)}`;
        centerX = nextCx;
        centerY = nextCy;
        worldW = nextW;
        worldH = nextH;
        fit = Math.min(width / worldW, height / worldH);
        if (key !== lastBoundsKey) {
          lastBoundsKey = key;
          return true;
        }
        return false;
      };
      let drag: { id: number; button: number; x: number; y: number; lastX: number; lastY: number; source?: Planet; moved: boolean; mode: 'action' | 'pan' } | null = null;
      function updateBackdrop(themeId: ThemeId, preset: Preset | undefined, seedVal: number | undefined, backdropId?: string) {
        const theme = THEMES[themeId];
        app.renderer.background.color = theme.bg;
        const resolved = resolveBackdropId(backdropId, preset);
        const key = `${resolved}|${preset ?? ''}|${seedVal ?? 42}`;
        if (key !== lastBackdropKey) {
          const nextTex = bakeSectorBackdrop(resolved, preset, seedVal);
          backdropSprite.texture = nextTex;
          backdropTex?.destroy(true);
          backdropTex = nextTex;
          lastBackdropKey = key;
        }
        backdropSprite.position.set(width * 0.5, height * 0.5);
        backdropSprite.scale.set(Math.max((width + 140) / 1024, (height + 140) / 640));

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
            haze[i].alpha = step === 0 ? 0.09 : 0.06;
          }
          for (let arm = 0; arm < 2; arm++) {
            const start = baseAngle + arm * Math.PI;
            for (let s = 0; s < 14; s++) {
              const t0 = s / 14, t1 = (s + 1) / 14;
              const r0 = 1.8 + t0 * 11.5, r1 = 1.8 + t1 * 11.5;
              const a0 = start + t0 * 2.1, a1 = start + t1 * 2.1;
              ring.moveTo(centerX + Math.cos(a0) * r0, centerY + Math.sin(a0) * r0)
                .lineTo(centerX + Math.cos(a1) * r1, centerY + Math.sin(a1) * r1);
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
              haze[i].tint = 0x1e1b4b; haze[i].alpha = 0.05;
            } else {
              const a = offset + ((i - 1) * TAU) / (haze.length - 1);
              haze[i].position.set(width * 0.5 + Math.cos(a) * minDim * 0.34, height * 0.5 + Math.sin(a) * minDim * 0.28);
              haze[i].width = baseW * 0.78; haze[i].height = baseH * 0.72;
              haze[i].tint = palette[i % palette.length]; haze[i].alpha = 0.08;
            }
          }
          ring.circle(centerX, centerY, 8.6).stroke({ color: theme.p1, width: 0.07, alpha: 0.18 })
            .circle(centerX, centerY, 10.8).stroke({ color: theme.p2, width: 0.05, alpha: 0.14 });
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
            haze[i].alpha = 0.07;
          }
          ring.moveTo(centerX, centerY - worldH * 0.4).lineTo(centerX, centerY + worldH * 0.4).stroke({ color: 0x64748b, width: 0.05, alpha: 0.14 });
        } else if (preset === 'singularity-void') {
          const palette = [theme.p2, 0x6e43df, theme.p1, 0x4c1d95];
          for (let i = 0; i < haze.length; i++) {
            const a = (i * TAU) / haze.length + nextRand() * 0.4;
            const d = (0.08 + (i % 3) * 0.11) * minDim;
            haze[i].position.set(width * 0.5 + Math.cos(a) * d, height * 0.5 + Math.sin(a) * d * 0.72);
            haze[i].width = baseW * (0.65 + (i % 2) * 0.35);
            haze[i].height = baseH * (0.65 + (i % 2) * 0.3);
            haze[i].tint = palette[i % palette.length];
            haze[i].alpha = i < 4 ? 0.09 : 0.06;
          }
          for (let i = 0; i < 8; i++) ring.ellipse(centerX, centerY, 1.8 + i * 0.27, 0.85 + i * 0.19)
            .stroke({ color: i % 2 ? theme.p1 : 0xb492ff, width: 0.07, alpha: 0.65 / (1 + i * 0.35) });
          ring.circle(centerX, centerY, 0.8).fill(0x010207).stroke({ color: 0xb492ff, alpha: 0.45, width: 0.06 });
        } else {
          // random / default seeded nebula
          const palette = [theme.p1, 0x6e43df, theme.p2, 0x0ea5e9];
          for (let i = 0; i < haze.length; i++) {
            haze[i].position.set(width * (0.12 + nextRand() * 0.76), height * (0.14 + nextRand() * 0.72));
            haze[i].width = baseW * (0.7 + nextRand() * 0.55);
            haze[i].height = baseH * (0.68 + nextRand() * 0.55);
            haze[i].tint = palette[i % palette.length];
            haze[i].alpha = 0.06 + nextRand() * 0.04;
          }
        }
      }

      const updateCameraTransform = () => {
        const cam = cameraRef.current;
        scale = fit * cam.zoom;
        cx = width / 2 - centerX * scale + cam.panX;
        cy = height / 2 - centerY * scale + cam.panY;
        world.position.set(cx, cy);
        world.scale.set(scale);
      };
      const resize = () => {
        width = Math.max(1, node.clientWidth); height = Math.max(1, node.clientHeight);
        app.renderer.resize(width, height);
        fit = Math.min(width / worldW, height / worldH);
        updateCameraTransform();
        sky.clear();
        let skySeed = 781;
        for (let i = 0; i < 260; i++) {
          skySeed = (Math.imul(skySeed, 1664525) + 1013904223) >>> 0;
          const x = (skySeed / 4294967296) * (width + 160) - 80;
          skySeed = (Math.imul(skySeed, 1664525) + 1013904223) >>> 0;
          sky.circle(x, (skySeed / 4294967296) * (height + 160) - 80, i % 9 === 0 ? 1.3 : 0.65)
            .fill({ color: i % 3 ? 0xd9edff : 0x87bbfc, alpha: 0.23 + (i % 7) * 0.07 });
        }
        updateBackdrop(latest.current.themeId, latest.current.preset, latest.current.seed, latest.current.backdropId);
      };
      updateMapBounds(latest.current.snapshot.planets);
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
      const down = (ev: PointerEvent) => {
        if (drag || (ev.button !== 0 && ev.button !== 1 && ev.button !== 2)) return;
        const { x, y } = coordinates(ev);
        const isPanGesture = ev.button === 1 || (ev.button === 0 && ev.altKey);
        const source = isPanGesture ? undefined : hit(x, y);
        const panOnEmpty = ev.button === 0 && cameraRef.current.panMode && !source;
        const mode: 'action' | 'pan' = isPanGesture || panOnEmpty ? 'pan' : 'action';
        if (mode === 'action' && ((!latest.current.onSelect && !latest.current.onSend) || latest.current.snapshot.winner !== null)) return;
        ev.preventDefault(); canvas.focus({ preventScroll: true }); canvas.setPointerCapture(ev.pointerId);
        drag = { id: ev.pointerId, button: ev.button, x, y, lastX: x, lastY: y, source, moved: false, mode };
        if (mode === 'pan') {
          canvas.style.cursor = 'grabbing';
          setHover(undefined, true);
        } else {
          setHover(source?.id, true);
        }
        setTooltip(null);
      };
      const move = (ev: PointerEvent) => {
        const { x, y } = coordinates(ev);
        if (!drag) {
          const planet = hit(x, y);
          setHover(planet?.id);
          setTooltip(planet ? { x: Math.min(x + 12, Math.max(0, width - 153)),
            y: previewTarget ? Math.min(y + 16, height - 86) : Math.max(4, y - 52), planet } : null);
          canvas.style.cursor = planet ? 'pointer' : (cameraRef.current.panMode ? 'grab' : 'crosshair');
          return;
        }
        if (drag.id !== ev.pointerId) return;
        if (drag.mode === 'pan') {
          const dx = x - drag.x, dy = y - drag.y;
          if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
          if (drag.moved) {
            const cam = cameraRef.current;
            const maxPanX = Math.max(width * 0.35, (worldW * 0.55) * fit * cam.targetZoom);
            const maxPanY = Math.max(height * 0.35, (worldH * 0.55) * fit * cam.targetZoom);
            cam.targetPanX = Math.max(-maxPanX, Math.min(maxPanX, cam.targetPanX + (x - drag.lastX)));
            cam.targetPanY = Math.max(-maxPanY, Math.min(maxPanY, cam.targetPanY + (y - drag.lastY)));
            cam.panX = cam.targetPanX;
            cam.panY = cam.targetPanY;
            updateCameraTransform();
          }
          drag.lastX = x;
          drag.lastY = y;
          return;
        }
        const dx = x - drag.x, dy = y - drag.y;
        const beganDrag = !drag.moved && Math.hypot(dx, dy) > 5;
        if (beganDrag) drag.moved = true;
        const target = hit(x, y);
        setHover(drag.moved && drag.button === 0 && drag.source?.owner !== 1 ? undefined : target?.id, beganDrag);
        gesture.clear();
        if (!drag.moved || drag.button !== 0) return;
        const color = latest.current.playerColor ?? THEMES[latest.current.themeId].p1;
        if (drag.source?.owner === 1 && !target) gesture.moveTo(drag.x, drag.y).lineTo(x, y).stroke({ color, alpha: 0.65, width: 1 });
        else if (!drag.source) gesture.rect(Math.min(x, drag.x), Math.min(y, drag.y), Math.abs(dx), Math.abs(dy))
          .fill({ color, alpha: 0.15 }).stroke({ color, width: 1 });
      };
      const end = (ev: PointerEvent) => {
        if (!drag || drag.id !== ev.pointerId) return;
        const start = drag; drag = null; gesture.clear();
        if (ev.type !== 'pointerup') {
          canvas.style.cursor = cameraRef.current.panMode ? 'grab' : 'crosshair';
          setHover(undefined, true); return;
        }
        const { x, y } = coordinates(ev), target = hit(x, y);
        canvas.style.cursor = target ? 'pointer' : (cameraRef.current.panMode ? 'grab' : 'crosshair');
        if (start.mode === 'pan') {
          if (start.moved) {
            syncResetFlag();
          } else if (start.button === 0 && !ev.altKey && !ev.shiftKey && latest.current.snapshot.winner === null) {
            latest.current.onSelect?.([], false);
          }
          setHover(target?.id, true);
          return;
        }
        setHover(target?.id, true);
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
      const onWheel = (ev: WheelEvent) => {
        ev.preventDefault();
        if (ev.deltaY === 0) return;
        const { x, y } = coordinates(ev);
        const cam = cameraRef.current;
        const prevZoom = cam.targetZoom;
        const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
        const nextZoom = Math.max(0.65, Math.min(2.5, Number((prevZoom * factor).toFixed(4))));
        if (Math.abs(nextZoom - prevZoom) < 0.0001) return;
        const ratio = nextZoom / prevZoom;
        const maxPanX = Math.max(width * 0.35, (worldW * 0.55) * fit * nextZoom);
        const maxPanY = Math.max(height * 0.35, (worldH * 0.55) * fit * nextZoom);
        const nextPanX = (x - width / 2) * (1 - ratio) + cam.targetPanX * ratio;
        const nextPanY = (y - height / 2) * (1 - ratio) + cam.targetPanY * ratio;
        cam.targetZoom = nextZoom;
        cam.targetPanX = Math.max(-maxPanX, Math.min(maxPanX, nextPanX));
        cam.targetPanY = Math.max(-maxPanY, Math.min(maxPanY, nextPanY));
        setZoom(nextZoom);
        syncResetFlag();
      };
      const events = new AbortController(), signal = events.signal;
      canvas.addEventListener('pointerdown', down, { signal }); canvas.addEventListener('pointermove', move, { signal });
      canvas.addEventListener('pointerup', end, { signal }); canvas.addEventListener('pointercancel', end, { signal });
      canvas.addEventListener('lostpointercapture', end, { signal });
      canvas.addEventListener('pointerleave', leave, { signal }); canvas.addEventListener('contextmenu', context, { signal });
      node.addEventListener('wheel', onWheel, { signal, passive: false });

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
        let hasBlocked = false, hasOutOfRange = false, hasHyperspace = false, hasAsteroid = false;
        if (target && p.onSend && p.snapshot.winner === null && (selected.size || only !== undefined)) {
          const isEn = langRef.current === 'en';
          const targetSlot = p.slotOwners?.[target.id];
          const isAlly = targetSlot === 2;
          const actionLabel = isAlly ? (isEn ? 'Reinforce Ally' : '增援友军') : (isEn ? actionLabelsEn[target.owner] : actionLabels[target.owner]);
          const baseColor = isAlly ? 0x4ade80 : actionColors[target.owner];
          for (const source of p.snapshot.planets) {
            if (source.owner !== 1 || source.id === target.id || (only === undefined ? !selected.has(source.id) : source.id !== only)) continue;
            const ships = Math.floor((source.ships - (reservedById.get(source.id) ?? 0)) * (p.sendRatio ?? 0.5));
            if (ships <= 0) continue;
            const routeInfo = p.topology
              ? getSpireRouteInfo({ game: { planets: p.snapshot.planets } as GameState, topology: p.topology }, source.id, target.id)
              : null;
            let eta = routeInfo ? routeInfo.turns : planetDistance(source, target);
            if (wonderById.get(source.id)?.type === 'warp-gate' && !routeInfo?.blocked) {
              eta = Math.max(1, Math.ceil(eta / 2));
            }
            let routeColor = baseColor;
            if (routeInfo?.blocked) {
              hasBlocked = true;
              if (routeInfo.outOfRange) hasOutOfRange = true;
              routeColor = 0xf43f5e;
            } else if (routeInfo?.hyperspace) {
              hasHyperspace = true;
              routeColor = 0x22d3ee;
            } else if (routeInfo?.asteroidHazard) {
              hasAsteroid = true;
              routeColor = 0xf59e0b;
            }
            total += ships;
            if (!routeInfo?.blocked) {
              soon = Math.min(soon, eta);
              late = Math.max(late, eta);
            }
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
            route.arrow.x = length; route.arrow.tint = route.line.tint = route.pulse.tint = routeColor;
            route.pulse.width = Math.min(1.65, length * 0.75);
          }
          if (total > 0) {
            const eta = soon === Infinity ? '?' : soon === late ? String(late) : `${soon}–${late}`;
            if (hasBlocked) {
              badgeText.text = hasOutOfRange
                ? (isEn ? '⛽ Out of Range' : '⛽ 超出航程')
                : (isEn ? '🚫 Black Hole' : '🚫 黑洞禁飞');
              badgeBg.tint = 0xf43f5e;
            } else if (hasHyperspace) {
              badgeText.text = isEn
                ? `+${total} Ships  ·  ${eta}T  ·  ⚡ Lane`
                : `+${total} 舰  ·  ${eta} 回合  ·  ⚡ 航道`;
              badgeBg.tint = 0x22d3ee;
            } else if (hasAsteroid) {
              badgeText.text = isEn
                ? `+${total} Ships  ·  ${eta}T  ·  ☄️ +2T/-10%`
                : `+${total} 舰  ·  ${eta} 回合  ·  ☄️ +2T/-10%`;
              badgeBg.tint = 0xf59e0b;
            } else {
              // Relics and daily mutators aren't part of the canvas props.
              badgeText.text = isEn
                ? `+${total} Ships  ·  ${p.wonders ? '≈' : ''}${eta}T  ·  ${actionLabel}`
                : `+${total} 舰  ·  ${p.wonders ? '≈' : ''}${eta} 回合  ·  ${actionLabel}`;
              badgeBg.tint = baseColor;
            }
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
        const idRing = centered(factionRing, root);
        root.addChild(orbit);
        const label = new Text({ style: { fontFamily: 'monospace', fontWeight: 'bold', fontSize: 23, fill: 0xf5fbff,
          stroke: { color: 0x081022, width: 4, join: 'round' } } });
        label.anchor.set(0.5); label.scale.set(0.023); root.addChild(label);
        const counter = new Text({ style: { fontFamily: uiFont, fontSize: 10, fontWeight: 'bold', fill: 0xffced9 } });
        counter.anchor.set(0.5);
        countdown.addChild(new Graphics().roundRect(-19, -8, 38, 16, 5).fill(0x250b1b)
          .roundRect(-19, -8, 38, 16, 5).stroke({ width: 1, color: 0xff688c }), counter);
        root.addChild(countdown); planets.addChild(root);
        return { root, surface, idRing, halo: selectionHalo, crown: gold, orbit, pips: [], wonderRing, label, countdown, counter, radius: 0, phase: 0 };
      }

      function createFlight(): Flight {
        const root = new Container();
        const aura = centered(glow, root), exhaust = centered(glow, root);
        const ships = Array.from({ length: 5 }, () => centered(Texture.EMPTY, root));
        fleets.addChild(root);
        return { root, ships, exhaust, aura, id: 0, x: 0, y: 0, dx: 0, dy: 0, from: 0, to: 0, owner: 1, color: 0xffffff, tier: 0, arrived: false };
      }

      function rebuild(p: Props) {
        if (p.skillEffect && p.skillEffect.id !== lastSkillEffectId) {
          lastSkillEffectId = p.skillEffect.id;
          const skColor =
            p.skillEffect.type === 'warp-surge'
              ? 0x38bdf8
              : p.skillEffect.type === 'emp-freeze'
                ? 0xa855f7
                : 0x22c55e;
          if (p.skillEffect.type === 'emp-freeze') {
            shake = Math.max(shake, 2.5);
          }
          for (const target of p.skillEffect.targets) {
            emit(target.x, target.y, 0, 0, skColor, 620, true);
            for (let i = 0; i < 14; i++) {
              const a = (i / 14) * Math.PI * 2 + Math.random() * 0.25;
              const spd = 0.003 + Math.random() * 0.005;
              emit(target.x, target.y, Math.cos(a) * spd, Math.sin(a) * spd, skColor, 480);
            }
          }
        }
        const { snapshot, themeId, fleetSkinId, planetSkinId = 'terrestrial', preset, seed, playerColor, backdropId, slotOwners, fleetSlots,
          selected = emptySelection, orders: queued = emptyOrders, wonders = emptyWonders, topology, planetHeatmap, sendRatio = 0.5 } = p;
        const canSend = !!p.onSend;
        if (old === snapshot && themeId === lastTheme && fleetSkinId === lastSkin && planetSkinId === lastPlanetSkin &&
            preset === lastPreset && seed === lastSeed && playerColor === lastPlayerColor && backdropId === lastBackdropId &&
            slotOwners === lastSlotOwners && fleetSlots === lastFleetSlots &&
            selected === lastSelection && queued === lastOrders && wonders === lastWonders && topology === lastTopology && planetHeatmap === lastHeatmap && sendRatio === lastRatio && canSend === lastCanSend) return;
        const theme = THEMES[themeId];
        const p1Color = playerColor ?? theme.p1;
        const ownerColor = (owner: number) => owner === 1 ? p1Color : owner === 2 ? theme.p2 : NEUTRAL_COLOR;
        const slotColor = (slot: number) =>
          slot === 1 ? p1Color : slot === 2 ? 0x22c55e : slot === 3 ? theme.p2 : slot === 4 ? 0xf97316 : NEUTRAL_COLOR;
        const planetColor = (planet: Planet) => {
          const slot = slotOwners?.[planet.id];
          return slot !== undefined ? slotColor(slot) : ownerColor(planet.owner);
        };
        const fleetColor = (fleet: Fleet) => {
          const slot = fleetSlots?.[fleet.id];
          return slot !== undefined ? slotColor(slot) : ownerColor(fleet.owner);
        };
        const boundsChanged = updateMapBounds(snapshot.planets);
        if (boundsChanged) {
          if (old) {
            const cam = cameraRef.current;
            cam.targetZoom = 1;
            cam.targetPanX = 0;
            cam.targetPanY = 0;
            cam.zoom = 1;
            cam.panX = 0;
            cam.panY = 0;
            setZoom(1);
            setIsPanned(false);
          }
          updateCameraTransform();
        }
        if (boundsChanged || themeId !== lastTheme || preset !== lastPreset || seed !== lastSeed || backdropId !== lastBackdropId || !old) {
          updateBackdrop(themeId, preset, seed, backdropId);
        }
        if (lastWonders !== wonders) {
          wonderById.clear();
          for (const w of wonders) wonderById.set(w.planetId, w);
        }
        if (topology !== lastTopology || planetHeatmap !== lastHeatmap || old !== snapshot || (topology?.fuelRange && selected !== lastSelection)) {
          topologyGfx.clear();
          if (planetHeatmap) {
            for (const pl of snapshot.planets) {
              const score = planetHeatmap[pl.id];
              if (typeof score !== 'number' || score <= 0.05) continue;
              const clamped = Math.min(1, Math.max(0, score));
              const heatColor = clamped >= 0.72 ? 0xf43f5e : clamped >= 0.4 ? 0xfbbf24 : 0x38bdf8;
              const hr = radius(pl) + 0.34 + clamped * 0.38;
              topologyGfx.circle(pl.x, pl.y, hr).fill({ color: heatColor, alpha: 0.08 + clamped * 0.14 });
              topologyGfx.circle(pl.x, pl.y, hr).stroke({ color: heatColor, width: 0.05, alpha: 0.42 + clamped * 0.4 });
            }
          }
          if (topology) {
            if (topology.fogOfWar && fogCtx) {
              const sr = topology.fogOfWar.sensorRadius;
              const clouds = topology.fogOfWar.jammingClouds ?? [];
              const cw = fogCanvas.width;
              const ch = fogCanvas.height;
              const worldToPxX = (wx: number) => ((wx + 20) / 70) * cw;
              const worldToPxY = (wy: number) => ((wy + 20) / 70) * ch;
              const worldToPxR = (wr: number) => (wr / 70) * cw;

              fogLayer.visible = true;
              fogCtx.globalCompositeOperation = 'source-over';
              fogCtx.clearRect(0, 0, cw, ch);
              fogCtx.fillStyle = 'rgba(3, 7, 20, 0.76)';
              fogCtx.fillRect(0, 0, cw, ch);

              // Collect Player 1 vision emitters (planets + in-flight fleets)
              const emitters: Array<{ x: number; y: number }> = [];
              for (const pl of snapshot.planets) {
                if (pl.owner === 1) emitters.push({ x: pl.x, y: pl.y });
              }
              for (const f of snapshot.fleets) {
                if (f.owner !== 1) continue;
                const src = snapshot.planets[f.sourceId];
                const dst = snapshot.planets[f.destinationId];
                if (!src || !dst) continue;
                const prog = 1 - f.turnsRemaining / Math.max(1, f.totalTurns);
                emitters.push({
                  x: src.x + (dst.x - src.x) * prog,
                  y: src.y + (dst.y - src.y) * prog,
                });
              }

              // (A) Organic RTS vision cutout union
              fogCtx.globalCompositeOperation = 'destination-out';
              const pr = worldToPxR(sr);
              for (const em of emitters) {
                const px = worldToPxX(em.x);
                const py = worldToPxY(em.y);
                const grad = fogCtx.createRadialGradient(px, py, pr * 0.72, px, py, pr);
                grad.addColorStop(0, 'rgba(0,0,0,1)');
                grad.addColorStop(1, 'rgba(0,0,0,0)');
                fogCtx.fillStyle = grad;
                fogCtx.beginPath();
                fogCtx.arc(px, py, pr, 0, TAU);
                fogCtx.fill();
              }

              // (B) Irregular jamming nebula polygons layered back on top
              fogCtx.globalCompositeOperation = 'source-over';
              jammingOverlayGfx.clear();
              for (const cloud of clouds) {
                if (cloud.points.length < 3) continue;
                fogCtx.fillStyle = 'rgba(28, 12, 56, 0.68)';
                fogCtx.beginPath();
                cloud.points.forEach((pt, idx) => {
                  const px = worldToPxX(pt.x);
                  const py = worldToPxY(pt.y);
                  if (idx === 0) fogCtx.moveTo(px, py);
                  else fogCtx.lineTo(px, py);
                });
                fogCtx.closePath();
                fogCtx.fill();

                jammingOverlayGfx.moveTo(cloud.points[0].x, cloud.points[0].y);
                for (let idx = 1; idx < cloud.points.length; idx++) {
                  jammingOverlayGfx.lineTo(cloud.points[idx].x, cloud.points[idx].y);
                }
                jammingOverlayGfx.closePath().fill({ color: 0x7e22ce, alpha: 0.14 });
                jammingOverlayGfx.stroke({ color: 0xa855f7, width: 0.16, alpha: 0.22 });
                jammingOverlayGfx.moveTo(cloud.points[0].x, cloud.points[0].y);
                for (let idx = 1; idx < cloud.points.length; idx++) {
                  jammingOverlayGfx.lineTo(cloud.points[idx].x, cloud.points[idx].y);
                }
                jammingOverlayGfx.closePath().stroke({ color: 0xd8b4fe, width: 0.045, alpha: 0.56 });
              }

              // Close-range scout cutouts inside jamming clouds
              if (clouds.length > 0) {
                fogCtx.globalCompositeOperation = 'destination-out';
                const closeR = worldToPxR(FOG_JAMMING_CLOSE_RANGE);
                for (const em of emitters) {
                  const px = worldToPxX(em.x);
                  const py = worldToPxY(em.y);
                  const grad = fogCtx.createRadialGradient(px, py, closeR * 0.6, px, py, closeR);
                  grad.addColorStop(0, 'rgba(0,0,0,0.92)');
                  grad.addColorStop(1, 'rgba(0,0,0,0)');
                  fogCtx.fillStyle = grad;
                  fogCtx.beginPath();
                  fogCtx.arc(px, py, closeR, 0, TAU);
                  fogCtx.fill();
                }
              }

              fogCtx.globalCompositeOperation = 'source-over';
              fogTexture.source.update();
            } else {
              fogLayer.visible = false;
              jammingOverlayGfx.clear();
            }
            if (topology.fuelRange) {
              const fr = topology.fuelRange;
              for (const pl of snapshot.planets) {
                if (pl.owner !== 1 || !selected.has(pl.id)) continue;
                topologyGfx.circle(pl.x, pl.y, fr).stroke({ color: 0xf59e0b, width: 0.055, alpha: 0.36 });
              }
            }
            for (const lane of topology.hyperspaceLanes) {
              const a = getPlanet(lane.fromId);
              const b = getPlanet(lane.toId);
              if (!a || !b) continue;
              topologyGfx.moveTo(a.x, a.y).lineTo(b.x, b.y)
                .stroke({ color: 0x22d3ee, width: 0.30, alpha: 0.16 });
              topologyGfx.moveTo(a.x, a.y).lineTo(b.x, b.y)
                .stroke({ color: 0x67e8f9, width: 0.065, alpha: 0.72 });
            }
            if (topology.asteroidBelt) {
              const { cx: ax, cy: ay, radius: ar } = topology.asteroidBelt;
              topologyGfx.circle(ax, ay, ar).fill({ color: 0xf59e0b, alpha: 0.08 });
              topologyGfx.circle(ax, ay, ar).stroke({ color: 0xfbbf24, width: 0.075, alpha: 0.48 });
              topologyGfx.circle(ax, ay, ar * 0.74).stroke({ color: 0xf59e0b, width: 0.04, alpha: 0.24 });
              for (let i = 0; i < 24; i++) {
                const angle = i * 2.39996;
                const dist = ar * (0.45 + ((i * 7) % 11) / 22);
                const rx = ax + Math.cos(angle) * dist;
                const ry = ay + Math.sin(angle) * dist;
                const rockR = 0.055 + (i % 3) * 0.025;
                topologyGfx.circle(rx, ry, rockR).fill({ color: i % 2 ? 0xfcd34d : 0xd97706, alpha: 0.58 });
              }
            }
            if (topology.blackHole) {
              const { cx: bx, cy: by, radius: br } = topology.blackHole;
              topologyGfx.circle(bx, by, br * 0.52).fill({ color: 0x05020a, alpha: 0.96 });
              topologyGfx.circle(bx, by, br * 0.68).stroke({ color: 0x9333ea, width: 0.13, alpha: 0.62 });
              topologyGfx.circle(bx, by, br * 0.84).stroke({ color: 0xc084fc, width: 0.055, alpha: 0.42 });
              const segments = 24;
              for (let i = 0; i < segments; i++) {
                const a0 = (i * TAU) / segments;
                const a1 = a0 + (TAU / segments) * 0.55;
                topologyGfx.beginPath().arc(bx, by, br, a0, a1)
                  .stroke({ color: i % 2 ? 0xf43f5e : 0xa855f7, width: 0.08, alpha: 0.82 });
              }
            }
          }
        }
        if (old !== snapshot || lastTheme !== themeId || lastPlanetSkin !== planetSkinId || lastPlayerColor !== playerColor ||
            lastSlotOwners !== slotOwners || lastSelection !== selected || lastWonders !== wonders) {
          const skinList = skinSurfaces[planetSkinId] ?? skinSurfaces.terrestrial;
          for (let i = 0; i < snapshot.planets.length; i++) {
            const planet = snapshot.planets[i], r = radius(planet), c = planetColor(planet);
            const slot = slotOwners?.[planet.id];
            const isOwnedOrEnemy = slot !== undefined ? slot !== 0 : planet.owner !== 0;
            const v = planetViews[i] ?? (planetViews[i] = createPlanetView());
            v.radius = r; v.phase = planet.id * 2.39996;
            v.root.visible = true; v.root.position.set(planet.x, planet.y);
            v.surface.texture = skinList[planet.id % skinList.length];
            // Preserve the owner hue without crushing the lit side of the sphere.
            v.surface.tint = liftTint(c, 0.23); v.surface.scale.set(r / 63);
            v.idRing.visible = true;
            v.idRing.scale.set((r + (planetSkinId === 'dyson-ring' || planetSkinId === 'saturn-halo' || planetSkinId === 'quantum-orb' ? 0.11 : 0.08)) / 44);
            v.idRing.tint = isOwnedOrEnemy ? liftTint(c, 0.12) : NEUTRAL_COLOR;
            v.idRing.alpha = isOwnedOrEnemy ? 0.96 : 0.26;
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
        if (lastOrders !== queued || lastTheme !== themeId || lastPlayerColor !== playerColor || old !== snapshot) {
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
          orders.stroke({ color: p1Color, width: 0.055, alpha: 0.86 });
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
          const fogRadius = topology?.fogOfWar?.sensorRadius;
          const fogClouds = topology?.fogOfWar?.jammingClouds;
          if (forward) {
            for (const [id, f] of prior) {
              if (next.has(id) || f.turnsRemaining !== 1) continue;
              if (fogRadius !== undefined && f.owner === 2 && old && !isFleetVisibleToPlayer(f, old.planets, old.fleets, 1, fogRadius, fogClouds)) {
                continue;
              }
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
            if (snapshot.interceptEvents?.length) {
              for (const ev of snapshot.interceptEvents) {
                const evColor = ev.survivorOwner === 1 ? p1Color : ev.survivorOwner === 2 ? theme.p2 : 0xfbbf24;
                emit(ev.x, ev.y, 0, 0, evColor, 560, true);
                for (let i = 0; i < 12; i++) {
                  const a = (i / 12) * Math.PI * 2 + Math.random() * 0.3;
                  const spd = 0.0025 + Math.random() * 0.0045;
                  emit(ev.x, ev.y, Math.cos(a) * spd, Math.sin(a) * spd, evColor, 380);
                }
                impact = true;
                shake = Math.max(shake, 3);
              }
            }
          }
          for (const [id, view] of flightViews) if (!next.has(id) && !(forward && prior.get(id)?.turnsRemaining === 1)) {
            view.root.visible = false; flightPool.push(view); flightViews.delete(id);
          }
          activeFlights.length = 0;
          for (const f of next.values()) {
            if (fogRadius !== undefined && f.owner === 2 && !isFleetVisibleToPlayer(f, snapshot.planets, snapshot.fleets, 1, fogRadius, fogClouds)) {
              continue;
            }
            if (forward && !prior.has(f.id)) launch = true;
            stageFlight(f, false, forward);
          }
          if (forward) for (const f of prior.values()) {
            if (!next.has(f.id) && f.turnsRemaining === 1) {
              if (fogRadius !== undefined && f.owner === 2 && old && !isFleetVisibleToPlayer(f, old.planets, old.fleets, 1, fogRadius, fogClouds)) {
                continue;
              }
              stageFlight(f, true, true);
            }
          }
          if (launch) soundEngine.playLaunch();
          if (impact) soundEngine.playImpact();
          if (capture) soundEngine.playCapture();
          elapsed = forward ? 0 : Infinity;
          const reuse = prior; prior = next; next = reuse;
        }
        if (snapshot !== old || lastSkin !== fleetSkinId || lastTheme !== themeId || lastPlayerColor !== playerColor || lastFleetSlots !== fleetSlots) {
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
        lastPlayerColor = playerColor; lastBackdropId = backdropId;
        lastSlotOwners = slotOwners; lastFleetSlots = fleetSlots; lastSelection = selected; lastOrders = queued;
        lastWonders = wonders; lastTopology = topology; lastHeatmap = planetHeatmap; lastRatio = sendRatio; lastCanSend = canSend;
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
        const dt = Math.min(ticker.deltaMS, 50);
        const cam = cameraRef.current;
        const lerp = 1 - Math.exp(-dt / 85);
        cam.zoom += (cam.targetZoom - cam.zoom) * lerp;
        cam.panX += (cam.targetPanX - cam.panX) * lerp;
        cam.panY += (cam.targetPanY - cam.panY) * lerp;
        if (Math.abs(cam.targetZoom - cam.zoom) < 0.0005) cam.zoom = cam.targetZoom;
        if (Math.abs(cam.targetPanX - cam.panX) < 0.05) cam.panX = cam.targetPanX;
        if (Math.abs(cam.targetPanY - cam.panY) < 0.05) cam.panY = cam.targetPanY;
        scale = fit * cam.zoom;
        shake *= Math.exp(-dt / 110);
        cx = width / 2 - centerX * scale + cam.panX + Math.sin(ticker.lastTime * 0.09) * shake;
        cy = height / 2 - centerY * scale + cam.panY + Math.cos(ticker.lastTime * 0.07) * shake;
        world.position.set(cx, cy); world.scale.set(scale);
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
        guideGfx.clear();
        if (p.guideArrow) {
          const src = p.snapshot.planets[p.guideArrow.fromId];
          const dst = p.snapshot.planets[p.guideArrow.toId];
          if (src && dst && src.id !== dst.id) {
            const dx = dst.x - src.x, dy = dst.y - src.y;
            const len = Math.hypot(dx, dy);
            if (len > 0.5) {
              const ux = dx / len, uy = dy / len;
              const startOffset = radius(src) + 0.25;
              const endOffset = radius(dst) + 0.45;
              const pulse = 0.5 + 0.5 * Math.sin(time * 5);
              // Pulsing dashed trajectory
              const dash = 0.55, gap = 0.45;
              const scroll = (time * 1.4) % (dash + gap);
              for (let d = startOffset - scroll; d < len - endOffset; d += dash + gap) {
                const a = Math.max(startOffset, d);
                const b = Math.min(len - endOffset, d + dash);
                if (b <= a) continue;
                guideGfx.moveTo(src.x + ux * a, src.y + uy * a).lineTo(src.x + ux * b, src.y + uy * b);
              }
              guideGfx.stroke({ color: 0xfacc15, width: 0.12, alpha: 0.65 + pulse * 0.3 });
              // Animated traveling dot
              const dotPos = startOffset + ((time * 3.2) % Math.max(0.5, len - startOffset - endOffset));
              guideGfx.circle(src.x + ux * dotPos, src.y + uy * dotPos, 0.22)
                .fill({ color: 0x38bdf8, alpha: 0.95 });
              // Target beacon ring
              guideGfx.circle(dst.x, dst.y, radius(dst) + 0.45 + pulse * 0.25)
                .stroke({ color: 0xfacc15, width: 0.11, alpha: 0.55 + pulse * 0.4 });
            }
          }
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
        fogTexture.destroy(true);
        backdropTex?.destroy(true);
        for (const tex of [...Object.values(skinSurfaces).flat(), halo, factionRing, crown, pip, arrow, ...Object.values(shipTextures), ...Object.values(wonderTextures)]) tex.destroy(true);
      };
      sync.current = () => rebuild(latest.current);
      sync.current();
    }
    void mount(el).catch(() => {
      if (cleanup) { cleanup(); cleanup = undefined; }
      else if (app.renderer) app.destroy(true, { children: true });
      if (!disposed) { sync.current = () => {}; setError(true); }
    });
    return () => { disposed = true; sync.current = () => {}; cleanup?.(); };
  }, []);

  const hovered = tooltip && props.snapshot.planets[tooltip.planet.id];
  const hoveredSlot = hovered && props.slotOwners?.[hovered.id];
  const hoveredOwner = hoveredSlot === 2 ? t('友军', 'Ally') : hoveredSlot === 3 ? t('红方', 'Red') : hoveredSlot === 4 ? t('橙方', 'Amber') : hovered ? [t('中立', 'Neutral'), t('蓝方', 'Blue'), t('红方', 'Red')][hovered.owner] : '';
  const p1Hex = props.playerColor !== undefined ? `#${props.playerColor.toString(16).padStart(6, '0')}` : THEMES[props.themeId].accent;
  return <div className="space-canvas" ref={host}>
    {error && <p className="canvas-error" role="alert">{t('无法启动 WebGL 星图。请检查浏览器的硬件加速设置。', 'Unable to initialize WebGL star map. Please check your browser hardware acceleration settings.')}</p>}
    <div className="canvas-tag"><span className="status-dot" /> {t('星图战术视图', 'Tactical Star Map')}</div>
    {props.callout && (
      <div
        key={props.callout.id}
        className={`canvas-callout tone-${props.callout.tone ?? 'blue'}`}
        role="status"
      >
        {props.callout.text}
      </div>
    )}
    <MapToolbar
      zoom={zoom}
      isPanned={isPanned}
      panMode={panMode}
      renderMode={props.renderMode ?? '2d'}
      onZoomIn={handleZoomIn}
      onZoomOut={handleZoomOut}
      onReset={handleResetCamera}
      onTogglePan={handleTogglePanMode}
      onToggleRenderMode={props.onToggleRenderMode}
    />
    {props.onSend && <div style={{ position: 'absolute', left: 8, bottom: 8, maxWidth: 'calc(100% - 16px)',
      boxSizing: 'border-box', padding: '4px 8px', background: '#091323e8', border: '1px solid #55718a88',
      borderRadius: 6, color: '#c6d9eb', font: '11px/1.45 system-ui, sans-serif', pointerEvents: 'none' }}>
      {t('左键/框选己方星球 · 点击/右键/拖向目标发兵 · 1-4 改比例', 'Click/box-select owned planets · Click/right-click/drag to target · 1–4 ratio')}{' '}
      <b style={{ color: p1Hex }}>· {Math.round((props.sendRatio ?? 0.5) * 100)}%</b>
    </div>}
    {tooltip && hovered && <div className="planet-tooltip" style={{ left: tooltip.x, top: tooltip.y }}>
      {t(`星球 #${hovered.id}`, `Planet #${hovered.id}`)} · {hoveredOwner}<br />{hovered.ships} {t('舰', 'Ships')} · {t('产能', 'Growth')} +{hovered.growthRate}
    </div>}
  </div>;
}

export function SpaceCanvas(props: Props) {
  const [renderMode, setRenderMode] = useState<RenderMode>(readRenderMode);
  const toggleRenderMode = useCallback(() => {
    setRenderMode((prev) => {
      const next: RenderMode = prev === '3d' ? '2d' : '3d';
      writeRenderMode(next);
      return next;
    });
  }, []);
  const fallbackTo2D = useCallback(() => {
    writeRenderMode('2d');
    setRenderMode('2d');
  }, []);

  if (renderMode === '2d') {
    return <SpaceCanvas2D {...props} renderMode="2d" onToggleRenderMode={toggleRenderMode} />;
  }
  return (
    <Canvas3DBoundary onError={fallbackTo2D}>
      <Suspense fallback={<GalacticLoading onToggle={toggleRenderMode} />}>
        <SpaceCanvas3D {...props} renderMode="3d" onToggleRenderMode={toggleRenderMode} onWebGLError={fallbackTo2D} />
      </Suspense>
    </Canvas3DBoundary>
  );
}