import { useEffect, useRef, useState } from 'react';
import {
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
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
import { MapToolbar, type RenderMode } from './MapToolbar';
import type { SpaceCanvasProps } from './SpaceCanvas';

type Props = SpaceCanvasProps & {
  renderMode?: RenderMode;
  onToggleRenderMode?: () => void;
  onWebGLError?: () => void;
};

const PLANET_GEO = new SphereGeometry(1, 28, 20);
const FLEET_GEO = new SphereGeometry(0.16, 10, 8);
const RING_GEO = new TorusGeometry(1, 0.045, 8, 28);

function planetRadius(planet: Planet): number {
  return 0.42 + planet.growthRate * 0.085;
}

function skinMetal(skin: PlanetSkinId | undefined): number {
  if (skin === 'cyber-grid' || skin === 'quantum-orb') return 0.72;
  if (skin === 'crystal-core' || skin === 'citadel-hex') return 0.4;
  if (skin === 'dyson-ring' || skin === 'saturn-halo') return 0.55;
  if (skin === 'volcanic-forge') return 0.22;
  return 0.18;
}

function fleetScale(skin: FleetSkinId, ships: number): number {
  const bulk = ships >= 70 ? 1.7 : ships >= 30 ? 1.3 : ships >= 10 ? 1 : 0.72;
  if (skin === 'lance' || skin === 'trident') return bulk * 0.85;
  if (skin === 'phoenix' || skin === 'valkyrie' || skin === 'starwing') return bulk * 1.15;
  if (skin === 'crescent') return bulk * 1.05;
  return bulk;
}

function makeLabel(text: string, color: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 160, 64);
    ctx.font = '700 28px sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 80, 34);
  }
  const texture = new CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function friendlyEmitters(snapshot: TurnSnapshot): Array<{ x: number; y: number }> {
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

function detailsVisible(planet: Planet, snapshot: TurnSnapshot, topology: SpireTopology | undefined): boolean {
  const fog = topology?.fogOfWar;
  if (!fog) return true;
  if (planet.owner === 1) return true;
  const emitters = friendlyEmitters(snapshot);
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

class OverlayBag {
  readonly group = new Group();
  private lines: Line[] = [];
  private meshes: Mesh[] = [];

  sync(
    snapshot: TurnSnapshot,
    orders: readonly Order[],
    topology: SpireTopology | undefined,
    guide: { fromId: number; toId: number } | null,
    wonders: readonly PlanetWonder[],
    previewLine: { ax: number; ay: number; bx: number; by: number; color: number } | null = null
  ) {
    this.clear();
    const addLine = (ax: number, ay: number, bx: number, by: number, color: number) => {
      const geo = new BufferGeometry().setFromPoints([
        new Vector3(ax, 0.2, ay),
        new Vector3(bx, 0.2, by),
      ]);
      const line = new Line(geo, new LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
      this.lines.push(line);
      this.group.add(line);
    };
    for (const order of orders) {
      const src = snapshot.planets[order.sourceId];
      const dst = snapshot.planets[order.destinationId];
      if (src && dst) addLine(src.x, src.y, dst.x, dst.y, 0xfbbf24);
    }
    if (previewLine) {
      addLine(previewLine.ax, previewLine.ay, previewLine.bx, previewLine.by, previewLine.color);
    }
    if (guide) {
      const src = snapshot.planets[guide.fromId];
      const dst = snapshot.planets[guide.toId];
      if (src && dst) addLine(src.x, src.y, dst.x, dst.y, 0x38bdf8);
    }
    for (const lane of topology?.hyperspaceLanes ?? []) {
      const src = snapshot.planets[lane.fromId];
      const dst = snapshot.planets[lane.toId];
      if (src && dst) addLine(src.x, src.y, dst.x, dst.y, 0x22d3ee);
    }
    if (topology?.asteroidBelt) {
      const { cx, cy, radius } = topology.asteroidBelt;
      const ring = new Mesh(
        RING_GEO,
        new MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xf59e0b, emissiveIntensity: 0.4 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(cx, 0.05, cy);
      ring.scale.setScalar(Math.max(0.4, radius));
      this.meshes.push(ring);
      this.group.add(ring);
    }
    if (topology?.blackHole) {
      const { cx, cy, radius } = topology.blackHole;
      const hole = new Mesh(
        PLANET_GEO,
        new MeshStandardMaterial({ color: 0x05020a, emissive: 0x7e22ce, emissiveIntensity: 0.7 })
      );
      hole.position.set(cx, 0, cy);
      hole.scale.setScalar(Math.max(0.4, radius * 0.45));
      this.meshes.push(hole);
      this.group.add(hole);
    }
    for (const wonder of wonders) {
      const planet = snapshot.planets[wonder.planetId];
      if (!planet) continue;
      const ring = new Mesh(
        RING_GEO,
        new MeshStandardMaterial({
          color: wonder.type === 'supernova' ? 0xf43f5e : 0xfacc15,
          emissive: 0xfacc15,
          emissiveIntensity: 0.5,
        })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(planet.x, 0.08, planet.y);
      ring.scale.setScalar(planetRadius(planet) + 0.35);
      this.meshes.push(ring);
      this.group.add(ring);
    }
  }

  clear() {
    for (const line of this.lines) {
      this.group.remove(line);
      line.geometry.dispose();
      (line.material as LineBasicMaterial).dispose();
    }
    for (const mesh of this.meshes) {
      this.group.remove(mesh);
      (mesh.material as MeshStandardMaterial).dispose();
    }
    this.lines = [];
    this.meshes = [];
  }
}

export default function SpaceCanvas3D(props: Props) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dirtyRef = useRef(true);
  dirtyRef.current = true;
  const cameraState = useRef({
    zoom: 1,
    panX: 0,
    panY: 0,
    targetZoom: 1,
    targetPanX: 0,
    targetPanY: 0,
    panMode: false,
  });
  const [zoom, setZoom] = useState(1);
  const [isPanned, setIsPanned] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; text: string } | null>(null);
  const [boxRect, setBoxRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const syncCameraFlags = () => {
    const cam = cameraState.current;
    setZoom(cam.targetZoom);
    setIsPanned(Math.abs(cam.targetPanX) > 0.4 || Math.abs(cam.targetPanY) > 0.4);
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.setAttribute('aria-label', 'Galactic star map');
    host.appendChild(renderer.domElement);

    const scene = new Scene();
    const camera = new PerspectiveCamera(48, 1, 0.1, 240);
    scene.add(new AmbientLight(0xffffff, 0.55));
    const sun = new DirectionalLight(0xffffff, 1.35);
    sun.position.set(18, 28, 8);
    scene.add(sun);
    const overlay = new OverlayBag();
    scene.add(overlay.group);
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
    const groundHit = new Vector3();
    const planetMeshes = new Map<number, Mesh>();
    const labelSprites = new Map<number, Sprite>();
    const fleetMeshes = new Map<number, Mesh>();
    let frame = 0;
    let elapsed = 0;
    let lastSnapshot: TurnSnapshot | null = null;
    let previewLine: { ax: number; ay: number; bx: number; by: number; color: number } | null = null;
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
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([...planetMeshes.values()], false);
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
      mode: 'action' | 'pan';
    } | null = null;

    const onDown = (ev: PointerEvent) => {
      if (drag || (ev.button !== 0 && ev.button !== 1 && ev.button !== 2)) return;
      const isPanGesture = ev.button === 1 || (ev.button === 0 && ev.altKey);
      const source = isPanGesture ? undefined : hitPlanet(ev);
      const panOnEmpty = ev.button === 0 && cameraState.current.panMode && !source;
      const mode: 'action' | 'pan' = isPanGesture || panOnEmpty ? 'pan' : 'action';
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
        const planet = hitPlanet(ev);
        if (!planet) {
          setTooltip(null);
          return;
        }
        const visible = detailsVisible(planet, propsRef.current.snapshot, propsRef.current.topology);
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
      if (drag.mode === 'pan') {
        if (drag.moved) {
          const cam = cameraState.current;
          const stepScale = 0.045 / Math.max(0.4, cam.zoom);
          cam.targetPanX = Math.max(-32, Math.min(32, cam.targetPanX - (ev.clientX - drag.lastX) * stepScale));
          cam.targetPanY = Math.max(-32, Math.min(32, cam.targetPanY - (ev.clientY - drag.lastY) * stepScale));
          syncCameraFlags();
        }
        drag.lastX = ev.clientX;
        drag.lastY = ev.clientY;
        return;
      }
      if (drag.moved && drag.button === 0) {
        if (drag.source?.owner === 1) {
          const target = hitPlanet(ev);
          const endPt = target ? { x: target.x, z: target.y } : hitGround(ev);
          if (endPt) {
            const p1Color = propsRef.current.playerColor ?? THEMES[propsRef.current.themeId].p1;
            previewLine = { ax: drag.source.x, ay: drag.source.y, bx: endPt.x, by: endPt.z, color: p1Color };
            dirtyRef.current = true;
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
      previewLine = null;
      setBoxRect(null);
      dirtyRef.current = true;
      if (ev.type !== 'pointerup') return;
      const current = propsRef.current;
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
          proj.set(p.x, 0, p.y).project(camera);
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

    const syncScene = (snapshot: TurnSnapshot) => {
      const current = propsRef.current;
      const theme = THEMES[current.themeId];
      const bg = new Color(theme.bg);
      if (current.backdropId === 'event-horizon') bg.offsetHSL(0, 0, -0.03);
      else if (current.backdropId === 'carina-nebula') bg.offsetHSL(0.02, 0.04, 0.01);
      else if (current.preset === 'singularity-void') bg.offsetHSL(0.08, 0.02, -0.02);
      scene.background = bg;
      const selected = current.selected ?? new Set<number>();
      const seen = new Set<number>();
      for (const planet of snapshot.planets) {
        seen.add(planet.id);
        const slot = current.slotOwners?.[planet.id];
        const visible = detailsVisible(planet, snapshot, current.topology);
        const color = colorOf(planet.owner, slot);
        let mesh = planetMeshes.get(planet.id);
        if (!mesh) {
          mesh = new Mesh(
            PLANET_GEO,
            new MeshStandardMaterial({ color, roughness: 0.45, metalness: skinMetal(current.planetSkinId) })
          );
          mesh.userData.id = planet.id;
          planetMeshes.set(planet.id, mesh);
          scene.add(mesh);
          const sprite = new Sprite(new SpriteMaterial({ transparent: true, depthTest: false }));
          sprite.scale.set(1.8, 0.72, 1);
          labelSprites.set(planet.id, sprite);
          scene.add(sprite);
        }
        const material = mesh.material as MeshStandardMaterial;
        material.color.setHex(visible ? color : 0x1e293b);
        material.emissive.setHex(selected.has(planet.id) ? color : 0x000000);
        material.emissiveIntensity = selected.has(planet.id) ? 0.55 : (current.planetHeatmap?.[planet.id] ?? 0) * 0.4;
        material.metalness = skinMetal(current.planetSkinId);
        const radius = planetRadius(planet);
        mesh.scale.setScalar(radius);
        mesh.position.set(planet.x, 0, planet.y);
        const label = labelSprites.get(planet.id);
        if (label) {
          const text = visible ? String(planet.ships) : '?';
          if (label.userData.text !== text) {
            (label.material as SpriteMaterial).map?.dispose();
            (label.material as SpriteMaterial).map = makeLabel(text, visible ? '#e2e8f0' : '#64748b');
            label.userData.text = text;
          }
          label.visible = visible || planet.owner === 1;
          label.position.set(planet.x, radius + 0.55, planet.y);
        }
      }
      for (const [id, mesh] of planetMeshes) {
        if (seen.has(id)) continue;
        scene.remove(mesh);
        (mesh.material as MeshStandardMaterial).dispose();
        planetMeshes.delete(id);
        const label = labelSprites.get(id);
        if (label) {
          scene.remove(label);
          (label.material as SpriteMaterial).map?.dispose();
          (label.material as SpriteMaterial).dispose();
          labelSprites.delete(id);
        }
      }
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
        let mesh = fleetMeshes.get(fleet.id);
        const tint = colorOf(fleet.owner, current.fleetSlots?.[fleet.id]);
        if (!mesh) {
          mesh = new Mesh(
            FLEET_GEO,
            new MeshStandardMaterial({ color: tint, emissive: tint, emissiveIntensity: 0.45 })
          );
          fleetMeshes.set(fleet.id, mesh);
          scene.add(mesh);
        }
        (mesh.material as MeshStandardMaterial).color.setHex(tint);
        (mesh.material as MeshStandardMaterial).emissive.setHex(tint);
        mesh.userData.fleet = fleet;
        mesh.scale.setScalar(fleetScale(current.fleetSkinId, fleet.ships));
      }
      for (const [id, mesh] of fleetMeshes) {
        if (fleetSeen.has(id)) continue;
        scene.remove(mesh);
        (mesh.material as MeshStandardMaterial).dispose();
        fleetMeshes.delete(id);
      }
      overlay.sync(
        snapshot,
        current.orders ?? [],
        current.topology,
        current.guideArrow ?? null,
        current.wonders ?? [],
        previewLine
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
      const baseDist = Math.max(24, spanZ * 0.88, (spanX / Math.max(0.6, camera.aspect)) * 0.85);
      const dist = baseDist / Math.max(0.4, cam.zoom);
      camera.position.set(cx + cam.panX, dist, cz + (dist * 0.44) + cam.panY);
      camera.lookAt(cx + cam.panX, 0, cz + cam.panY);
      if (current.snapshot !== lastSnapshot) {
        elapsed = 0;
        lastSnapshot = current.snapshot;
        dirtyRef.current = false;
        syncScene(current.snapshot);
      } else {
        if (dirtyRef.current) {
          dirtyRef.current = false;
          syncScene(current.snapshot);
        }
        elapsed += 16;
      }
      const turnMs = Math.max(16, current.turnMs ?? 340);
      const anim = current.animate === false ? 1 : Math.min(1, elapsed / turnMs);
      for (const mesh of fleetMeshes.values()) {
        const fleet = mesh.userData.fleet as Fleet | undefined;
        if (!fleet) continue;
        const src = current.snapshot.planets[fleet.sourceId];
        const dst = current.snapshot.planets[fleet.destinationId];
        if (!src || !dst) continue;
        const end = 1 - fleet.turnsRemaining / Math.max(1, fleet.totalTurns);
        const start = current.animate === false ? end : Math.max(0, end - 1 / Math.max(1, fleet.totalTurns));
        const progress = start + (end - start) * anim;
        mesh.position.set(src.x + (dst.x - src.x) * progress, 0.35, src.y + (dst.y - src.y) * progress);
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
      for (const mesh of planetMeshes.values()) (mesh.material as MeshStandardMaterial).dispose();
      for (const mesh of fleetMeshes.values()) (mesh.material as MeshStandardMaterial).dispose();
      for (const label of labelSprites.values()) {
        (label.material as SpriteMaterial).map?.dispose();
        (label.material as SpriteMaterial).dispose();
      }
      overlay.clear();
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
        renderMode={props.renderMode ?? '3d'}
        onZoomIn={() => zoomBy(0.25)}
        onZoomOut={() => zoomBy(-0.25)}
        onReset={() => {
          const cam = cameraState.current;
          cam.targetZoom = 1;
          cam.targetPanX = 0;
          cam.targetPanY = 0;
          syncCameraFlags();
        }}
        onTogglePan={() => {
          setPanMode((prev) => {
            cameraState.current.panMode = !prev;
            return !prev;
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
