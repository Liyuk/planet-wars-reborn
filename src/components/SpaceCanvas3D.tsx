import { useEffect, useRef, useState } from 'react';
import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  DoubleSide,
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
  Points,
  PointsMaterial,
  Raycaster,
  RingGeometry,
  Scene,
  ShaderMaterial,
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
const GEO_SATURN_DISC = new RingGeometry(1.32, 2.05, 36);
const GEO_ACCRETION_DISC = new RingGeometry(1.25, 2.6, 40);
const GEO_BASE_RING = new RingGeometry(0.18, 0.28, 20);
const GEO_TETHER_STEM = new CylinderGeometry(0.018, 0.018, 1, 6);
const GEO_WONDER_RING = new TorusGeometry(1, 0.045, 6, 28);
const GEO_BELT_RING = new TorusGeometry(1, 0.035, 8, 48);

// Shared fleet primitive geometries (oriented with nose toward +Z)
const GEO_CONE_FUSELAGE = new ConeGeometry(0.14, 0.54, 6);
GEO_CONE_FUSELAGE.rotateX(Math.PI / 2);
const GEO_CONE_LANCE = new ConeGeometry(0.1, 0.78, 6);
GEO_CONE_LANCE.rotateX(Math.PI / 2);
const GEO_WING_SWEPT = new BoxGeometry(0.46, 0.035, 0.22);
const GEO_WING_NARROW = new BoxGeometry(0.56, 0.03, 0.14);
const GEO_FIN_VERT = new BoxGeometry(0.03, 0.18, 0.22);
const GEO_POD = new CylinderGeometry(0.045, 0.055, 0.34, 6);
GEO_POD.rotateX(Math.PI / 2);
const GEO_CRESCENT_ARC = new TorusGeometry(0.24, 0.045, 6, 16, Math.PI * 1.25);
GEO_CRESCENT_ARC.rotateX(Math.PI / 2);
GEO_CRESCENT_ARC.rotateY(-Math.PI * 0.625);
const GEO_THRUSTER_PLUME = new ConeGeometry(0.085, 0.44, 6);
GEO_THRUSTER_PLUME.rotateX(-Math.PI / 2);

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
  if (skin === 'crystal-core' || skin === 'quantum-orb' || skin === 'citadel-hex') return null;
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

  const cCtx = colorCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && bCtx) {
    const cImg = cCtx.createImageData(W, H);
    const bImg = bCtx.createImageData(W, H);
    const cd = cImg.data;
    const bd = bImg.data;

    for (let y = 0; y < H; y++) {
      const v = y / H;
      const polar = Math.abs(v - 0.5) * 2;
      for (let x = 0; x < W; x++) {
        const u = x / W;
        const idx = (y * W + x) * 4;
        let r = 200;
        let g = 200;
        let b = 200;
        let height = 128;

        if (skin === 'terrestrial') {
          const cont = fbmPeriodic(u, v, 6, 3, 4, 11.3);
          const detail = fbmPeriodic(u, v, 18, 9, 3, 47.1);
          const elev = cont * 0.78 + detail * 0.22;
          if (polar > 0.84 - detail * 0.08) {
            // Polar ice caps
            r = 232;
            g = 242;
            b = 252;
            height = 175 + Math.round(detail * 40);
          } else if (elev > 0.52) {
            // Continents & highlands
            const hNorm = (elev - 0.52) / 0.48;
            r = Math.round(115 + hNorm * 85);
            g = Math.round(176 + (1 - hNorm * 0.45) * 42);
            b = Math.round(126 + hNorm * 40);
            height = 148 + Math.round(hNorm * 105);
          } else {
            // Oceans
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
            r = Math.min(255, Math.round(210 + lava * 45));
            g = Math.round(72 + lava * 130);
            b = Math.round(18 + lava * 32);
            height = Math.round(50 + (1 - lava) * 60);
          } else {
            const rock = 36 + Math.round(crust * 44);
            r = rock + 12;
            g = rock;
            b = rock + 4;
            height = Math.round(130 + crust * 120);
          }
        } else if (skin === 'cyber-grid') {
          const gx = Math.abs(((u * 16) % 1) - 0.5);
          const gy = Math.abs(((v * 8) % 1) - 0.5);
          const line = gx < 0.055 || gy < 0.055;
          const node = gx < 0.12 && gy < 0.12;
          const texN = fbmPeriodic(u, v, 12, 6, 2, 7.7);
          if (line) {
            r = 228;
            g = 244;
            b = 255;
            height = 225;
          } else if (node) {
            r = 190;
            g = 225;
            b = 250;
            height = 195;
          } else {
            const base = 115 + Math.round(texN * 35);
            r = base;
            g = base + 14;
            b = base + 30;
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
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
  }

  const map = new CanvasTexture(colorCanvas);
  map.needsUpdate = true;
  const bumpMap = new CanvasTexture(bumpCanvas);
  bumpMap.needsUpdate = true;
  const pair = { map, bumpMap };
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
  if (skin === 'chevron') {
    const nose = new Mesh(GEO_CONE_FUSELAGE, mat);
    g.add(nose);
    const wing = new Mesh(GEO_WING_SWEPT, mat);
    wing.position.set(0, 0, -0.08);
    g.add(wing);
    const fin = new Mesh(GEO_FIN_VERT, accentMat);
    fin.position.set(0, 0.08, -0.14);
    g.add(fin);
  } else if (skin === 'lance') {
    const body = new Mesh(GEO_CONE_LANCE, mat);
    g.add(body);
    const stab = new Mesh(GEO_WING_NARROW, accentMat);
    stab.scale.set(0.75, 1, 0.8);
    stab.position.set(0, 0, -0.22);
    g.add(stab);
  } else if (skin === 'starwing') {
    const body = new Mesh(GEO_CONE_FUSELAGE, mat);
    g.add(body);
    const w1 = new Mesh(GEO_WING_NARROW, mat);
    w1.rotation.z = 0.42;
    w1.position.set(0, 0, -0.08);
    const w2 = new Mesh(GEO_WING_NARROW, mat);
    w2.rotation.z = -0.42;
    w2.position.set(0, 0, -0.08);
    g.add(w1, w2);
  } else if (skin === 'crescent') {
    const arc = new Mesh(GEO_CRESCENT_ARC, mat);
    g.add(arc);
    const core = new Mesh(GEO_POD, accentMat);
    core.scale.set(1.2, 1.2, 0.7);
    g.add(core);
  } else if (skin === 'valkyrie') {
    const body = new Mesh(GEO_CONE_FUSELAGE, mat);
    g.add(body);
    const leftWing = new Mesh(GEO_WING_SWEPT, mat);
    leftWing.scale.set(0.6, 1, 0.9);
    leftWing.rotation.y = 0.45;
    leftWing.position.set(-0.16, 0, 0.02);
    const rightWing = new Mesh(GEO_WING_SWEPT, mat);
    rightWing.scale.set(0.6, 1, 0.9);
    rightWing.rotation.y = -0.45;
    rightWing.position.set(0.16, 0, 0.02);
    const podL = new Mesh(GEO_POD, accentMat);
    podL.position.set(-0.12, 0, -0.14);
    const podR = new Mesh(GEO_POD, accentMat);
    podR.position.set(0.12, 0, -0.14);
    g.add(leftWing, rightWing, podL, podR);
  } else if (skin === 'trident') {
    const center = new Mesh(GEO_CONE_LANCE, mat);
    g.add(center);
    const prongL = new Mesh(GEO_POD, mat);
    prongL.position.set(-0.18, 0, 0.05);
    const prongR = new Mesh(GEO_POD, mat);
    prongR.position.set(0.18, 0, 0.05);
    const bar = new Mesh(GEO_WING_NARROW, accentMat);
    bar.scale.set(0.75, 1, 0.7);
    bar.position.set(0, 0, -0.1);
    g.add(prongL, prongR, bar);
  } else {
    // phoenix
    const body = new Mesh(GEO_CONE_FUSELAGE, mat);
    body.scale.set(1.15, 1.15, 1.15);
    g.add(body);
    const mainWing = new Mesh(GEO_WING_NARROW, mat);
    mainWing.scale.set(1.25, 1, 1.1);
    mainWing.position.set(0, 0, -0.05);
    const rearWing = new Mesh(GEO_WING_SWEPT, accentMat);
    rearWing.scale.set(0.85, 1, 0.8);
    rearWing.position.set(0, 0.03, -0.2);
    g.add(mainWing, rearWing);
  }
  const plume = new Mesh(GEO_THRUSTER_PLUME, thrusterMat);
  plume.position.set(0, 0, -0.4);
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
  attachments: Mesh[];
  attachmentMats: Array<MeshBasicMaterial | MeshPhongMaterial | MeshLambertMaterial | ShaderMaterial>;
  tether: Mesh;
  baseRing: Mesh;
  skinId: PlanetSkinId;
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
    bumpScale: 0.045,
    shininess: skin === 'crystal-core' ? 95 : skin === 'quantum-orb' ? 75 : 35,
    flatShading: skin === 'crystal-core' || skin === 'citadel-hex',
  });
  const core = new Mesh(coreGeo, coreMat);
  core.userData.id = id;
  group.add(core);

  const attachments: Mesh[] = [];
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
  }

  if (skin === 'cyber-grid') {
    const wireMat = new MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.42 });
    const wire = new Mesh(GEO_WIRE_SHELL, wireMat);
    group.add(wire);
    attachments.push(wire);
    attachmentMats.push(wireMat);
  } else if (skin === 'dyson-ring') {
    const ringMat = new MeshPhongMaterial({ color: 0xe2e8f0, shininess: 80 });
    const r1 = new Mesh(GEO_RING_MED, ringMat);
    r1.scale.setScalar(1.38);
    r1.rotation.set(0.75, 0.25, 0);
    const r2 = new Mesh(GEO_RING_MED, ringMat);
    r2.scale.setScalar(1.44);
    r2.rotation.set(-0.65, 0.9, 0.4);
    group.add(r1, r2);
    attachments.push(r1, r2);
    attachmentMats.push(ringMat);
  } else if (skin === 'saturn-halo') {
    const discMat = new MeshLambertMaterial({
      color: 0xfde68a,
      side: DoubleSide,
      transparent: true,
      opacity: 0.62,
    });
    const disc = new Mesh(GEO_SATURN_DISC, discMat);
    disc.rotation.set(Math.PI / 2 - 0.38, 0.18, 0);
    group.add(disc);
    attachments.push(disc);
    attachmentMats.push(discMat);
  } else if (skin === 'quantum-orb') {
    const orbMat = new MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 });
    const r1 = new Mesh(GEO_RING_THIN, orbMat);
    r1.scale.setScalar(1.42);
    const r2 = new Mesh(GEO_RING_THIN, orbMat);
    r2.scale.setScalar(1.42);
    r2.rotation.x = Math.PI / 2;
    const r3 = new Mesh(GEO_RING_THIN, orbMat);
    r3.scale.setScalar(1.42);
    r3.rotation.y = Math.PI / 2;
    group.add(r1, r2, r3);
    attachments.push(r1, r2, r3);
    attachmentMats.push(orbMat);
  } else if (skin === 'citadel-hex') {
    const defMat = new MeshPhongMaterial({ color: 0x94a3b8, shininess: 65 });
    const ring = new Mesh(GEO_RING_MED, defMat);
    ring.scale.setScalar(1.46);
    ring.rotation.x = Math.PI / 2;
    group.add(ring);
    attachments.push(ring);
    attachmentMats.push(defMat);
  }

  const tetherMat = new MeshBasicMaterial({ color, transparent: true, opacity: 0.28 });
  const tether = new Mesh(GEO_TETHER_STEM, tetherMat);
  const baseRingMat = new MeshBasicMaterial({ color, side: DoubleSide, transparent: true, opacity: 0.36 });
  const baseRing = new Mesh(GEO_BASE_RING, baseRingMat);
  baseRing.rotation.x = -Math.PI / 2;
  attachmentMats.push(tetherMat, baseRingMat);

  return { group, core, coreMat, atmoMat, cloudMesh, attachments, attachmentMats, tether, baseRing, skinId: skin };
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
  private beltMesh: Mesh | null = null;
  private blackHoleGroup: Group | null = null;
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
      if (!this.beltMesh) {
        this.beltMesh = new Mesh(
          GEO_BELT_RING,
          new MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.45 })
        );
        this.beltMesh.rotation.x = Math.PI / 2;
        this.group.add(this.beltMesh);
      }
      this.beltMesh.position.set(cx, 0.05, cy);
      this.beltMesh.scale.setScalar(Math.max(0.4, radius));
      this.beltMesh.visible = true;
    } else if (this.beltMesh) {
      this.beltMesh.visible = false;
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
    if (this.beltMesh) {
      this.group.remove(this.beltMesh);
      (this.beltMesh.material as MeshBasicMaterial).dispose();
    }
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
      skin: FleetSkinId;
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
    let shake = 0;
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
        node.coreMat.color.setHex(displayColor);
        if (skinId === 'volcanic-forge') {
          node.coreMat.emissive.setHex(selected.has(planet.id) ? color : 0x7c2d12);
          node.coreMat.emissiveIntensity = selected.has(planet.id) ? 0.65 : 0.35;
        } else {
          node.coreMat.emissive.setHex(selected.has(planet.id) ? color : 0x000000);
          node.coreMat.emissiveIntensity = selected.has(planet.id)
            ? 0.55
            : (current.planetHeatmap?.[planet.id] ?? 0) * 0.4;
        }

        // Update Fresnel atmosphere rim shader
        const atmoHex =
          !visible
            ? 0x1e293b
            : skinId === 'volcanic-forge' && planet.owner === 0
              ? 0xff6b1a
              : skinId === 'cyber-grid' || skinId === 'quantum-orb'
                ? (planet.owner === 0 ? 0x38bdf8 : displayColor)
                : displayColor;
        (node.atmoMat.uniforms.uColor.value as Color).setHex(atmoHex);
        node.atmoMat.uniforms.uIntensity.value = visible ? (selected.has(planet.id) ? 1.05 : 0.72) : 0.22;

        const radius = planetRadius(planet);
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
        if (fnode && (fnode.skin !== fleetSkin || fnode.tint !== tint)) {
          scene.remove(fnode.group);
          fleetNodes.delete(fleet.id);
          fnode = undefined;
        }
        if (!fnode) {
          const { body, accent, thruster } = getFleetMats(tint);
          const group = buildFleetMesh(fleetSkin, body, accent, thruster);
          fnode = { group, skin: fleetSkin, tint, fleet, arriving: false };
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
            shake = Math.min(0.4, shake + 0.12);
          }
          let fnode = fleetNodes.get(id);
          if (fnode && (fnode.skin !== fleetSkin || fnode.tint !== tint)) {
            scene.remove(fnode.group);
            fleetNodes.delete(id);
            fnode = undefined;
          }
          if (!fnode) {
            const { body, accent, thruster } = getFleetMats(tint);
            const group = buildFleetMesh(fleetSkin, body, accent, thruster);
            fnode = { group, skin: fleetSkin, tint, fleet: pf, arriving: true };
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
            shake = Math.min(0.55, shake + 0.22);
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
        shake = Math.min(0.4, shake + 0.1);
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
          shake = 0;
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
        if (current.skillEffect.type === 'emp-freeze') {
          shake = Math.min(0.4, shake + 0.16);
        }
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

      shake *= Math.exp(-dt / 120);
      if (shake < 0.001) shake = 0;
      const shakeX = shake > 0 ? Math.sin(now * 0.085) * shake : 0;
      const shakeY = shake > 0 ? Math.cos(now * 0.073) * shake * 0.7 : 0;
      const shakeZ = shake > 0 ? Math.sin(now * 0.061) * shake : 0;

      const baseDist = Math.max(24, spanZ * 0.88, (spanX / Math.max(0.6, camera.aspect)) * 0.85);
      const dist = baseDist / Math.max(0.4, cam.zoom);
      const pitchRad = (cam.pitch * Math.PI) / 180;
      const yawRad = (cam.yaw * Math.PI) / 180;
      const targetX = cx + cam.panX;
      const targetZ = cz + cam.panY;
      const horiz = dist * Math.cos(pitchRad);
      camera.position.set(
        targetX + horiz * Math.sin(yawRad) + shakeX,
        dist * Math.sin(pitchRad) + shakeY,
        targetZ + horiz * Math.cos(yawRad) + shakeZ
      );
      camera.lookAt(targetX, 0, targetZ);

      // Gently rotate planets and terrestrial cloud layers on their axis
      for (const node of planetNodes.values()) {
        node.group.rotation.y += 0.004 * dtScale;
        if (node.cloudMesh) {
          node.cloudMesh.rotation.y += 0.0022 * dtScale;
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
