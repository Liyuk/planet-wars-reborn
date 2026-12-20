import { useEffect, useRef, useState } from 'react';
import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  FrontSide,
  Group,
  IcosahedronGeometry,
  Line,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Raycaster,
  RingGeometry,
  Scene,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { THEMES, type FleetSkinId, type PlanetSkinId } from '../core/progression';
import {
  FOG_JAMMING_CLOSE_RANGE,
  isFleetVisibleToPlayer,
  isPointInPolygon,
  type PlanetWonder,
  type SpireTopology,
} from '../core/roguelike';
import type { Fleet, Order, Planet, TurnSnapshot } from '../core/types';
import { useI18n } from '../utils/i18n';
import { soundEngine } from '../utils/sound';
import { MapToolbar, type RenderMode } from './MapToolbar';
import type { SpaceCanvasProps } from './SpaceCanvas';

type Props = SpaceCanvasProps & {
  renderMode?: RenderMode;
  onToggleRenderMode?: () => void;
  onWebGLError?: () => void;
};

// Shared primitive geometries (never allocated per planet/fleet)
const GEO_SPHERE_SMOOTH = new SphereGeometry(1, 24, 18);
const GEO_SPHERE_LOW = new SphereGeometry(1, 14, 10);
const GEO_WIRE_SHELL = new SphereGeometry(1.06, 12, 8);
const GEO_CRYSTAL = new IcosahedronGeometry(1, 0);
const GEO_CITADEL = new DodecahedronGeometry(1, 0);
const GEO_RING_THIN = new TorusGeometry(1, 0.036, 6, 32);
const GEO_RING_MED = new TorusGeometry(1, 0.052, 6, 32);
const GEO_BASTION_RING = new TorusGeometry(1, 0.085, 8, 24);
const GEO_BASTION_TURRET = new BoxGeometry(0.14, 0.11, 0.18);
const GEO_SATURN_INNER = new RingGeometry(1.26, 1.56, 40);
const GEO_SATURN_OUTER = new RingGeometry(1.65, 2.12, 40);
const GEO_ACCRETION_DISC = new RingGeometry(1.25, 2.6, 40);
const GEO_BASE_RING = new RingGeometry(0.18, 0.28, 20);
const GEO_TETHER_STEM = new CylinderGeometry(0.018, 0.018, 1, 6);
const GEO_WONDER_RING = new TorusGeometry(1, 0.045, 6, 28);
const GEO_BELT_RING = new TorusGeometry(1, 0.035, 8, 48);
const GEO_BELT_DISC = new CircleGeometry(1, 32);
const GEO_FOG_PLANE = new PlaneGeometry(70, 70);

// Exact 2D polygon silhouettes from SpaceCanvas.tsx bakeShip() extruded into cached 3D hulls (+Z forward)
const SHIP_SCALE = 0.024;
const SHIP_HULL_POLYS: Record<FleetSkinId, readonly number[]> = {
  chevron: [18, 0, -12, 11, -8, 3, -15, 0, -8, -3, -12, -11],
  lance: [23, 0, 4, 4, -12, 7, -9, 2, -15, 0, -9, -2, -12, -7, 4, -4],
  crescent: [17, 0, 5, 10, -11, 14, -15, 11, -3, 5, -7, 0, -3, -5, -15, -11, -11, -14, 5, -10],
  valkyrie: [18, 0, 7, 3, 13, 11, 4, 13, -11, 7, -14, 2, -14, -2, -11, -7, 4, -13, 13, -11, 7, -3],
  trident: [22, 0, 8, 3, 14, 9, 4, 11, -12, 11, -15, 5, -11, 2, -11, -2, -15, -5, -12, -11, 4, -11, 14, -9, 8, -3],
  phoenix: [19, 0, 6, 4, -2, 14, -11, 13, -6, 7, -14, 6, -9, 2, -17, 0, -9, -2, -14, -6, -6, -7, -11, -13, -2, -14, 6, -4],
  starwing: [17, 0, 5, 4, -6, 13, -14, 8, -9, 2, -14, 0, -9, -2, -14, -8, -6, -13, 5, -4],
};

function extrudeShipPoly(pts: readonly number[], depth: number, bevel = 0.012): ExtrudeGeometry {
  const shape = new Shape();
  for (let i = 0; i < pts.length; i += 2) {
    const sx = pts[i + 1] * SHIP_SCALE;
    const sy = pts[i] * SHIP_SCALE;
    if (i === 0) shape.moveTo(sx, sy);
    else shape.lineTo(sx, sy);
  }
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth / 2);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

const GEO_SHIP_HULLS: Record<FleetSkinId, ExtrudeGeometry> = {
  chevron: extrudeShipPoly(SHIP_HULL_POLYS.chevron, 0.055, 0.012),
  lance: extrudeShipPoly(SHIP_HULL_POLYS.lance, 0.05, 0.01),
  crescent: extrudeShipPoly(SHIP_HULL_POLYS.crescent, 0.05, 0.01),
  valkyrie: extrudeShipPoly(SHIP_HULL_POLYS.valkyrie, 0.052, 0.011),
  trident: extrudeShipPoly(SHIP_HULL_POLYS.trident, 0.056, 0.011),
  phoenix: extrudeShipPoly(SHIP_HULL_POLYS.phoenix, 0.052, 0.011),
  starwing: extrudeShipPoly(SHIP_HULL_POLYS.starwing, 0.048, 0.01),
};
const GEO_SHIP_COCKPIT = extrudeShipPoly([10, 0, 0, 2.4, -7, 0, 0, -2.4], 0.032, 0.006);
const GEO_CRESCENT_CORE = extrudeShipPoly([13, 0, 2, 5, -5, 0, 2, -5], 0.044, 0.004);
const GEO_PHOENIX_PLUME = extrudeShipPoly([-8, 0, -15, 3, -20, 0, -15, -3], 0.036, 0.006);
const GEO_VALKYRIE_POD = new CylinderGeometry(0.046, 0.054, 0.22, 8);
GEO_VALKYRIE_POD.rotateX(Math.PI / 2);
const GEO_TRIDENT_SPEAR = new ConeGeometry(0.032, 0.24, 5);
GEO_TRIDENT_SPEAR.rotateX(Math.PI / 2);
const GEO_THRUSTER_PLUME = new ConeGeometry(0.085, 0.44, 6);
GEO_THRUSTER_PLUME.rotateX(-Math.PI / 2);

// Shared static materials for signature fleet details (never disposed)
const MAT_SHIP_COCKPIT = new MeshBasicMaterial({ color: 0xf4fbff });
const MAT_PHOENIX_PLUME = new MeshBasicMaterial({ color: 0xfef08a });
const MAT_VALKYRIE_POD = new MeshBasicMaterial({ color: 0xe0f7ff });
const MAT_CRESCENT_CORE = new MeshBasicMaterial({ color: 0xf4fbff, transparent: true, opacity: 0.92 });

const DEFAULT_YAW = 0;
const DEFAULT_PITCH = 34;
const MIN_PITCH = 18;
const MAX_PITCH = 78;

function planetRadius(planet: Planet): number {
  return 0.42 + planet.growthRate * 0.085;
}

function planetElevation(planet: Planet, seed = 0): number {
  if (planet.z !== undefined && planet.z !== 0) return planet.z;
  const h = Math.sin((planet.id + 1) * 12.9898 + planet.x * 78.233 + planet.y * 37.719 + seed * 19.13) * 43758.5453;
  const frac = h - Math.floor(h);
  return Number(((frac * 2 - 1) * 1.8).toFixed(3));
}

function fleetScale(skin: FleetSkinId, ships: number): number {
  const bulk = ships >= 70 ? 1.65 : ships >= 30 ? 1.3 : ships >= 10 ? 1.0 : 0.72;
  if (skin === 'lance' || skin === 'trident') return bulk * 0.9;
  if (skin === 'phoenix' || skin === 'valkyrie' || skin === 'starwing') return bulk * 1.12;
  if (skin === 'crescent') return bulk * 1.05;
  return bulk;
}

interface SkinTexturePair {
  map: CanvasTexture;
  bumpMap: CanvasTexture;
  emissiveMap?: CanvasTexture;
}

// Procedural 512x256 value-noise texture & bumpMap cache per PlanetSkinId
const SKIN_TEXTURE_CACHE = new Map<PlanetSkinId, SkinTexturePair>();
let CLOUD_TEXTURE_CACHE: CanvasTexture | null = null;

function hash2D(ix: number, iy: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function periodicValueNoise(u: number, v: number, freqX: number, freqY: number, seed: number): number {
  const x = u * freqX;
  const y = v * freqY;
  const ix0 = Math.floor(x);
  const iy0 = Math.floor(y);
  const fx = x - ix0;
  const fy = y - iy0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const wx0 = ((ix0 % freqX) + freqX) % freqX;
  const wx1 = (wx0 + 1) % freqX;
  const wy0 = ((iy0 % freqY) + freqY) % freqY;
  const wy1 = (wy0 + 1) % freqY;
  const n00 = hash2D(wx0, wy0, seed);
  const n10 = hash2D(wx1, wy0, seed);
  const n01 = hash2D(wx0, wy1, seed);
  const n11 = hash2D(wx1, wy1, seed);
  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbmPeriodic(u: number, v: number, baseFreqX: number, baseFreqY: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = baseFreqX;
  let fy = baseFreqY;
  for (let i = 0; i < octaves; i++) {
    sum += amp * periodicValueNoise(u, v, fx, fy, seed + i * 17.3);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

function getCloudTexture(): CanvasTexture {
  if (CLOUD_TEXTURE_CACHE) return CLOUD_TEXTURE_CACHE;
  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(W, H);
    const data = img.data;
    for (let y = 0; y < H; y++) {
      const v = y / H;
      const latFade = Math.sin(v * Math.PI);
      for (let x = 0; x < W; x++) {
        const u = x / W;
        const n = fbmPeriodic(u + 0.12 * Math.sin(v * Math.PI * 2), v, 8, 4, 4, 91.7);
        const density = Math.max(0, (n - 0.52) * 2.4) * (0.45 + 0.55 * latFade);
        const idx = (y * W + x) * 4;
        data[idx] = 244;
        data[idx + 1] = 248;
        data[idx + 2] = 255;
        data[idx + 3] = Math.min(230, Math.round(density * 235));
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new CanvasTexture(canvas);
  tex.needsUpdate = true;
  CLOUD_TEXTURE_CACHE = tex;
  return tex;
}

function getSkinTextures(skin: PlanetSkinId): SkinTexturePair | null {
  if (skin === 'crystal-core' || skin === 'quantum-orb') return null;
  const cached = SKIN_TEXTURE_CACHE.get(skin);
  if (cached) return cached;

  const W = 512;
  const H = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = W;
  colorCanvas.height = H;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = W;
  bumpCanvas.height = H;
  const emissiveCanvas = skin === 'volcanic-forge' ? document.createElement('canvas') : null;
  if (emissiveCanvas) {
    emissiveCanvas.width = W;
    emissiveCanvas.height = H;
  }

  const cCtx = colorCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const eCtx = emissiveCanvas?.getContext('2d') ?? null;

  if (cCtx && bCtx) {
    const cImg = cCtx.createImageData(W, H);
    const bImg = bCtx.createImageData(W, H);
    const eImg = eCtx ? eCtx.createImageData(W, H) : null;
    const cd = cImg.data;
    const bd = bImg.data;
    const ed = eImg?.data;

    for (let y = 0; y < H; y++) {
      const v = y / H;
      const polar = Math.abs(v - 0.5) * 2;
      for (let x = 0; x < W; x++) {
        const u = x / W;
        const idx = (y * W + x) * 4;
        let r = 200;
        let g = 200;
        let b = 200;
        let er = 0;
        let eg = 0;
        let eb = 0;
        let height = 128;

        if (skin === 'terrestrial') {
          const cont = fbmPeriodic(u, v, 6, 3, 4, 11.3);
          const detail = fbmPeriodic(u, v, 18, 9, 3, 47.1);
          const elev = cont * 0.78 + detail * 0.22;
          if (polar > 0.84 - detail * 0.08) {
            r = 232;
            g = 242;
            b = 252;
            height = 175 + Math.round(detail * 40);
          } else if (elev > 0.52) {
            const hNorm = (elev - 0.52) / 0.48;
            r = Math.round(115 + hNorm * 85);
            g = Math.round(176 + (1 - hNorm * 0.45) * 42);
            b = Math.round(126 + hNorm * 40);
            height = 148 + Math.round(hNorm * 105);
          } else {
            const depth = elev / 0.52;
            r = Math.round(118 + depth * 58);
            g = Math.round(166 + depth * 44);
            b = Math.round(212 + depth * 28);
            height = Math.round(70 + depth * 45);
          }
        } else if (skin === 'volcanic-forge') {
          const crust = fbmPeriodic(u, v, 8, 4, 4, 29.4);
          const ridge = Math.abs(fbmPeriodic(u, v, 14, 7, 3, 63.2) - 0.5) * 2;
          const lava = Math.max(0, 1 - ridge * 4.2);
          if (lava > 0.12) {
            r = Math.min(255, Math.round(220 + lava * 35));
            g = Math.round(76 + lava * 135);
            b = Math.round(18 + lava * 28);
            er = Math.min(255, Math.round(235 + lava * 20));
            eg = Math.round(85 + lava * 125);
            eb = Math.round(20 + lava * 30);
            height = Math.round(45 + (1 - lava) * 60);
          } else {
            const rock = 24 + Math.round(crust * 34);
            r = rock + 8;
            g = rock;
            b = rock + 4;
            height = Math.round(135 + crust * 120);
          }
        } else if (skin === 'cyber-grid') {
          const gx = Math.abs(((u * 16) % 1) - 0.5);
          const gy = Math.abs(((v * 8) % 1) - 0.5);
          const line = gx < 0.055 || gy < 0.055;
          const node = gx < 0.12 && gy < 0.12;
          const texN = fbmPeriodic(u, v, 12, 6, 2, 7.7);
          if (line) {
            r = 228;
            g = 246;
            b = 255;
            height = 225;
          } else if (node) {
            r = 185;
            g = 228;
            b = 252;
            height = 195;
          } else {
            const base = 34 + Math.round(texN * 26);
            r = base;
            g = base + 18;
            b = base + 42;
            height = 95 + Math.round(texN * 30);
          }
        } else if (skin === 'saturn-halo') {
          const warp = fbmPeriodic(u, v, 6, 12, 3, 53.9) * 0.045;
          const band = Math.sin((v + warp) * Math.PI * 14) * 0.5 + 0.5;
          const fine = fbmPeriodic(u, v, 10, 20, 2, 19.2);
          const lum = 0.7 + band * 0.22 + fine * 0.08;
          r = Math.min(255, Math.round(238 * lum));
          g = Math.min(255, Math.round(208 * lum));
          b = Math.min(255, Math.round(162 * lum));
          height = Math.round(105 + band * 60 + fine * 30);
        } else if (skin === 'citadel-hex') {
          // Procedural staggered hexagonal armor plating
          const sx = u * 12;
          const sy = v * 6 * 1.1547;
          const baseRow = Math.floor(sy);
          const baseCol = Math.floor(sx);
          let d1 = 999;
          let d2 = 999;
          let cellSeed = 0;
          for (let dr = -1; dr <= 1; dr++) {
            const rr = baseRow + dr;
            const offset = ((rr % 2) + 2) % 2 === 1 ? 0.5 : 0;
            for (let dc = -1; dc <= 1; dc++) {
              const cc = baseCol + dc;
              const cx = cc + offset + 0.5;
              const cy = rr + 0.5;
              const dx = sx - cx;
              const dy = (sy - cy) / 1.1547;
              const dist = Math.hypot(dx, dy);
              if (dist < d1) {
                d2 = d1;
                d1 = dist;
                cellSeed = hash2D(((cc % 12) + 12) % 12, ((rr % 7) + 7) % 7, 42.1);
              } else if (dist < d2) {
                d2 = dist;
              }
            }
          }
          const seam = d2 - d1 < 0.075;
          if (seam) {
            r = 58;
            g = 70;
            b = 88;
            height = 68;
          } else {
            const plate = Math.round(168 + cellSeed * 56);
            r = plate;
            g = Math.min(255, plate + 8);
            b = Math.min(255, plate + 18);
            height = 172 + Math.round(cellSeed * 48);
          }
        } else {
          // dyson-ring
          const panel = fbmPeriodic(u, v, 16, 8, 2, 81.1);
          const seam = ((u * 24) % 1) < 0.06 || ((v * 10) % 1) < 0.08;
          if (seam) {
            r = 100;
            g = 116;
            b = 139;
            height = 75;
          } else {
            const vShade = 175 + Math.round(panel * 55);
            r = vShade;
            g = vShade + 6;
            b = Math.min(255, vShade + 14);
            height = 155 + Math.round(panel * 70);
          }
        }

        cd[idx] = r;
        cd[idx + 1] = g;
        cd[idx + 2] = b;
        cd[idx + 3] = 255;

        bd[idx] = height;
        bd[idx + 1] = height;
        bd[idx + 2] = height;
        bd[idx + 3] = 255;

        if (ed) {
          ed[idx] = er;
          ed[idx + 1] = eg;
          ed[idx + 2] = eb;
          ed[idx + 3] = 255;
        }
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
    if (eCtx && eImg) eCtx.putImageData(eImg, 0, 0);
  }

  const map = new CanvasTexture(colorCanvas);
  map.needsUpdate = true;
  const bumpMap = new CanvasTexture(bumpCanvas);
  bumpMap.needsUpdate = true;
  let emissiveMap: CanvasTexture | undefined;
  if (emissiveCanvas) {
    emissiveMap = new CanvasTexture(emissiveCanvas);
    emissiveMap.needsUpdate = true;
  }
  const pair: SkinTexturePair = { map, bumpMap, emissiveMap };
  SKIN_TEXTURE_CACHE.set(skin, pair);
  return pair;
}

interface LabelEntry {
  sprite: Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  texture: CanvasTexture;
  text: string;
  color: string;
}

function createLabelEntry(): LabelEntry {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  const material = new SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new Sprite(material);
  sprite.scale.set(1.8, 0.72, 1);
  return { sprite, canvas, ctx, texture, text: '', color: '' };
}

function updateLabelEntry(entry: LabelEntry, text: string, color: string) {
  if (entry.text === text && entry.color === color) return;
  entry.text = text;
  entry.color = color;
  const { ctx, texture } = entry;
  if (ctx) {
    ctx.clearRect(0, 0, 160, 64);
    ctx.font = '700 28px sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 80, 34);
  }
  texture.needsUpdate = true;
}

function computeFriendlyEmitters(snapshot: TurnSnapshot): Array<{ x: number; y: number }> {
  const points: Array<{ x: number; y: number }> = [];
  for (const planet of snapshot.planets) {
    if (planet.owner === 1) points.push({ x: planet.x, y: planet.y });
  }
  for (const fleet of snapshot.fleets) {
    if (fleet.owner !== 1) continue;
    const src = snapshot.planets[fleet.sourceId];
    const dst = snapshot.planets[fleet.destinationId];
    if (!src || !dst) continue;
    const progress = 1 - fleet.turnsRemaining / Math.max(1, fleet.totalTurns);
    points.push({
      x: src.x + (dst.x - src.x) * progress,
      y: src.y + (dst.y - src.y) * progress,
    });
  }
  return points;
}

function detailsVisibleWithEmitters(
  planet: Planet,
  emitters: readonly { x: number; y: number }[],
  topology: SpireTopology | undefined
): boolean {
  const fog = topology?.fogOfWar;
  if (!fog) return true;
  if (planet.owner === 1) return true;
  let near = false;
  for (const em of emitters) {
    const dist = Math.hypot(planet.x - em.x, planet.y - em.y);
    if (dist <= FOG_JAMMING_CLOSE_RANGE) return true;
    if (dist <= fog.sensorRadius) near = true;
  }
  for (const cloud of fog.jammingClouds ?? []) {
    if (isPointInPolygon(planet.x, planet.y, cloud.points)) return false;
  }
  return near;
}

function buildFleetMesh(
  skin: FleetSkinId,
  mat: MeshLambertMaterial,
  accentMat: MeshBasicMaterial,
  thrusterMat: MeshBasicMaterial
): Group {
  const g = new Group();
  const hull = new Mesh(GEO_SHIP_HULLS[skin], mat);
  g.add(hull);

  if (skin === 'starwing') {
    // Crisp cruciform / X-wing silhouette
    const foilA = new Mesh(GEO_SHIP_HULLS.starwing, mat);
    foilA.scale.set(1, 0.6, 1);
    foilA.rotation.z = 0.26;
    const foilB = new Mesh(GEO_SHIP_HULLS.starwing, mat);
    foilB.scale.set(1, 0.6, 1);
    foilB.rotation.z = -0.26;
    g.add(foilA, foilB);
  } else if (skin === 'valkyrie') {
    // Twin glowing white/cyan rear engine pods (-x, +x)
    const podL = new Mesh(GEO_VALKYRIE_POD, MAT_VALKYRIE_POD);
    podL.position.set(-4.5 * SHIP_SCALE, 0.015, -12 * SHIP_SCALE);
    const podR = new Mesh(GEO_VALKYRIE_POD, MAT_VALKYRIE_POD);
    podR.position.set(4.5 * SHIP_SCALE, 0.015, -12 * SHIP_SCALE);
    g.add(podL, podR);
  } else if (skin === 'trident') {
    // 3 distinct sharp forward spears (central lance + 2 flanking spears)
    const centerSpear = new Mesh(GEO_TRIDENT_SPEAR, accentMat);
    centerSpear.position.set(0, 0.032, 16 * SHIP_SCALE);
    const leftSpear = new Mesh(GEO_TRIDENT_SPEAR, accentMat);
    leftSpear.scale.set(0.85, 0.85, 0.85);
    leftSpear.position.set(-8 * SHIP_SCALE, 0.028, 9 * SHIP_SCALE);
    const rightSpear = new Mesh(GEO_TRIDENT_SPEAR, accentMat);
    rightSpear.scale.set(0.85, 0.85, 0.85);
    rightSpear.position.set(8 * SHIP_SCALE, 0.028, 9 * SHIP_SCALE);
    g.add(centerSpear, leftSpear, rightSpear);
  } else if (skin === 'crescent') {
    // Glowing inner plasma edge / diamond core
    const core = new Mesh(GEO_CRESCENT_CORE, MAT_CRESCENT_CORE);
    core.position.set(0, 0.012, 0);
    g.add(core);
  } else if (skin === 'phoenix') {
    // Iconic golden (0xfef08a) tail plume
    const tailPlume = new Mesh(GEO_PHOENIX_PLUME, MAT_PHOENIX_PLUME);
    tailPlume.position.set(0, 0.005, 0);
    g.add(tailPlume);
  }

  // Bright dorsal cockpit canopy (0xf4fbff) on every hull
  const cockpit = new Mesh(GEO_SHIP_COCKPIT, MAT_SHIP_COCKPIT);
  cockpit.position.set(0, 0.036, 0);
  g.add(cockpit);

  const plume = new Mesh(GEO_THRUSTER_PLUME, thrusterMat);
  plume.position.set(0, 0, -0.42);
  g.add(plume);
  return g;
}

const FRESNEL_VERT = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRESNEL_FRAG = `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.6);
    gl_FragColor = vec4(uColor, fresnel * uIntensity);
  }
`;

interface PlanetNode {
  group: Group;
  core: Mesh;
  coreMat: MeshPhongMaterial;
  atmoMat: ShaderMaterial;
  cloudMesh?: Mesh;
  wireMat?: MeshBasicMaterial;
  innerCoreMat?: MeshPhongMaterial;
  dysonRings?: Mesh[];
  quantumRings?: Group[];
  attachments: Array<Mesh | Group>;
  attachmentMats: Array<MeshBasicMaterial | MeshPhongMaterial | MeshLambertMaterial | ShaderMaterial>;
  tether: Mesh;
  baseRing: Mesh;
  skinId: PlanetSkinId;
  hitPulse: number;
  baseRadius: number;
}

function createPlanetNode(id: number, skin: PlanetSkinId, color: number): PlanetNode {
  const group = new Group();
  group.userData.id = id;

  const texPair = getSkinTextures(skin);
  const coreGeo =
    skin === 'crystal-core'
      ? GEO_CRYSTAL
      : skin === 'citadel-hex'
        ? GEO_CITADEL
        : GEO_SPHERE_SMOOTH;

  const coreMat = new MeshPhongMaterial({
    color,
    map: texPair?.map ?? null,
    bumpMap: texPair?.bumpMap ?? null,
    bumpScale: skin === 'citadel-hex' ? 0.055 : 0.045,
    emissiveMap: texPair?.emissiveMap ?? null,
    specular: skin === 'crystal-core' || skin === 'quantum-orb' ? new Color(0xffffff) : new Color(0x222222),
    shininess: skin === 'crystal-core' ? 110 : skin === 'quantum-orb' ? 105 : skin === 'citadel-hex' ? 55 : 35,
    flatShading: skin === 'crystal-core' || skin === 'citadel-hex',
    transparent: skin === 'crystal-core',
    opacity: skin === 'crystal-core' ? 0.78 : 1,
  });
  const core = new Mesh(coreGeo, coreMat);
  core.userData.id = id;
  group.add(core);

  const attachments: Array<Mesh | Group> = [];
  const attachmentMats: Array<MeshBasicMaterial | MeshPhongMaterial | MeshLambertMaterial | ShaderMaterial> = [];

  const atmoMat = new ShaderMaterial({
    vertexShader: FRESNEL_VERT,
    fragmentShader: FRESNEL_FRAG,
    uniforms: {
      uColor: { value: new Color(color) },
      uIntensity: { value: 0.72 },
    },
    transparent: true,
    blending: AdditiveBlending,
    side: FrontSide,
    depthWrite: false,
  });
  const atmoMesh = new Mesh(GEO_SPHERE_SMOOTH, atmoMat);
  atmoMesh.scale.setScalar(1.15);
  group.add(atmoMesh);
  attachments.push(atmoMesh);
  attachmentMats.push(atmoMat);

  let cloudMesh: Mesh | undefined;
  let wireMat: MeshBasicMaterial | undefined;
  let innerCoreMat: MeshPhongMaterial | undefined;
  let dysonRings: Mesh[] | undefined;
  let quantumRings: Group[] | undefined;

  if (skin === 'terrestrial') {
    const cloudMat = new MeshLambertMaterial({
      map: getCloudTexture(),
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    cloudMesh = new Mesh(GEO_SPHERE_SMOOTH, cloudMat);
    cloudMesh.scale.setScalar(1.038);
    group.add(cloudMesh);
    attachments.push(cloudMesh);
    attachmentMats.push(cloudMat);
  } else if (skin === 'cyber-grid') {
    wireMat = new MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.48 });
    const wire = new Mesh(GEO_WIRE_SHELL, wireMat);
    group.add(wire);
    attachments.push(wire);
    attachmentMats.push(wireMat);
  } else if (skin === 'crystal-core') {
    innerCoreMat = new MeshPhongMaterial({
      color: 0xe2f1ff,
      emissive: color,
      emissiveIntensity: 0.9,
      shininess: 100,
      transparent: true,
      opacity: 0.92,
      flatShading: true,
    });
    const innerCore = new Mesh(GEO_CRYSTAL, innerCoreMat);
    innerCore.scale.setScalar(0.54);
    innerCore.rotation.set(0.4, 0.7, 0.2);
    group.add(innerCore);
    attachments.push(innerCore);
    attachmentMats.push(innerCoreMat);
  } else if (skin === 'dyson-ring') {
    const goldMat1 = new MeshPhongMaterial({
      color: 0xfacc15,
      specular: 0xfef08a,
      emissive: 0x78350f,
      emissiveIntensity: 0.25,
      shininess: 95,
    });
    const goldMat2 = new MeshPhongMaterial({
      color: 0xf59e0b,
      specular: 0xfef08a,
      emissive: 0x78350f,
      emissiveIntensity: 0.25,
      shininess: 95,
    });
    const nodeMat = new MeshBasicMaterial({ color: 0xfef08a });
    const r1 = new Mesh(GEO_RING_MED, goldMat1);
    r1.scale.setScalar(1.38);
    r1.rotation.set(0.75, 0.25, 0);
    const r2 = new Mesh(GEO_RING_MED, goldMat2);
    r2.scale.setScalar(1.44);
    r2.rotation.set(-0.65, 0.9, 0.4);
    for (const ring of [r1, r2]) {
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        const nodeMesh = new Mesh(GEO_SPHERE_LOW, nodeMat);
        nodeMesh.scale.setScalar(0.068);
        nodeMesh.position.set(Math.cos(a), Math.sin(a), 0);
        ring.add(nodeMesh);
      }
    }
    group.add(r1, r2);
    dysonRings = [r1, r2];
    attachments.push(r1, r2);
    attachmentMats.push(goldMat1, goldMat2, nodeMat);
  } else if (skin === 'saturn-halo') {
    const innerMat = new MeshLambertMaterial({
      color: 0xe2e8f0,
      side: DoubleSide,
      transparent: true,
      opacity: 0.52,
    });
    const outerMat = new MeshLambertMaterial({
      color: 0xfde68a,
      side: DoubleSide,
      transparent: true,
      opacity: 0.68,
    });
    const innerBand = new Mesh(GEO_SATURN_INNER, innerMat);
    innerBand.rotation.set(Math.PI / 2 - 0.38, 0.18, 0);
    const outerBand = new Mesh(GEO_SATURN_OUTER, outerMat);
    outerBand.rotation.set(Math.PI / 2 - 0.38, 0.18, 0);
    group.add(innerBand, outerBand);
    attachments.push(innerBand, outerBand);
    attachmentMats.push(innerMat, outerMat);
  } else if (skin === 'quantum-orb') {
    const orbMat = new MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 });
    const beadMat = new MeshBasicMaterial({ color: 0xf4fbff });
    quantumRings = [];
    const tilts: Array<[number, number, number]> = [
      [0.3, 0.1, 0],
      [Math.PI / 2 + 0.3, 0.2, 0],
      [0.2, Math.PI / 2 - 0.2, 0],
    ];
    for (const [rx, ry, rz] of tilts) {
      const ringGroup = new Group();
      ringGroup.rotation.set(rx, ry, rz);
      const ring = new Mesh(GEO_RING_THIN, orbMat);
      ring.scale.setScalar(1.42);
      const beadA = new Mesh(GEO_SPHERE_LOW, beadMat);
      beadA.scale.setScalar(0.072);
      beadA.position.set(1.42, 0, 0);
      const beadB = new Mesh(GEO_SPHERE_LOW, beadMat);
      beadB.scale.setScalar(0.072);
      beadB.position.set(-1.42, 0, 0);
      ringGroup.add(ring, beadA, beadB);
      group.add(ringGroup);
      quantumRings.push(ringGroup);
      attachments.push(ringGroup);
    }
    attachmentMats.push(orbMat, beadMat);
  } else if (skin === 'citadel-hex') {
    const defMat = new MeshPhongMaterial({ color: 0x94a3b8, specular: 0xe2e8f0, shininess: 85 });
    const ring = new Mesh(GEO_BASTION_RING, defMat);
    ring.scale.setScalar(1.44);
    ring.rotation.x = Math.PI / 2;
    group.add(ring);
    attachments.push(ring);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      const turret = new Mesh(GEO_BASTION_TURRET, defMat);
      turret.position.set(Math.cos(a) * 1.44, 0, Math.sin(a) * 1.44);
      turret.rotation.y = -a;
      group.add(turret);
      attachments.push(turret);
    }
    attachmentMats.push(defMat);
  }

  const tetherMat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.28 });
  const tether = new Mesh(GEO_TETHER_STEM, tetherMat);
  const baseRingMat = new MeshBasicMaterial({ color, side: DoubleSide, transparent: true, opacity: 0.36 });
  const baseRing = new Mesh(GEO_BASE_RING, baseRingMat);
  baseRing.rotation.x = -Math.PI / 2;
  attachmentMats.push(tetherMat, baseRingMat);

  return {
    group,
    core,
    coreMat,
    atmoMat,
    cloudMesh,
    wireMat,
    innerCoreMat,
    dysonRings,
    quantumRings,
    attachments,
    attachmentMats,
    tether,
    baseRing,
    skinId: skin,
    hitPulse: 0,
    baseRadius: 1,
  };
}

function disposePlanetNode(node: PlanetNode, scene: Scene) {
  scene.remove(node.group);
  scene.remove(node.tether);
  scene.remove(node.baseRing);
  node.coreMat.dispose();
  for (const m of node.attachmentMats) m.dispose();
}

// Pooled overlay manager for orders, guide arrow, hyperspace lanes, wonders, asteroid belt, black hole
class OverlayBag {
  readonly group = new Group();
  private linePool: Line[] = [];
  private activeLines = 0;
  private wonderPool: Mesh[] = [];
  private activeWonders = 0;
  private beltGroup: Group | null = null;
  private beltRocks: Array<{ mesh: Mesh; angle: number; dist: number; yOff: number; speed: number; spinX: number; spinY: number }> = [];
  private beltRockMats: MeshLambertMaterial[] = [];
  private blackHoleGroup: Group | null = null;
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogCtx: CanvasRenderingContext2D | null = null;
  private fogTexture: CanvasTexture | null = null;
  private fogMesh: Mesh | null = null;
  private fogMat: MeshBasicMaterial | null = null;
  private jammingGroup: Group | null = null;
  private lastJammingRef: unknown = null;
  private previewLine: Line;
  private previewGeo: BufferGeometry;
  private previewMat: LineBasicMaterial;

  constructor() {
    this.previewGeo = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]);
    this.previewMat = new LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 });
    this.previewLine = new Line(this.previewGeo, this.previewMat);
    this.previewLine.visible = false;
    this.group.add(this.previewLine);
  }

  setPreviewLine(ax: number, ay: number, az: number, bx: number, by: number, bz: number, color: number) {
    const pos = this.previewGeo.getAttribute('position') as Float32BufferAttribute;
    pos.setXYZ(0, ax, ay, az);
    pos.setXYZ(1, bx, by, bz);
    pos.needsUpdate = true;
    this.previewMat.color.setHex(color);
    this.previewLine.visible = true;
  }

  hidePreviewLine() {
    this.previewLine.visible = false;
  }

  private pushLine(ax: number, ay: number, az: number, bx: number, by: number, bz: number, color: number, opacity = 0.82) {
    let line = this.linePool[this.activeLines];
    if (!line) {
      const geo = new BufferGeometry().setFromPoints([new Vector3(), new Vector3()]);
      const mat = new LineBasicMaterial({ color, transparent: true, opacity });
      line = new Line(geo, mat);
      this.linePool.push(line);
      this.group.add(line);
    }
    const pos = line.geometry.getAttribute('position') as Float32BufferAttribute;
    pos.setXYZ(0, ax, ay, az);
    pos.setXYZ(1, bx, by, bz);
    pos.needsUpdate = true;
    const mat = line.material as LineBasicMaterial;
    mat.color.setHex(color);
    mat.opacity = opacity;
    line.visible = true;
    this.activeLines++;
  }

  private pushWonderRing(x: number, y: number, z: number, scale: number, color: number) {
    let ring = this.wonderPool[this.activeWonders];
    if (!ring) {
      const mat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.78 });
      ring = new Mesh(GEO_WONDER_RING, mat);
      ring.rotation.x = Math.PI / 2;
      this.wonderPool.push(ring);
      this.group.add(ring);
    }
    (ring.material as MeshBasicMaterial).color.setHex(color);
    ring.position.set(x, y, z);
    ring.scale.setScalar(scale);
    ring.visible = true;
    this.activeWonders++;
  }

  sync(
    snapshot: TurnSnapshot,
    elevations: Map<number, number>,
    orders: readonly Order[],
    topology: SpireTopology | undefined,
    guide: { fromId: number; toId: number } | null,
    wonders: readonly PlanetWonder[]
  ) {
    this.activeLines = 0;
    this.activeWonders = 0;

    const altOf = (p: Planet) => elevations.get(p.id) ?? 0;

    for (const order of orders) {
      const src = snapshot.planets[order.sourceId];
      const dst = snapshot.planets[order.destinationId];
      if (src && dst) this.pushLine(src.x, altOf(src), src.y, dst.x, altOf(dst), dst.y, 0xfbbf24, 0.85);
    }

    if (guide) {
      const src = snapshot.planets[guide.fromId];
      const dst = snapshot.planets[guide.toId];
      if (src && dst) this.pushLine(src.x, altOf(src), src.y, dst.x, altOf(dst), dst.y, 0x38bdf8, 0.92);
    }

    for (const lane of topology?.hyperspaceLanes ?? []) {
      const src = snapshot.planets[lane.fromId];
      const dst = snapshot.planets[lane.toId];
      if (src && dst) this.pushLine(src.x, altOf(src), src.y, dst.x, altOf(dst), dst.y, 0x22d3ee, 0.55);
    }

    for (let i = this.activeLines; i < this.linePool.length; i++) {
      this.linePool[i].visible = false;
    }

    if (topology?.asteroidBelt) {
      const { cx, cy, radius } = topology.asteroidBelt;
      if (!this.beltGroup) {
        this.beltGroup = new Group();
        const ring = new Mesh(
          GEO_BELT_RING,
          new MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.78 })
        );
        ring.rotation.x = Math.PI / 2;
        const disc = new Mesh(
          GEO_BELT_DISC,
          new MeshBasicMaterial({
            color: 0xf59e0b,
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
            side: DoubleSide,
          })
        );
        disc.rotation.x = -Math.PI / 2;
        this.beltGroup.add(ring, disc);

        const amberMat = new MeshLambertMaterial({ color: 0xd97706 });
        const slateMat = new MeshLambertMaterial({ color: 0x64748b });
        this.beltRockMats = [amberMat, slateMat];
        for (let i = 0; i < 24; i++) {
          const rock = new Mesh(GEO_CITADEL, i % 2 === 0 ? amberMat : slateMat);
          const angle = (i / 24) * Math.PI * 2 + (i % 3) * 0.21;
          const dist = 0.22 + ((i * 37) % 100) / 135; // 0.22..0.96
          const yOff = (((i * 19) % 11) - 5) * 0.025;
          const rockScale = 0.045 + ((i * 13) % 7) * 0.007;
          rock.scale.set(rockScale * 1.2, rockScale * 0.85, rockScale);
          rock.position.set(Math.cos(angle) * dist, yOff, Math.sin(angle) * dist);
          rock.rotation.set(i * 0.7, i * 1.1, i * 0.4);
          this.beltGroup.add(rock);
          this.beltRocks.push({
            mesh: rock,
            angle,
            dist,
            yOff,
            speed: (i % 2 === 0 ? 1 : -1) * (0.14 + (i % 5) * 0.04),
            spinX: 0.5 + (i % 4) * 0.35,
            spinY: 0.7 + (i % 3) * 0.4,
          });
        }
        this.group.add(this.beltGroup);
      }
      this.beltGroup.position.set(cx, 0.05, cy);
      this.beltGroup.scale.setScalar(Math.max(0.4, radius));
      this.beltGroup.visible = true;
    } else if (this.beltGroup) {
      this.beltGroup.visible = false;
    }

    if (topology?.fogOfWar) {
      if (!this.fogMesh) {
        this.fogCanvas = document.createElement('canvas');
        this.fogCanvas.width = 320;
        this.fogCanvas.height = 320;
        this.fogCtx = this.fogCanvas.getContext('2d');
        this.fogTexture = new CanvasTexture(this.fogCanvas);
        this.fogMat = new MeshBasicMaterial({
          map: this.fogTexture,
          transparent: true,
          depthWrite: false,
        });
        this.fogMesh = new Mesh(GEO_FOG_PLANE, this.fogMat);
        this.fogMesh.rotation.x = -Math.PI / 2;
        this.fogMesh.position.set(15, 0.04, 15);
        this.group.add(this.fogMesh);
      }
      this.fogMesh.visible = true;

      if (this.fogCtx && this.fogCanvas && this.fogTexture) {
        const ctx = this.fogCtx;
        const cw = this.fogCanvas.width;
        const ch = this.fogCanvas.height;
        const sr = topology.fogOfWar.sensorRadius;
        const clouds = topology.fogOfWar.jammingClouds ?? [];
        const worldToPxX = (wx: number) => ((wx + 20) / 70) * cw;
        const worldToPxY = (wy: number) => ((wy + 20) / 70) * ch;
        const worldToPxR = (wr: number) => (wr / 70) * cw;

        ctx.globalCompositeOperation = 'source-over';
        ctx.clearRect(0, 0, cw, ch);
        ctx.fillStyle = 'rgba(3, 7, 20, 0.72)';
        ctx.fillRect(0, 0, cw, ch);

        ctx.globalCompositeOperation = 'destination-out';
        const pr = worldToPxR(sr);
        for (const pl of snapshot.planets) {
          if (pl.owner !== 1) continue;
          const px = worldToPxX(pl.x);
          const py = worldToPxY(pl.y);
          const grad = ctx.createRadialGradient(px, py, pr * 0.68, px, py, pr);
          grad.addColorStop(0, 'rgba(0,0,0,1)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fill();
        }
        for (const f of snapshot.fleets) {
          if (f.owner !== 1) continue;
          const src = snapshot.planets[f.sourceId];
          const dst = snapshot.planets[f.destinationId];
          if (!src || !dst) continue;
          const prog = 1 - f.turnsRemaining / Math.max(1, f.totalTurns);
          const fx = src.x + (dst.x - src.x) * prog;
          const fy = src.y + (dst.y - src.y) * prog;
          const px = worldToPxX(fx);
          const py = worldToPxY(fy);
          const grad = ctx.createRadialGradient(px, py, pr * 0.68, px, py, pr);
          grad.addColorStop(0, 'rgba(0,0,0,1)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(px, py, pr, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalCompositeOperation = 'source-over';
        for (const cloud of clouds) {
          if (cloud.points.length < 3) continue;
          ctx.fillStyle = 'rgba(28, 12, 56, 0.68)';
          ctx.beginPath();
          cloud.points.forEach((pt, idx) => {
            const px = worldToPxX(pt.x);
            const py = worldToPxY(pt.y);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
          ctx.fill();
        }
        this.fogTexture.needsUpdate = true;

        if (this.lastJammingRef !== clouds) {
          this.disposeJammingGroup();
          this.lastJammingRef = clouds;
          if (clouds.length > 0) {
            this.jammingGroup = new Group();
            for (const cloud of clouds) {
              if (cloud.points.length < 3) continue;
              const shape = new Shape();
              cloud.points.forEach((pt, idx) => {
                if (idx === 0) shape.moveTo(pt.x, -pt.y);
                else shape.lineTo(pt.x, -pt.y);
              });
              shape.closePath();
              const shapeGeo = new ShapeGeometry(shape);
              const shapeMat = new MeshBasicMaterial({
                color: 0xa855f7,
                transparent: true,
                opacity: 0.24,
                depthWrite: false,
                side: DoubleSide,
              });
              const mesh = new Mesh(shapeGeo, shapeMat);
              mesh.rotation.x = -Math.PI / 2;
              mesh.position.y = 0.12;
              this.jammingGroup.add(mesh);

              const borderPts = cloud.points.map((pt) => new Vector3(pt.x, 0.125, pt.y));
              borderPts.push(new Vector3(cloud.points[0].x, 0.125, cloud.points[0].y));
              const borderGeo = new BufferGeometry().setFromPoints(borderPts);
              const borderMat = new LineBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.72 });
              this.jammingGroup.add(new Line(borderGeo, borderMat));
            }
            this.group.add(this.jammingGroup);
          }
        }
        if (this.jammingGroup) this.jammingGroup.visible = true;
      }
    } else {
      if (this.fogMesh) this.fogMesh.visible = false;
      if (this.jammingGroup) this.jammingGroup.visible = false;
    }

    if (topology?.blackHole) {
      const { cx, cy, radius } = topology.blackHole;
      if (!this.blackHoleGroup) {
        this.blackHoleGroup = new Group();
        const core = new Mesh(
          GEO_SPHERE_LOW,
          new MeshBasicMaterial({ color: 0x05020a })
        );
        const disk = new Mesh(
          GEO_ACCRETION_DISC,
          new MeshBasicMaterial({ color: 0xa855f7, side: DoubleSide, transparent: true, opacity: 0.58 })
        );
        disk.rotation.set(Math.PI / 2 - 0.35, 0.2, 0);
        this.blackHoleGroup.add(core, disk);
        this.group.add(this.blackHoleGroup);
      }
      this.blackHoleGroup.position.set(cx, 0, cy);
      this.blackHoleGroup.scale.setScalar(Math.max(0.4, radius * 0.45));
      this.blackHoleGroup.visible = true;
    } else if (this.blackHoleGroup) {
      this.blackHoleGroup.visible = false;
    }

    for (const wonder of wonders) {
      const planet = snapshot.planets[wonder.planetId];
      if (!planet) continue;
      this.pushWonderRing(
        planet.x,
        altOf(planet),
        planet.y,
        planetRadius(planet) + 0.36,
        wonder.type === 'supernova' ? 0xf43f5e : 0xfacc15
      );
    }
    for (let i = this.activeWonders; i < this.wonderPool.length; i++) {
      this.wonderPool[i].visible = false;
    }
  }

  tickBelt(dtSec: number) {
    if (!this.beltGroup || !this.beltGroup.visible) return;
    for (const r of this.beltRocks) {
      r.angle += r.speed * dtSec;
      r.mesh.position.x = Math.cos(r.angle) * r.dist;
      r.mesh.position.z = Math.sin(r.angle) * r.dist;
      r.mesh.rotation.x += r.spinX * dtSec;
      r.mesh.rotation.y += r.spinY * dtSec;
    }
  }

  private disposeJammingGroup() {
    if (!this.jammingGroup) return;
    this.group.remove(this.jammingGroup);
    for (const child of this.jammingGroup.children) {
      if (child instanceof Mesh) {
        child.geometry.dispose();
        (child.material as MeshBasicMaterial).dispose();
      } else if (child instanceof Line) {
        child.geometry.dispose();
        (child.material as LineBasicMaterial).dispose();
      }
    }
    this.jammingGroup = null;
  }

  dispose() {
    for (const line of this.linePool) {
      this.group.remove(line);
      line.geometry.dispose();
      (line.material as LineBasicMaterial).dispose();
    }
    for (const ring of this.wonderPool) {
      this.group.remove(ring);
      (ring.material as MeshBasicMaterial).dispose();
    }
    if (this.beltGroup) {
      this.group.remove(this.beltGroup);
      for (let i = 0; i < 2 && i < this.beltGroup.children.length; i++) {
        ((this.beltGroup.children[i] as Mesh).material as MeshBasicMaterial).dispose();
      }
      for (const m of this.beltRockMats) m.dispose();
      this.beltRockMats = [];
      this.beltRocks = [];
      this.beltGroup = null;
    }
    if (this.fogMesh) {
      this.group.remove(this.fogMesh);
      this.fogMesh = null;
    }
    if (this.fogMat) {
      this.fogMat.dispose();
      this.fogMat = null;
    }
    if (this.fogTexture) {
      this.fogTexture.dispose();
      this.fogTexture = null;
    }
    this.fogCanvas = null;
    this.fogCtx = null;
    this.disposeJammingGroup();
    this.lastJammingRef = null;
    if (this.blackHoleGroup) {
      this.group.remove(this.blackHoleGroup);
      for (const child of this.blackHoleGroup.children) {
        ((child as Mesh).material as MeshBasicMaterial).dispose();
      }
    }
    this.group.remove(this.previewLine);
    this.previewGeo.dispose();
    this.previewMat.dispose();
    this.linePool = [];
    this.wonderPool = [];
  }
}

function createStarfield(seed: number): Points {
  const count = 900;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const s1 = Math.sin((i + 1) * 12.9898 + seed * 7.13) * 43758.5453;
    const s2 = Math.sin((i + 1) * 78.233 + seed * 19.31) * 28471.1923;
    const s3 = Math.sin((i + 1) * 37.719 + seed * 5.77) * 19384.8271;
    const rx = s1 - Math.floor(s1);
    const ry = s2 - Math.floor(s2);
    const rz = s3 - Math.floor(s3);
    positions[i * 3] = (rx - 0.5) * 150 + 15;
    positions[i * 3 + 1] = (ry - 0.5) * 70 - 4;
    positions[i * 3 + 2] = (rz - 0.5) * 150 + 15;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const mat = new PointsMaterial({ color: 0xcbd5e1, size: 0.24, transparent: true, opacity: 0.7 });
  return new Points(geo, mat);
}

function createTacticalGrid(): LineSegments {
  const size = 44;
  const step = 4;
  const half = size / 2;
  const pts: number[] = [];
  for (let v = -half; v <= half; v += step) {
    pts.push(-half, 0, v, half, 0, v);
    pts.push(v, 0, -half, v, 0, half);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(pts, 3));
  const mat = new LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.08 });
  return new LineSegments(geo, mat);
}

export default function SpaceCanvas3D(props: Props) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dirtyRef = useRef(true);

  useEffect(() => {
    dirtyRef.current = true;
  }, [
    props.snapshot,
    props.selected,
    props.orders,
    props.topology,
    props.wonders,
    props.guideArrow,
    props.planetHeatmap,
    props.themeId,
    props.planetSkinId,
    props.fleetSkinId,
    props.playerColor,
    props.backdropId,
    props.slotOwners,
    props.fleetSlots,
    props.seed,
  ]);

  const cameraState = useRef({
    zoom: 1,
    panX: 0,
    panY: 0,
    yaw: DEFAULT_YAW,
    pitch: DEFAULT_PITCH,
    targetZoom: 1,
    targetPanX: 0,
    targetPanY: 0,
    targetYaw: DEFAULT_YAW,
    targetPitch: DEFAULT_PITCH,
    panMode: false,
    orbitMode: false,
  });

  const [zoom, setZoom] = useState(1);
  const [isPanned, setIsPanned] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [orbitMode, setOrbitMode] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [boxRect, setBoxRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const syncCameraFlags = () => {
    const cam = cameraState.current;
    setZoom(cam.targetZoom);
    const orbited =
      Math.abs(cam.targetYaw - DEFAULT_YAW) > 0.5 ||
      Math.abs(cam.targetPitch - DEFAULT_PITCH) > 0.5;
    setIsPanned(Math.abs(cam.targetPanX) > 0.4 || Math.abs(cam.targetPanY) > 0.4 || orbited);
  };

  const zoomBy = (delta: number) => {
    const cam = cameraState.current;
    cam.targetZoom = Math.max(0.65, Math.min(2.5, Number((cam.targetZoom + delta).toFixed(2))));
    syncCameraFlags();
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      propsRef.current.onWebGLError?.();
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.setAttribute('aria-label', 'Galactic star map');
    host.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 1, 0.1, 240);
    scene.add(new AmbientLight(0xffffff, 0.62));
    const sun = new DirectionalLight(0xffffff, 1.25);
    sun.position.set(18, 28, 10);
    scene.add(sun);

    const starfield = createStarfield(propsRef.current.seed ?? 0);
    scene.add(starfield);
    const grid = createTacticalGrid();
    scene.add(grid);

    const overlay = new OverlayBag();
    scene.add(overlay.group);

    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
    const groundHit = new Vector3();

    const planetNodes = new Map<number, PlanetNode>();
    let planetMeshList: Mesh[] = [];
    const planetElevations = new Map<number, number>();
    const planetVisibility = new Map<number, boolean>();
    const labelEntries = new Map<number, LabelEntry>();

    // Fleet state & cached materials
    interface FleetNode {
      group: Group;
      skinId: FleetSkinId;
      tint: number;
      fleet: Fleet;
      arriving?: boolean;
    }
    const fleetNodes = new Map<number, FleetNode>();
    const prevFleets = new Map<number, Fleet>();
    const fleetBodyMats = new Map<number, MeshLambertMaterial>();
    const fleetAccentMats = new Map<number, MeshBasicMaterial>();
    const fleetThrusterMats = new Map<number, MeshBasicMaterial>();

    const getFleetMats = (tint: number) => {
      let body = fleetBodyMats.get(tint);
      if (!body) {
        body = new MeshLambertMaterial({ color: tint, emissive: tint, emissiveIntensity: 0.42 });
        fleetBodyMats.set(tint, body);
      }
      let accent = fleetAccentMats.get(tint);
      if (!accent) {
        const c = new Color(tint).lerp(new Color(0xffffff), 0.35);
        accent = new MeshBasicMaterial({ color: c });
        fleetAccentMats.set(tint, accent);
      }
      let thruster = fleetThrusterMats.get(tint);
      if (!thruster) {
        const tc = new Color(tint).lerp(new Color(0x7dd3fc), 0.45);
        thruster = new MeshBasicMaterial({
          color: tc,
          transparent: true,
          opacity: 0.78,
          blending: AdditiveBlending,
          depthWrite: false,
        });
        fleetThrusterMats.set(tint, thruster);
      }
      return { body, accent, thruster };
    };

    // Pooled shockwave rings for mid-air fleet interception VFX
    interface ShockwaveRing {
      mesh: Mesh;
      mat: MeshBasicMaterial;
      life: number;
      ttl: number;
      maxScale: number;
    }
    const shockwavePool: ShockwaveRing[] = [];
    for (let i = 0; i < 48; i++) {
      const mat = new MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.9,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new Mesh(GEO_WONDER_RING, mat);
      mesh.rotation.x = Math.PI / 2;
      mesh.visible = false;
      scene.add(mesh);
      shockwavePool.push({ mesh, mat, life: 0, ttl: 520, maxScale: 2 });
    }
    let shockwaveCursor = 0;
    const spawnShockwave = (
      x: number,
      y: number,
      z: number,
      color: number,
      destroyed: number,
      maxScaleOverride?: number,
      ttlOverride?: number
    ) => {
      const ring = shockwavePool[shockwaveCursor];
      shockwaveCursor = (shockwaveCursor + 1) % shockwavePool.length;
      const ttl = ttlOverride ?? 520;
      ring.life = ring.ttl = ttl;
      ring.maxScale = maxScaleOverride ?? (1.6 + Math.min(2.2, destroyed * 0.04));
      ring.mat.color.setHex(color);
      ring.mat.opacity = 0.9;
      ring.mesh.position.set(x, y, z);
      ring.mesh.scale.setScalar(0.25);
      ring.mesh.visible = true;
    };

    // Pooled 3D spark particles (zero per-frame allocations)
    interface SparkParticle {
      mesh: Mesh;
      mat: MeshBasicMaterial;
      vx: number;
      vy: number;
      vz: number;
      life: number;
      ttl: number;
      baseScale: number;
    }
    const sparkPool: SparkParticle[] = [];
    for (let i = 0; i < 96; i++) {
      const mat = new MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new Mesh(GEO_SPHERE_LOW, mat);
      mesh.visible = false;
      scene.add(mesh);
      sparkPool.push({ mesh, mat, vx: 0, vy: 0, vz: 0, life: 0, ttl: 420, baseScale: 0.08 });
    }
    let sparkCursor = 0;
    const spawnSparks = (
      x: number,
      y: number,
      z: number,
      color: number,
      count: number,
      speed = 0.008,
      ttl = 440,
      scale = 0.085
    ) => {
      for (let i = 0; i < count; i++) {
        const sp = sparkPool[sparkCursor];
        sparkCursor = (sparkCursor + 1) % sparkPool.length;
        const theta = Math.random() * Math.PI * 2;
        const phi = (Math.random() - 0.35) * Math.PI * 0.7;
        const spd = speed * (0.45 + Math.random() * 0.85);
        sp.vx = Math.cos(theta) * Math.cos(phi) * spd;
        sp.vy = Math.sin(phi) * spd;
        sp.vz = Math.sin(theta) * Math.cos(phi) * spd;
        sp.life = sp.ttl = ttl * (0.75 + Math.random() * 0.45);
        sp.baseScale = scale * (0.7 + Math.random() * 0.6);
        sp.mat.color.setHex(color);
        sp.mat.opacity = 0.95;
        sp.mesh.position.set(x, y, z);
        sp.mesh.scale.setScalar(sp.baseScale);
        sp.mesh.visible = true;
      }
    };

    let frame = 0;
    let elapsed = 0;
    let lastSkillEffectId = 0;
    let lastFrameTime = performance.now();
    let lastSnapshot: TurnSnapshot | null = null;
    let lastHoverTs = 0;
    let disposed = false;

    const onLost = (ev: Event) => {
      ev.preventDefault();
      propsRef.current.onWebGLError?.();
      setFailed(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);

    const colorOf = (owner: number, slot?: number) => {
      const current = propsRef.current;
      const theme = THEMES[current.themeId];
      const p1 = current.playerColor ?? theme.p1;
      if (slot === 1) return p1;
      if (slot === 2) return 0x22c55e;
      if (slot === 3) return theme.p2;
      if (slot === 4) return 0xf97316;
      if (slot === 0) return theme.neutral;
      if (owner === 1) return p1;
      if (owner === 2) return theme.p2;
      return theme.neutral;
    };

    const hitPlanet = (ev: PointerEvent): Planet | undefined => {
      if (planetMeshList.length === 0) return undefined;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(planetMeshList, false);
      const id = hits[0]?.object.userData.id;
      if (typeof id !== 'number') return undefined;
      return propsRef.current.snapshot.planets.find((planet) => planet.id === id);
    };

    const hitGround = (ev: PointerEvent): { x: number; z: number } | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      if (!raycaster.ray.intersectPlane(groundPlane, groundHit)) return null;
      return { x: groundHit.x, z: groundHit.z };
    };

    let drag: {
      id: number;
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
      button: number;
      source?: Planet;
      moved: boolean;
      mode: 'action' | 'pan' | 'orbit';
    } | null = null;

    const onDown = (ev: PointerEvent) => {
      if (drag || (ev.button !== 0 && ev.button !== 1 && ev.button !== 2)) return;
      const isExplicitOrbit = (ev.button === 0 && ev.altKey) || (ev.button === 2 && ev.shiftKey);
      const isPanGesture = ev.button === 1;
      const source = isExplicitOrbit || isPanGesture ? undefined : hitPlanet(ev);
      const isRightEmpty = ev.button === 2 && !source;
      const orbitOnEmpty = ev.button === 0 && cameraState.current.orbitMode && !source;
      const panOnEmpty = ev.button === 0 && cameraState.current.panMode && !source;
      const mode: 'action' | 'pan' | 'orbit' =
        isExplicitOrbit || isRightEmpty || orbitOnEmpty
          ? 'orbit'
          : isPanGesture || panOnEmpty
            ? 'pan'
            : 'action';
      const current = propsRef.current;
      if (mode === 'action' && ((!current.onSelect && !current.onSend) || current.snapshot.winner !== null)) return;
      ev.preventDefault();
      drag = {
        id: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        lastX: ev.clientX,
        lastY: ev.clientY,
        button: ev.button,
        source,
        moved: false,
        mode,
      };
      renderer.domElement.setPointerCapture(ev.pointerId);
    };

    const onMove = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (!drag || drag.id !== ev.pointerId) {
        const now = performance.now();
        if (now - lastHoverTs < 32) return;
        lastHoverTs = now;
        const planet = hitPlanet(ev);
        if (!planet) {
          setTooltip(null);
          return;
        }
        const visible = planetVisibility.get(planet.id) ?? true;
        const text = visible
          ? `#${planet.id} · ${planet.ships} · +${planet.growthRate}`
          : `#${planet.id} · ?`;
        setTooltip({
          x: Math.min(ev.clientX - rect.left + 12, Math.max(0, rect.width - 150)),
          y: Math.max(4, ev.clientY - rect.top - 36),
          text,
        });
        return;
      }

      if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) > 5) drag.moved = true;

      if (drag.mode === 'orbit') {
        if (drag.moved) {
          const cam = cameraState.current;
          const dx = ev.clientX - drag.lastX;
          const dy = ev.clientY - drag.lastY;
          cam.targetYaw -= dx * 0.35;
          cam.targetPitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, cam.targetPitch + dy * 0.3));
          syncCameraFlags();
        }
        drag.lastX = ev.clientX;
        drag.lastY = ev.clientY;
        return;
      }

      if (drag.mode === 'pan') {
        if (drag.moved) {
          const cam = cameraState.current;
          const dx = ev.clientX - drag.lastX;
          const dy = ev.clientY - drag.lastY;
          const stepScale = 0.045 / Math.max(0.4, cam.zoom);
          const yawRad = (cam.yaw * Math.PI) / 180;
          const cosY = Math.cos(yawRad);
          const sinY = Math.sin(yawRad);
          const worldDx = (-dx * cosY - dy * sinY) * stepScale;
          const worldDz = (dx * sinY - dy * cosY) * stepScale;
          cam.targetPanX = Math.max(-32, Math.min(32, cam.targetPanX + worldDx));
          cam.targetPanY = Math.max(-32, Math.min(32, cam.targetPanY + worldDz));
          syncCameraFlags();
        }
        drag.lastX = ev.clientX;
        drag.lastY = ev.clientY;
        return;
      }

      if (drag.moved && drag.button === 0) {
        if (drag.source?.owner === 1) {
          const target = hitPlanet(ev);
          const srcAlt = planetElevations.get(drag.source.id) ?? 0;
          const endPt = target
            ? { x: target.x, y: planetElevations.get(target.id) ?? 0, z: target.y }
            : (() => {
                const g = hitGround(ev);
                return g ? { x: g.x, y: 0, z: g.z } : null;
              })();
          if (endPt) {
            const p1Color = propsRef.current.playerColor ?? THEMES[propsRef.current.themeId].p1;
            overlay.setPreviewLine(drag.source.x, srcAlt, drag.source.y, endPt.x, endPt.y, endPt.z, p1Color);
          }
        } else if (!drag.source) {
          const x1 = drag.startX - rect.left;
          const y1 = drag.startY - rect.top;
          const x2 = ev.clientX - rect.left;
          const y2 = ev.clientY - rect.top;
          setBoxRect({
            left: Math.min(x1, x2),
            top: Math.min(y1, y2),
            width: Math.abs(x2 - x1),
            height: Math.abs(y2 - y1),
          });
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (!drag || drag.id !== ev.pointerId) return;
      const start = drag;
      drag = null;
      overlay.hidePreviewLine();
      setBoxRect(null);
      if (ev.type !== 'pointerup') return;
      const current = propsRef.current;
      if (start.mode === 'orbit') {
        if (!start.moved && start.button === 0 && !ev.altKey && !ev.shiftKey && current.snapshot.winner === null) {
          current.onSelect?.([], false);
        }
        return;
      }
      if (start.mode === 'pan') {
        if (!start.moved && start.button === 0 && !ev.altKey && !ev.shiftKey && current.snapshot.winner === null) {
          current.onSelect?.([], false);
        }
        return;
      }
      if (current.snapshot.winner !== null) return;
      const target = hitPlanet(ev);
      const selected = current.selected ?? new Set<number>();
      const ratio = current.sendRatio ?? 0.5;
      if (start.button === 2) {
        if (target) current.onSend?.([...selected], target.id, ratio);
        return;
      }
      if (start.moved && start.source && target && start.source.id !== target.id && start.source.owner === 1) {
        const sources = selected.has(start.source.id) ? [...selected] : [start.source.id];
        current.onSend?.(sources, target.id, ratio);
        return;
      }
      if (start.moved && !start.source && start.button === 0) {
        const rect = renderer.domElement.getBoundingClientRect();
        const left = Math.min(start.startX, ev.clientX) - rect.left;
        const right = Math.max(start.startX, ev.clientX) - rect.left;
        const top = Math.min(start.startY, ev.clientY) - rect.top;
        const bottom = Math.max(start.startY, ev.clientY) - rect.top;
        const proj = new Vector3();
        const ids: number[] = [];
        for (const p of current.snapshot.planets) {
          if (p.owner !== 1) continue;
          const alt = planetElevations.get(p.id) ?? 0;
          proj.set(p.x, alt, p.y).project(camera);
          const sx = (proj.x * 0.5 + 0.5) * rect.width;
          const sy = (-proj.y * 0.5 + 0.5) * rect.height;
          if (sx >= left && sx <= right && sy >= top && sy <= bottom) ids.push(p.id);
        }
        current.onSelect?.(ids, ev.shiftKey);
        return;
      }
      if (!start.moved && target?.owner === 1) current.onSelect?.([target.id], ev.shiftKey);
      else if (!start.moved && target) current.onSend?.([...selected], target.id, ratio);
      else if (!start.moved && !ev.shiftKey) current.onSelect?.([], false);
    };

    const onLeave = () => setTooltip(null);
    const onContext = (ev: Event) => ev.preventDefault();
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const cam = cameraState.current;
      cam.targetZoom = Math.max(0.65, Math.min(2.5, Number((cam.targetZoom + (ev.deltaY < 0 ? 0.12 : -0.12)).toFixed(2))));
      syncCameraFlags();
    };

    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointercancel', onUp);
    renderer.domElement.addEventListener('lostpointercapture', onUp);
    renderer.domElement.addEventListener('pointerleave', onLeave);
    renderer.domElement.addEventListener('contextmenu', onContext);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const resize = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const syncScene = (snapshot: TurnSnapshot, forward = false) => {
      const current = propsRef.current;
      const theme = THEMES[current.themeId];
      const bg = new Color(theme.bg);
      if (current.backdropId === 'event-horizon') bg.offsetHSL(0, 0, -0.03);
      else if (current.backdropId === 'carina-nebula') bg.offsetHSL(0.02, 0.04, 0.01);
      else if (current.preset === 'singularity-void') bg.offsetHSL(0.08, 0.02, -0.02);
      scene.background = bg;

      const selected = current.selected ?? new Set<number>();
      const skinId: PlanetSkinId = current.planetSkinId ?? 'terrestrial';
      const fleetSkin: FleetSkinId = current.fleetSkinId ?? 'chevron';
      const seed = current.seed ?? 0;

      // Precompute friendly emitters ONCE per syncScene (eliminates O(N^2))
      const emitters = computeFriendlyEmitters(snapshot);
      const seen = new Set<number>();
      let meshListDirty = false;

      // Center tactical grid on map centroid
      if (snapshot.planets.length) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const p of snapshot.planets) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        grid.position.set((minX + maxX) / 2, 0, (minY + maxY) / 2);
      }

      for (const planet of snapshot.planets) {
        seen.add(planet.id);
        const slot = current.slotOwners?.[planet.id];
        const visible = detailsVisibleWithEmitters(planet, emitters, current.topology);
        planetVisibility.set(planet.id, visible);
        const color = colorOf(planet.owner, slot);
        const alt = planetElevation(planet, seed);
        planetElevations.set(planet.id, alt);

        let node = planetNodes.get(planet.id);
        if (node && node.skinId !== skinId) {
          disposePlanetNode(node, scene);
          planetNodes.delete(planet.id);
          node = undefined;
          meshListDirty = true;
        }
        if (!node) {
          node = createPlanetNode(planet.id, skinId, visible ? color : 0x1e293b);
          planetNodes.set(planet.id, node);
          scene.add(node.group);
          scene.add(node.tether);
          scene.add(node.baseRing);
          meshListDirty = true;
        }

        const displayColor = visible ? color : 0x1e293b;
        if (skinId === 'volcanic-forge') {
          node.coreMat.color.setHex(visible ? 0xffffff : 0x1e293b);
          node.coreMat.emissive.setHex(selected.has(planet.id) ? 0xfb923c : 0xf97316);
          node.coreMat.emissiveIntensity = visible ? (selected.has(planet.id) ? 1.85 : 1.45) : 0.25;
        } else if (skinId === 'cyber-grid') {
          node.coreMat.color.setHex(visible ? displayColor : 0x1e293b);
          node.coreMat.emissive.setHex(selected.has(planet.id) ? color : 0x061529);
          node.coreMat.emissiveIntensity = selected.has(planet.id) ? 0.55 : 0.35;
          if (node.wireMat) {
            node.wireMat.color.setHex(!visible ? 0x1e293b : planet.owner === 0 ? 0x38bdf8 : displayColor);
          }
        } else if (skinId === 'crystal-core') {
          node.coreMat.color.setHex(displayColor);
          node.coreMat.emissive.setHex(selected.has(planet.id) ? color : 0x000000);
          node.coreMat.emissiveIntensity = selected.has(planet.id)
            ? 0.55
            : (current.planetHeatmap?.[planet.id] ?? 0) * 0.4;
          if (node.innerCoreMat) {
            node.innerCoreMat.emissive.setHex(visible ? displayColor : 0x1e293b);
            node.innerCoreMat.emissiveIntensity = visible ? (selected.has(planet.id) ? 1.25 : 0.9) : 0.2;
          }
        } else {
          node.coreMat.color.setHex(displayColor);
          node.coreMat.emissive.setHex(selected.has(planet.id) ? color : 0x000000);
          node.coreMat.emissiveIntensity = selected.has(planet.id)
            ? 0.55
            : (current.planetHeatmap?.[planet.id] ?? 0) * 0.4;
        }

        // Update Fresnel atmosphere rim shader
        const atmoHex =
          !visible
            ? 0x1e293b
            : skinId === 'volcanic-forge'
              ? (planet.owner === 0 ? 0xf97316 : displayColor)
              : skinId === 'cyber-grid' || skinId === 'quantum-orb'
                ? (planet.owner === 0 ? 0x38bdf8 : displayColor)
                : displayColor;
        (node.atmoMat.uniforms.uColor.value as Color).setHex(atmoHex);
        node.atmoMat.uniforms.uIntensity.value = visible ? (selected.has(planet.id) ? 1.05 : 0.72) : 0.22;

        const radius = planetRadius(planet);
        node.baseRadius = radius;
        node.group.scale.setScalar(radius);
        node.group.position.set(planet.x, alt, planet.y);

        // Update holo-tether stem from (x, alt, y) down to (x, 0, y)
        const stemLen = Math.max(0.05, Math.abs(alt));
        node.tether.scale.set(1, stemLen, 1);
        node.tether.position.set(planet.x, alt / 2, planet.y);
        (node.tether.material as MeshBasicMaterial).color.setHex(displayColor);
        node.baseRing.position.set(planet.x, 0.01, planet.y);
        node.baseRing.scale.setScalar(Math.max(0.8, radius * 1.1));
        (node.baseRing.material as MeshBasicMaterial).color.setHex(displayColor);

        let entry = labelEntries.get(planet.id);
        if (!entry) {
          entry = createLabelEntry();
          labelEntries.set(planet.id, entry);
          scene.add(entry.sprite);
        }
        const text = visible ? String(planet.ships) : '?';
        updateLabelEntry(entry, text, visible ? '#e2e8f0' : '#64748b');
        entry.sprite.visible = visible || planet.owner === 1;
        entry.sprite.position.set(planet.x, alt + radius + 0.55, planet.y);
      }

      for (const [id, node] of planetNodes) {
        if (seen.has(id)) continue;
        disposePlanetNode(node, scene);
        planetNodes.delete(id);
        planetElevations.delete(id);
        planetVisibility.delete(id);
        meshListDirty = true;
        const entry = labelEntries.get(id);
        if (entry) {
          scene.remove(entry.sprite);
          entry.texture.dispose();
          (entry.sprite.material as SpriteMaterial).dispose();
          labelEntries.delete(id);
        }
      }

      if (meshListDirty || planetMeshList.length !== planetNodes.size) {
        planetMeshList = [];
        for (const node of planetNodes.values()) planetMeshList.push(node.core);
      }

      let hasLaunch = false;
      let hasImpact = false;
      let hasCapture = false;

      const fleetSeen = new Set<number>();
      for (const fleet of snapshot.fleets) {
        const hidden = Boolean(
          current.topology?.fogOfWar &&
          fleet.owner !== 1 &&
          !isFleetVisibleToPlayer(
            fleet,
            snapshot.planets,
            snapshot.fleets,
            1,
            current.topology.fogOfWar.sensorRadius,
            current.topology.fogOfWar.jammingClouds
          )
        );
        if (hidden) continue;
        fleetSeen.add(fleet.id);
        const tint = colorOf(fleet.owner, current.fleetSlots?.[fleet.id]);
        if (forward && !prevFleets.has(fleet.id)) {
          hasLaunch = true;
          const src = snapshot.planets[fleet.sourceId];
          if (src) {
            const srcAlt = planetElevations.get(src.id) ?? 0;
            spawnShockwave(src.x, srcAlt, src.y, tint, 0, 1.1, 360);
          }
        }
        let fnode = fleetNodes.get(fleet.id);
        if (fnode && (fnode.skinId !== fleetSkin || fnode.tint !== tint)) {
          scene.remove(fnode.group);
          fleetNodes.delete(fleet.id);
          fnode = undefined;
        }
        if (!fnode) {
          const { body, accent, thruster } = getFleetMats(tint);
          const group = buildFleetMesh(fleetSkin, body, accent, thruster);
          fnode = { group, skinId: fleetSkin, tint, fleet, arriving: false };
          fleetNodes.set(fleet.id, fnode);
          scene.add(group);
        }
        fnode.fleet = fleet;
        fnode.arriving = false;
        fnode.group.scale.setScalar(fleetScale(fleetSkin, fleet.ships));
      }

      // Smooth final-hop landing interpolation: keep arriving fleets from previous turn until progress === 1
      if (forward) {
        for (const [id, pf] of prevFleets) {
          if (fleetSeen.has(id) || pf.turnsRemaining > 1) continue;
          const hidden = Boolean(
            current.topology?.fogOfWar &&
            pf.owner !== 1 &&
            lastSnapshot &&
            !isFleetVisibleToPlayer(
              pf,
              lastSnapshot.planets,
              lastSnapshot.fleets,
              1,
              current.topology.fogOfWar.sensorRadius,
              current.topology.fogOfWar.jammingClouds
            )
          );
          if (hidden) continue;
          fleetSeen.add(id);
          const tint = colorOf(pf.owner, current.fleetSlots?.[pf.id]);
          const dst = snapshot.planets[pf.destinationId];
          if (dst) {
            const dstAlt = planetElevations.get(dst.id) ?? 0;
            hasImpact = true;
            spawnShockwave(dst.x, dstAlt, dst.y, tint, pf.ships, 1.65, 440);
            spawnSparks(dst.x, dstAlt, dst.y, tint, 10, 0.0085, 420, 0.085);
            const dstNode = planetNodes.get(dst.id);
            if (dstNode) dstNode.hitPulse = Math.max(dstNode.hitPulse, 0.75);
          }
          let fnode = fleetNodes.get(id);
          if (fnode && (fnode.skinId !== fleetSkin || fnode.tint !== tint)) {
            scene.remove(fnode.group);
            fleetNodes.delete(id);
            fnode = undefined;
          }
          if (!fnode) {
            const { body, accent, thruster } = getFleetMats(tint);
            const group = buildFleetMesh(fleetSkin, body, accent, thruster);
            fnode = { group, skinId: fleetSkin, tint, fleet: pf, arriving: true };
            fleetNodes.set(id, fnode);
            scene.add(group);
          } else {
            fnode.fleet = pf;
            fnode.arriving = true;
          }
          fnode.group.scale.setScalar(fleetScale(fleetSkin, pf.ships));
        }
      }

      for (const [id, fnode] of fleetNodes) {
        if (fleetSeen.has(id)) continue;
        scene.remove(fnode.group);
        fleetNodes.delete(id);
      }

      prevFleets.clear();
      for (const f of snapshot.fleets) prevFleets.set(f.id, f);

      if (forward && lastSnapshot) {
        for (const planet of snapshot.planets) {
          const prevPlanet = lastSnapshot.planets[planet.id];
          if (prevPlanet && prevPlanet.owner !== planet.owner) {
            hasCapture = true;
            const alt = planetElevations.get(planet.id) ?? 0;
            const capColor = colorOf(planet.owner, current.slotOwners?.[planet.id]);
            spawnShockwave(planet.x, alt, planet.y, capColor, 60, 2.9, 640);
            spawnSparks(planet.x, alt, planet.y, capColor, 18, 0.011, 560, 0.1);
            const capNode = planetNodes.get(planet.id);
            if (capNode) capNode.hitPulse = 1.0;
          }
        }
      }

      if (forward && snapshot.interceptEvents?.length) {
        hasImpact = true;
        for (const ev of snapshot.interceptEvents) {
          const evColor =
            ev.survivorOwner === 1
              ? colorOf(1)
              : ev.survivorOwner === 2
                ? colorOf(2)
                : 0xfbbf24;
          spawnShockwave(ev.x, ev.z ?? 0, ev.y, evColor, ev.destroyed);
          spawnSparks(ev.x, ev.z ?? 0, ev.y, evColor, 12, 0.009, 420, 0.085);
        }
      }

      if (hasLaunch) soundEngine.playLaunch();
      if (hasImpact) soundEngine.playImpact();
      if (hasCapture) soundEngine.playCapture();

      overlay.sync(
        snapshot,
        planetElevations,
        current.orders ?? [],
        current.topology,
        current.guideArrow ?? null,
        current.wonders ?? []
      );
    };

    const tick = () => {
      if (disposed) return;
      frame = requestAnimationFrame(tick);
      const current = propsRef.current;
      const cam = cameraState.current;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.18;
      cam.panX += (cam.targetPanX - cam.panX) * 0.18;
      cam.panY += (cam.targetPanY - cam.panY) * 0.18;
      cam.yaw += (cam.targetYaw - cam.yaw) * 0.18;
      cam.pitch += (cam.targetPitch - cam.pitch) * 0.18;

      const planets = current.snapshot.planets;
      const seedShift = ((current.seed ?? 0) % 7) * 0.01;
      let cx = 15 + seedShift;
      let cz = 15;
      let spanX = 28;
      let spanZ = 28;
      if (planets.length) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const planet of planets) {
          if (planet.x < minX) minX = planet.x;
          if (planet.x > maxX) maxX = planet.x;
          if (planet.y < minY) minY = planet.y;
          if (planet.y > maxY) maxY = planet.y;
        }
        cx = (minX + maxX) / 2;
        cz = (minY + maxY) / 2;
        spanX = Math.max(24, maxX - minX + 6);
        spanZ = Math.max(24, maxY - minY + 6);
      }

      const now = performance.now();
      const dt = Math.min(50, Math.max(0, now - lastFrameTime));
      lastFrameTime = now;
      const dtScale = dt / 16.6667;

      if (current.snapshot !== lastSnapshot) {
        const forward = current.animate !== false && lastSnapshot !== null && current.snapshot.turn === lastSnapshot.turn + 1;
        if (!forward) {
          for (const node of planetNodes.values()) node.hitPulse = 0;
          for (const sp of sparkPool) {
            sp.life = 0;
            sp.mesh.visible = false;
          }
          for (const ring of shockwavePool) {
            ring.life = 0;
            ring.mesh.visible = false;
          }
        }
        elapsed = 0;
        dirtyRef.current = false;
        syncScene(current.snapshot, forward);
        lastSnapshot = current.snapshot;
      } else {
        if (dirtyRef.current) {
          dirtyRef.current = false;
          syncScene(current.snapshot, false);
        }
        elapsed += dt;
      }

      if (current.skillEffect && current.skillEffect.id !== lastSkillEffectId) {
        lastSkillEffectId = current.skillEffect.id;
        const skColor =
          current.skillEffect.type === 'warp-surge'
            ? 0x38bdf8
            : current.skillEffect.type === 'emp-freeze'
              ? 0xa855f7
              : 0x22c55e;
        for (const target of current.skillEffect.targets) {
          let ty = target.z;
          if (ty === undefined) {
            let bestDist2 = 1.0;
            let bestAlt = 0.4;
            for (const p of current.snapshot.planets) {
              const dx = p.x - target.x;
              const dy = p.y - target.y;
              const d2 = dx * dx + dy * dy;
              if (d2 < bestDist2) {
                bestDist2 = d2;
                bestAlt = planetElevations.get(p.id) ?? 0;
              }
            }
            ty = bestAlt;
          }
          spawnShockwave(target.x, ty, target.y, skColor, 40, 2.5, 620);
          spawnSparks(target.x, ty, target.y, skColor, 14, 0.0095, 500, 0.09);
        }
      }

      const baseDist = Math.max(24, spanZ * 0.88, (spanX / Math.max(0.6, camera.aspect)) * 0.85);
      const dist = baseDist / Math.max(0.4, cam.zoom);
      const pitchRad = (cam.pitch * Math.PI) / 180;
      const yawRad = (cam.yaw * Math.PI) / 180;
      const targetX = cx + cam.panX;
      const targetZ = cz + cam.panY;
      const horiz = dist * Math.cos(pitchRad);
      camera.position.set(
        targetX + horiz * Math.sin(yawRad),
        dist * Math.sin(pitchRad),
        targetZ + horiz * Math.cos(yawRad)
      );
      camera.lookAt(targetX, 0, targetZ);

      // Gently rotate planets, terrestrial cloud layers, Dyson nodes, and quantum electron rings
      for (const node of planetNodes.values()) {
        node.group.rotation.y += 0.004 * dtScale;
        if (node.hitPulse > 0) {
          node.hitPulse = Math.max(0, node.hitPulse - dt / 260);
          const punch = Math.sin(node.hitPulse * Math.PI);
          node.group.scale.setScalar(node.baseRadius * (1 + 0.14 * punch));
          node.atmoMat.uniforms.uIntensity.value = Math.max(
            node.atmoMat.uniforms.uIntensity.value as number,
            0.65 + 0.9 * punch
          );
          if (node.hitPulse === 0) {
            node.group.scale.setScalar(node.baseRadius);
          }
        }
        if (node.cloudMesh) {
          node.cloudMesh.rotation.y += 0.0022 * dtScale;
        }
        if (node.dysonRings) {
          node.dysonRings[0].rotation.z += 0.008 * dtScale;
          node.dysonRings[1].rotation.z -= 0.0065 * dtScale;
        }
        if (node.quantumRings) {
          node.quantumRings[0].rotation.z += 0.022 * dtScale;
          node.quantumRings[1].rotation.z -= 0.018 * dtScale;
          node.quantumRings[2].rotation.z += 0.015 * dtScale;
        }
      }

      // Update pooled interception shockwave rings
      for (const ring of shockwavePool) {
        if (ring.life <= 0) continue;
        ring.life -= dt;
        if (ring.life <= 0) {
          ring.mesh.visible = false;
          continue;
        }
        const progress = 1 - ring.life / ring.ttl;
        ring.mesh.scale.setScalar(0.25 + progress * ring.maxScale);
        ring.mat.opacity = (1 - progress) * 0.9;
      }

      // Update pooled 3D spark particles
      for (const sp of sparkPool) {
        if (sp.life <= 0) continue;
        sp.life -= dt;
        if (sp.life <= 0) {
          sp.mesh.visible = false;
          continue;
        }
        const ratio = sp.life / sp.ttl;
        sp.mesh.position.x += sp.vx * dt;
        sp.mesh.position.y += sp.vy * dt;
        sp.mesh.position.z += sp.vz * dt;
        sp.mesh.scale.setScalar(sp.baseScale * (0.35 + 0.65 * ratio));
        sp.mat.opacity = ratio * 0.95;
      }

      // Update fleet positions along smooth 3D parabolic arcs & orient along 3D tangent
      const turnMs = Math.max(16, current.turnMs ?? 340);
      const anim = current.animate === false ? 1 : Math.min(1, elapsed / turnMs);
      for (const [id, fnode] of fleetNodes) {
        if (fnode.arriving && (anim >= 1 || current.animate === false)) {
          scene.remove(fnode.group);
          fleetNodes.delete(id);
          continue;
        }
        const fleet = fnode.fleet;
        const src = current.snapshot.planets[fleet.sourceId];
        const dst = current.snapshot.planets[fleet.destinationId];
        if (!src || !dst) continue;

        const srcAlt = planetElevations.get(src.id) ?? 0;
        const dstAlt = planetElevations.get(dst.id) ?? 0;
        const end = fnode.arriving ? 1 : 1 - fleet.turnsRemaining / Math.max(1, fleet.totalTurns);
        const start = current.animate === false ? end : Math.max(0, end - 1 / Math.max(1, fleet.totalTurns));
        const tVal = start + (end - start) * anim;

        const dx = dst.x - src.x;
        const dy = dstAlt - srcAlt;
        const dz = dst.y - src.y;
        const dist2D = Math.hypot(dx, dz);
        const arcH = Math.min(2.6, 0.45 + dist2D * 0.08);

        const px = src.x + dx * tVal;
        const py = srcAlt + dy * tVal + arcH * 4 * tVal * (1 - tVal);
        const pz = src.y + dz * tVal;

        const tx = dx;
        const ty = dy + arcH * 4 * (1 - 2 * tVal);
        const tz = dz;

        fnode.group.position.set(px, py, pz);
        if (tx * tx + ty * ty + tz * tz > 1e-6) {
          fnode.group.lookAt(px + tx, py + ty, pz + tz);
        }
      }

      overlay.tickBelt(dt * 0.001);
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointercancel', onUp);
      renderer.domElement.removeEventListener('lostpointercapture', onUp);
      renderer.domElement.removeEventListener('pointerleave', onLeave);
      renderer.domElement.removeEventListener('contextmenu', onContext);
      renderer.domElement.removeEventListener('wheel', onWheel);

      for (const node of planetNodes.values()) disposePlanetNode(node, scene);
      planetNodes.clear();
      planetMeshList = [];

      for (const entry of labelEntries.values()) {
        scene.remove(entry.sprite);
        entry.texture.dispose();
        (entry.sprite.material as SpriteMaterial).dispose();
      }
      labelEntries.clear();

      for (const fnode of fleetNodes.values()) scene.remove(fnode.group);
      fleetNodes.clear();

      for (const mat of fleetBodyMats.values()) mat.dispose();
      for (const mat of fleetAccentMats.values()) mat.dispose();
      for (const mat of fleetThrusterMats.values()) mat.dispose();
      fleetBodyMats.clear();
      fleetAccentMats.clear();
      fleetThrusterMats.clear();

      for (const ring of shockwavePool) {
        scene.remove(ring.mesh);
        ring.mat.dispose();
      }
      shockwavePool.length = 0;

      for (const sp of sparkPool) {
        scene.remove(sp.mesh);
        sp.mat.dispose();
      }
      sparkPool.length = 0;

      scene.remove(starfield);
      starfield.geometry.dispose();
      (starfield.material as PointsMaterial).dispose();

      scene.remove(grid);
      grid.geometry.dispose();
      (grid.material as LineBasicMaterial).dispose();

      overlay.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div className="space-canvas" ref={hostRef}>
      {failed && (
        <p className="canvas-error" role="alert">
          {t('三维星图初始化失败，已回退平面星图。', '3D star map failed. Falling back to the flat map.')}
        </p>
      )}
      <div className="canvas-tag"><span className="status-dot" /> {t('三维银河星图', 'Galactic Star Map')}</div>
      {props.callout && (
        <div key={props.callout.id} className={`canvas-callout tone-${props.callout.tone ?? 'blue'}`} role="status">
          {props.callout.text}
        </div>
      )}
      <MapToolbar
        zoom={zoom}
        isPanned={isPanned}
        panMode={panMode}
        orbitMode={orbitMode}
        renderMode={props.renderMode ?? '3d'}
        onZoomIn={() => zoomBy(0.25)}
        onZoomOut={() => zoomBy(-0.25)}
        onReset={() => {
          const cam = cameraState.current;
          cam.targetZoom = 1;
          cam.targetPanX = 0;
          cam.targetPanY = 0;
          cam.targetYaw = DEFAULT_YAW;
          cam.targetPitch = DEFAULT_PITCH;
          syncCameraFlags();
        }}
        onTogglePan={() => {
          setPanMode((prev) => {
            const next = !prev;
            cameraState.current.panMode = next;
            if (next) {
              cameraState.current.orbitMode = false;
              setOrbitMode(false);
            }
            return next;
          });
        }}
        onToggleOrbit={() => {
          setOrbitMode((prev) => {
            const next = !prev;
            cameraState.current.orbitMode = next;
            if (next) {
              cameraState.current.panMode = false;
              setPanMode(false);
            }
            return next;
          });
        }}
        onToggleRenderMode={props.onToggleRenderMode}
      />
      {tooltip && (
        <div className="planet-tooltip" style={{ left: tooltip.x, top: tooltip.y }}>{tooltip.text}</div>
      )}
      {boxRect && (
        <div
          style={{
            position: 'absolute',
            left: boxRect.left,
            top: boxRect.top,
            width: boxRect.width,
            height: boxRect.height,
            border: '1px solid rgba(56, 189, 248, 0.85)',
            background: 'rgba(56, 189, 248, 0.14)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
}
