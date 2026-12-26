import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RotateCcw } from 'lucide-react';
import {
  CORRIDOR_ARC_HEX,
  CORRIDOR_BASE_THICKNESS,
  CORRIDOR_PLATE_SIZE,
  CORRIDOR_SEVERITY_HEX,
  sampleTerrainHeight,
} from './corridorData';
import type {
  CorridorHub,
  CorridorSceneData,
  CorridorZone,
  SelectedEntity,
} from './corridorData';
import { formatCompact, formatPct } from '../../utils/format';

export interface CorridorTwin3DProps {
  data: CorridorSceneData;
  selected: SelectedEntity;
  onSelect: (entity: SelectedEntity) => void;
  onWebGLFailure: (reason: string) => void;
}

const DEFAULT_CAM_POS = new THREE.Vector3(10.6, 10.2, 12.6);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.45, 0);

interface HoverTooltipState {
  entity: NonNullable<SelectedEntity>;
  x: number;
  y: number;
  title: string;
  meta: string;
  accent: string;
}

interface DynamicEntityRefs {
  hubGroups: Map<string, { group: THREE.Group; ring: THREE.Mesh; collar: THREE.Mesh }>;
  zoneGroups: Map<
    string,
    {
      group: THREE.Group;
      ring: THREE.Mesh;
      cap: THREE.Mesh;
      shaft: THREE.Mesh;
      baseColor: number;
    }
  >;
  arcObjects: Array<{
    hubId: string;
    zoneId: string;
    status: 'planned-full' | 'planned-partial' | 'planned-unserved';
    mesh?: THREE.Mesh;
    line?: THREE.Line;
  }>;
  pickables: THREE.Object3D[];
}

function detectSoftwareGL(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const rendererStr = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return false;
  }
}

function disposeObjectTree(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    const maybeMesh = obj as THREE.Mesh;
    if (maybeMesh.geometry) {
      geometries.add(maybeMesh.geometry);
    }
    const mat = maybeMesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m && materials.add(m));
    } else if (mat) {
      materials.add(mat);
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
}

/**
 * Generates a crisp tactical terrain texture matching our deterministic elevation model:
 * dark navy seabed/coastal shelf fading into cool slate highlands, contour rings, grid lines,
 * and a north chevron indicator along -Z.
 */
function createTerrainTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const pixels = img.data;
    const half = CORRIDOR_PLATE_SIZE * 0.5;

    for (let py = 0; py < size; py++) {
      const z = (py / (size - 1) - 0.5) * CORRIDOR_PLATE_SIZE;
      for (let px = 0; px < size; px++) {
        const x = (px / (size - 1) - 0.5) * CORRIDOR_PLATE_SIZE;
        const h = sampleTerrainHeight(x, z);
        const t = Math.max(0, Math.min(1, h / 0.78));

        // Dark command navy -> steel blue-teal highland tint
        let r = 10 + t * 24;
        let g = 21 + t * 38;
        let b = 38 + t * 44;

        // Subtle topographic contour lines every ~0.095 world height units
        const contourPos = (h / 0.095) % 1;
        if (contourPos < 0.075 && Math.abs(x) < half - 0.35 && Math.abs(z) < half - 0.35) {
          r += 16;
          g += 34;
          b += 46;
        }

        const idx = (py * size + px) * 4;
        pixels[idx] = Math.min(255, Math.round(r));
        pixels[idx + 1] = Math.min(255, Math.round(g));
        pixels[idx + 2] = Math.min(255, Math.round(b));
        pixels[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Subtle equirectangular grid overlay
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1;
    const cells = 12;
    for (let i = 1; i < cells; i++) {
      const pos = (i / cells) * size;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, size);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, pos);
      ctx.lineTo(size, pos);
      ctx.stroke();
    }

    // Crisp outer datum frame
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.32)';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, size - 20, size - 20);

    // North marker near top edge (-Z)
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.font = 'bold 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', size / 2, 34);
    ctx.beginPath();
    ctx.moveTo(size / 2, 14);
    ctx.lineTo(size / 2 - 5, 21);
    ctx.lineTo(size / 2 + 5, 21);
    ctx.closePath();
    ctx.fillStyle = 'rgba(45, 212, 191, 0.85)';
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  texture.needsUpdate = true;
  return texture;
}

function buildHubGroup(hub: CorridorHub): {
  group: THREE.Group;
  ring: THREE.Mesh;
  collar: THREE.Mesh;
  pickTarget: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.position.set(hub.x, hub.elevation, hub.z);
  group.userData = { entityKind: 'hub', entityId: hub.id };

  const activeHex = hub.center.active ? 0x2dd4bf : 0x64748b;

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.72,
    roughness: 0.34,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x162235,
    metalness: 0.55,
    roughness: 0.48,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: activeHex,
    emissive: activeHex,
    emissiveIntensity: hub.center.active ? 0.42 : 0.08,
    metalness: 0.35,
    roughness: 0.3,
  });

  // 1. Grounded octagonal plinth
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.46, 0.56, 0.14, 8),
    darkMetalMat,
  );
  plinth.position.y = 0.06;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  // 2. Lower trim ring
  const trimRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.42, 0.06, 8),
    steelMat,
  );
  trimRing.position.y = 0.15;
  group.add(trimRing);

  // 3. Tapered hexagonal core column
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.32, 0.58, 6),
    steelMat,
  );
  column.position.y = 0.46;
  column.castShadow = true;
  column.receiveShadow = true;
  group.add(column);

  // 4. Elevated command apron platform
  const apron = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.3, 0.1, 8),
    darkMetalMat,
  );
  apron.position.y = 0.78;
  apron.castShadow = true;
  group.add(apron);

  // 5. Teal staging beacon collar ring
  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(0.34, 0.042, 10, 24),
    accentMat,
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.85;
  group.add(collar);

  // 6. Communications mast + tip
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.048, 0.42, 6),
    steelMat,
  );
  mast.position.y = 1.04;
  group.add(mast);

  const mastCap = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.08, 0),
    accentMat,
  );
  mastCap.position.y = 1.28;
  group.add(mastCap);

  // 7. Grounded selection halo ring (toggled dynamically)
  const selRingMat = new THREE.MeshBasicMaterial({
    color: activeHex,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.76, 32), selRingMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  group.add(ring);

  // 8. Invisible generous raycast hit volume for crisp mouse/touch picking
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const pickTarget = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.58, 1.45, 8),
    hitMat,
  );
  pickTarget.position.y = 0.72;
  pickTarget.userData = { entityKind: 'hub', entityId: hub.id };
  group.add(pickTarget);

  return { group, ring, collar, pickTarget };
}

function buildZoneGroup(zone: CorridorZone): {
  group: THREE.Group;
  ring: THREE.Mesh;
  cap: THREE.Mesh;
  shaft: THREE.Mesh;
  pickTarget: THREE.Mesh;
  baseColor: number;
} {
  const group = new THREE.Group();
  group.position.set(zone.x, zone.elevation, zone.z);
  group.userData = { entityKind: 'zone', entityId: zone.id };

  const hexStr = CORRIDOR_SEVERITY_HEX[zone.location.severity];
  const baseColor = new THREE.Color(hexStr).getHex();
  const spireH = zone.heightScale * 0.72;

  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x132033,
    metalness: 0.52,
    roughness: 0.45,
  });
  const shaftMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    emissive: baseColor,
    emissiveIntensity: 0.22,
    metalness: 0.35,
    roughness: 0.34,
  });
  const bandMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.78,
    roughness: 0.26,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    emissive: baseColor,
    emissiveIntensity: 0.38,
    metalness: 0.28,
    roughness: 0.22,
  });

  // 1. Grounded octagonal base pad
  const pad = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.35, 0.1, 8),
    baseMat,
  );
  pad.position.y = 0.04;
  pad.castShadow = true;
  pad.receiveShadow = true;
  group.add(pad);

  // 2. Severity-colored recessed ground collar
  const footRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.29, 0.025, 8, 24),
    shaftMat,
  );
  footRing.rotation.x = Math.PI / 2;
  footRing.position.y = 0.095;
  group.add(footRing);

  // 3. Population-scaled hexagonal beacon spire
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.17, spireH, 6),
    shaftMat,
  );
  shaft.position.y = 0.09 + spireH * 0.5;
  shaft.castShadow = true;
  group.add(shaft);

  // 4. Metallic structural collar band
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.155, 0.165, 0.055, 6),
    bandMat,
  );
  band.position.y = 0.09 + spireH * 0.65;
  group.add(band);

  // 5. Faceted beacon cap at apex
  const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), capMat);
  cap.position.y = 0.09 + spireH + 0.12;
  cap.castShadow = true;
  group.add(cap);

  // 6. Grounded selection halo ring
  const selRingMat = new THREE.MeshBasicMaterial({
    color: baseColor,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.39, 0.5, 32), selRingMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.025;
  group.add(ring);

  // 7. Invisible hit volume for forgiving raycast selection
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitHeight = Math.max(0.85, spireH + 0.45);
  const pickTarget = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.4, hitHeight, 8),
    hitMat,
  );
  pickTarget.position.y = hitHeight * 0.5;
  pickTarget.userData = { entityKind: 'zone', entityId: zone.id };
  group.add(pickTarget);

  return { group, ring, cap, shaft, pickTarget, baseColor };
}

export default function CorridorTwin3D({
  data,
  selected,
  onSelect,
  onWebGLFailure,
}: CorridorTwin3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelect);
  const onFailureRef = useRef(onWebGLFailure);
  const selectedRef = useRef<SelectedEntity>(selected);
  const dataRef = useRef<CorridorSceneData>(data);

  const [tooltip, setTooltip] = useState<HoverTooltipState | null>(null);

  const apiRef = useRef<{
    rebuildData: (nextData: CorridorSceneData) => void;
    syncSelection: (nextSel: SelectedEntity, focusCamera: boolean) => void;
    resetView: () => void;
  } | null>(null);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    onFailureRef.current = onWebGLFailure;
  }, [onWebGLFailure]);

  useEffect(() => {
    dataRef.current = data;
    apiRef.current?.rebuildData(data);
    apiRef.current?.syncSelection(selectedRef.current, false);
  }, [data]);

  useEffect(() => {
    selectedRef.current = selected;
    apiRef.current?.syncSelection(selected, selected !== null);
  }, [selected]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let pmrem: THREE.PMREMGenerator | null = null;
    let envRT: THREE.WebGLRenderTarget | null = null;
    let terrainTexture: THREE.CanvasTexture | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let rafId: number | null = null;
    let softwareTimerId: number | null = null;
    let contextLostTimerId: number | null = null;
    let contextLost = false;

    const reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let prefersReducedMotion = reducedMotionQuery?.matches ?? false;
    const handleMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
    };
    reducedMotionQuery?.addEventListener?.('change', handleMotionChange);

    try {
      const probeCanvas = document.createElement('canvas');
      const glProbe =
        probeCanvas.getContext('webgl2', { powerPreference: 'default' }) ||
        probeCanvas.getContext('webgl', { powerPreference: 'default' });
      if (!glProbe) {
        onFailureRef.current('WebGL unavailable in this browser');
        return;
      }

      const isSoftwareGl = detectSoftwareGL(glProbe);

      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: isSoftwareGl ? 'low-power' : 'default',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
      );
      renderer.shadowMap.enabled = !isSoftwareGl;
      if (!isSoftwareGl) {
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      }

      const initW = Math.max(1, container.clientWidth);
      const initH = Math.max(1, container.clientHeight);
      renderer.setSize(initW, initH);
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.setAttribute('aria-label', 'Interactive 3D regional relief corridor map');
      renderer.domElement.setAttribute('role', 'img');
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x060d18);
      scene.fog = new THREE.FogExp2(0x060d18, 0.021);

      // Neutral studio reflections for brushed metal towers and rings
      pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envRT = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envRT.texture;
      roomEnv.dispose();

      const camera = new THREE.PerspectiveCamera(40, initW / initH, 0.5, 90);
      camera.position.copy(DEFAULT_CAM_POS);

      controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(DEFAULT_CAM_TARGET);
      controls.enableDamping = !isSoftwareGl && !prefersReducedMotion;
      controls.dampingFactor = 0.08;
      controls.enablePan = true;
      controls.enableZoom = true;
      controls.enableRotate = true;
      controls.minDistance = 6.2;
      controls.maxDistance = 30;
      controls.minPolarAngle = 0.16;
      controls.maxPolarAngle = Math.PI / 2.22;
      controls.update();

      // 3-point atmospheric command-center lighting
      const hemiLight = new THREE.HemisphereLight(0x88b8d8, 0x0b1628, 0.78);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xf1f5ff, 1.5);
      keyLight.position.set(11, 15, 9);
      if (!isSoftwareGl) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 2;
        keyLight.shadow.camera.far = 42;
        const d = 10;
        keyLight.shadow.camera.left = -d;
        keyLight.shadow.camera.right = d;
        keyLight.shadow.camera.top = d;
        keyLight.shadow.camera.bottom = -d;
        keyLight.shadow.bias = -0.0008;
      }
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
      rimLight.position.set(-10, 7, -11);
      scene.add(rimLight);

      // Subtle atmospheric base plane below the slab so it sits on an optical stage
      const stageFloor = new THREE.Mesh(
        new THREE.CircleGeometry(28, 48),
        new THREE.MeshStandardMaterial({
          color: 0x050b14,
          metalness: 0.25,
          roughness: 0.88,
        }),
      );
      stageFloor.rotation.x = -Math.PI / 2;
      stageFloor.position.y = -CORRIDOR_BASE_THICKNESS - 0.04;
      stageFloor.receiveShadow = true;
      scene.add(stageFloor);

      // Raised-relief terrain surface displaced by sampleTerrainHeight
      const segs = isSoftwareGl ? 32 : 56;
      const terrainGeo = new THREE.PlaneGeometry(
        CORRIDOR_PLATE_SIZE,
        CORRIDOR_PLATE_SIZE,
        segs,
        segs,
      );
      terrainGeo.rotateX(-Math.PI / 2);
      const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vz = posAttr.getZ(i);
        posAttr.setY(i, sampleTerrainHeight(vx, vz));
      }
      terrainGeo.computeVertexNormals();

      terrainTexture = createTerrainTexture(renderer.capabilities.getMaxAnisotropy());
      const terrainMat = new THREE.MeshStandardMaterial({
        map: terrainTexture,
        metalness: 0.18,
        roughness: 0.72,
      });
      const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
      terrainMesh.receiveShadow = true;
      scene.add(terrainMesh);

      // Solid chamfer-feeling plinth slab directly underneath terrain
      const slabGeo = new THREE.BoxGeometry(
        CORRIDOR_PLATE_SIZE + 0.08,
        CORRIDOR_BASE_THICKNESS,
        CORRIDOR_PLATE_SIZE + 0.08,
      );
      const slabMat = new THREE.MeshStandardMaterial({
        color: 0x0c1729,
        metalness: 0.45,
        roughness: 0.56,
      });
      const slab = new THREE.Mesh(slabGeo, slabMat);
      slab.position.y = -CORRIDOR_BASE_THICKNESS * 0.5 + 0.05;
      slab.receiveShadow = true;
      scene.add(slab);

      // Crisp metallic rim border framing the corridor plate
      const borderHalf = CORRIDOR_PLATE_SIZE * 0.5 + 0.04;
      const borderPts = [
        new THREE.Vector3(-borderHalf, 0.07, -borderHalf),
        new THREE.Vector3(borderHalf, 0.07, -borderHalf),
        new THREE.Vector3(borderHalf, 0.07, borderHalf),
        new THREE.Vector3(-borderHalf, 0.07, borderHalf),
      ];
      const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
      const borderMat = new THREE.LineBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0.35,
      });
      scene.add(new THREE.LineLoop(borderGeo, borderMat));

      // Dynamic scene layer for hubs, emergency beacons, and planned allocation arcs
      const entitiesGroup = new THREE.Group();
      scene.add(entitiesGroup);

      const dynamicRefs: DynamicEntityRefs = {
        hubGroups: new Map(),
        zoneGroups: new Map(),
        arcObjects: [],
        pickables: [],
      };

      // Pre-allocated camera focus & raycast helpers (zero per-frame heap churn)
      let focusGoalPos: THREE.Vector3 | null = null;
      let focusGoalTarget: THREE.Vector3 | null = null;
      let pendingRender = false;
      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      const hoveredEntity: { value: SelectedEntity } = { value: null };
      const tempStart = new THREE.Vector3();
      const tempMid = new THREE.Vector3();
      const tempEnd = new THREE.Vector3();
      const tempDesiredPos = new THREE.Vector3();
      const tempDesiredTarget = new THREE.Vector3();
      let pointerDownX = 0;
      let pointerDownY = 0;
      let lastHoverCheckMs = 0;

      const renderFrame = () => {
        if (disposed || contextLost || !renderer || !controls) return;
        pendingRender = false;
        rafId = null;

        let needsAnother = false;

        if (focusGoalPos && focusGoalTarget) {
          if (isSoftwareGl || prefersReducedMotion) {
            camera.position.copy(focusGoalPos);
            controls.target.copy(focusGoalTarget);
            focusGoalPos = null;
            focusGoalTarget = null;
          } else {
            camera.position.lerp(focusGoalPos, 0.14);
            controls.target.lerp(focusGoalTarget, 0.14);
            if (
              camera.position.distanceTo(focusGoalPos) < 0.04 &&
              controls.target.distanceTo(focusGoalTarget) < 0.04
            ) {
              camera.position.copy(focusGoalPos);
              controls.target.copy(focusGoalTarget);
              focusGoalPos = null;
              focusGoalTarget = null;
            } else {
              needsAnother = true;
            }
          }
        }

        controls.update();

        renderer.render(scene, camera);

        if (needsAnother) {
          scheduleRender();
        }
      };

      const scheduleRender = () => {
        if (disposed || contextLost || pendingRender) return;
        pendingRender = true;
        if (isSoftwareGl) {
          // Software WebGL fence: yield cleanly so UI events stay responsive
          softwareTimerId = window.setTimeout(() => {
            softwareTimerId = null;
            rafId = window.requestAnimationFrame(renderFrame);
          }, 24);
        } else {
          rafId = window.requestAnimationFrame(renderFrame);
        }
      };

      const applyVisualHighlight = (
        activeSel: SelectedEntity,
        activeHover: SelectedEntity,
      ) => {
        const focus = activeSel ?? activeHover;

        // Hubs
        dynamicRefs.hubGroups.forEach((refs, id) => {
          const isSelected = activeSel?.kind === 'hub' && activeSel.id === id;
          const isHovered = activeHover?.kind === 'hub' && activeHover.id === id;
          const isConnected =
            focus?.kind === 'zone' &&
            dynamicRefs.arcObjects.some(
              (a) => a.hubId === id && a.zoneId === focus.id,
            );
          const ringMat = refs.ring.material as THREE.MeshBasicMaterial;
          ringMat.opacity = isSelected ? 0.92 : isHovered || isConnected ? 0.56 : 0.0;
          const collarMat = refs.collar.material as THREE.MeshStandardMaterial;
          collarMat.emissiveIntensity = isSelected
            ? 0.95
            : isHovered || isConnected
              ? 0.65
              : 0.36;
        });

        // Zones
        dynamicRefs.zoneGroups.forEach((refs, id) => {
          const isSelected = activeSel?.kind === 'zone' && activeSel.id === id;
          const isHovered = activeHover?.kind === 'zone' && activeHover.id === id;
          const isConnected =
            focus?.kind === 'hub' &&
            dynamicRefs.arcObjects.some(
              (a) => a.hubId === focus.id && a.zoneId === id,
            );
          const ringMat = refs.ring.material as THREE.MeshBasicMaterial;
          ringMat.opacity = isSelected
            ? 0.95
            : isHovered
              ? 0.68
              : isConnected
                ? 0.48
                : 0.14;
          const capMat = refs.cap.material as THREE.MeshStandardMaterial;
          capMat.emissiveIntensity = isSelected
            ? 0.95
            : isHovered || isConnected
              ? 0.62
              : 0.32;
          const shaftMat = refs.shaft.material as THREE.MeshStandardMaterial;
          shaftMat.emissiveIntensity = isSelected ? 0.45 : isHovered ? 0.32 : 0.18;
        });

        // Arcs
        for (const arc of dynamicRefs.arcObjects) {
          const matches =
            focus !== null &&
            ((focus.kind === 'hub' && arc.hubId === focus.id) ||
              (focus.kind === 'zone' && arc.zoneId === focus.id));
          const dimmed = focus !== null && !matches;

          if (arc.mesh) {
            const mat = arc.mesh.material as THREE.MeshStandardMaterial;
            if (arc.status === 'planned-full') {
              mat.opacity = dimmed ? 0.18 : matches ? 0.96 : 0.78;
              mat.emissiveIntensity = matches ? 0.72 : 0.36;
            } else {
              mat.opacity = dimmed ? 0.12 : matches ? 0.85 : 0.52;
              mat.emissiveIntensity = matches ? 0.58 : 0.25;
            }
          }
          if (arc.line) {
            const mat = arc.line.material as THREE.LineDashedMaterial;
            mat.opacity = dimmed
              ? 0.1
              : matches
                ? 0.95
                : arc.status === 'planned-unserved'
                  ? 0.48
                  : 0.68;
          }
        }
      };

      const rebuildData = (nextData: CorridorSceneData) => {
        // Clear previous dynamic children and release GPU buffers
        while (entitiesGroup.children.length > 0) {
          const child = entitiesGroup.children[0];
          entitiesGroup.remove(child);
          disposeObjectTree(child);
        }
        dynamicRefs.hubGroups.clear();
        dynamicRefs.zoneGroups.clear();
        dynamicRefs.arcObjects = [];
        dynamicRefs.pickables = [];

        // Build relief hub staging towers
        for (const hub of nextData.hubs) {
          const built = buildHubGroup(hub);
          entitiesGroup.add(built.group);
          dynamicRefs.hubGroups.set(hub.id, {
            group: built.group,
            ring: built.ring,
            collar: built.collar,
          });
          dynamicRefs.pickables.push(built.pickTarget);
        }

        // Build emergency zone severity beacons
        for (const zone of nextData.zones) {
          const built = buildZoneGroup(zone);
          entitiesGroup.add(built.group);
          dynamicRefs.zoneGroups.set(zone.id, {
            group: built.group,
            ring: built.ring,
            cap: built.cap,
            shaft: built.shaft,
            baseColor: built.baseColor,
          });
          dynamicRefs.pickables.push(built.pickTarget);
        }

        // Build planned allocation arcs strictly from real allocation links
        for (const arc of nextData.arcs) {
          tempStart.set(arc.hubX, arc.hubY, arc.hubZ);
          tempEnd.set(arc.zoneX, arc.zoneY, arc.zoneZ);
          const span = tempStart.distanceTo(tempEnd);
          const archHeight = Math.min(3.2, Math.max(0.85, span * 0.28));
          tempMid
            .copy(tempStart)
            .add(tempEnd)
            .multiplyScalar(0.5);
          tempMid.y = Math.max(arc.hubY, arc.zoneY) + archHeight;

          const curve = new THREE.QuadraticBezierCurve3(
            tempStart.clone(),
            tempMid.clone(),
            tempEnd.clone(),
          );
          const colorHex = new THREE.Color(CORRIDOR_ARC_HEX[arc.status]).getHex();

          let tubeMesh: THREE.Mesh | undefined;
          let dashedLine: THREE.Line | undefined;

          if (arc.status === 'planned-full' || arc.status === 'planned-partial') {
            const radius =
              arc.status === 'planned-full'
                ? 0.036 + arc.fulfillmentRatio * 0.022
                : 0.022 + arc.fulfillmentRatio * 0.018;
            const tubeGeo = new THREE.TubeGeometry(curve, isSoftwareGl ? 18 : 28, radius, 6, false);
            const tubeMat = new THREE.MeshStandardMaterial({
              color: colorHex,
              emissive: colorHex,
              emissiveIntensity: arc.status === 'planned-full' ? 0.36 : 0.25,
              transparent: true,
              opacity: arc.status === 'planned-full' ? 0.78 : 0.52,
              roughness: 0.32,
              metalness: 0.2,
            });
            tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
            entitiesGroup.add(tubeMesh);
          }

          if (arc.status === 'planned-partial' || arc.status === 'planned-unserved') {
            const pts = curve.getPoints(isSoftwareGl ? 20 : 32);
            const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
            const lineMat = new THREE.LineDashedMaterial({
              color: colorHex,
              dashSize: arc.status === 'planned-partial' ? 0.32 : 0.16,
              gapSize: 0.22,
              transparent: true,
              opacity: arc.status === 'planned-unserved' ? 0.48 : 0.68,
            });
            dashedLine = new THREE.Line(lineGeo, lineMat);
            dashedLine.computeLineDistances();
            entitiesGroup.add(dashedLine);
          }

          dynamicRefs.arcObjects.push({
            hubId: arc.hubId,
            zoneId: arc.zoneId,
            status: arc.status,
            mesh: tubeMesh,
            line: dashedLine,
          });
        }

        applyVisualHighlight(selectedRef.current, hoveredEntity.value);
        scheduleRender();
      };

      const focusOnEntity = (entity: NonNullable<SelectedEntity>) => {
        if (entity.kind === 'hub') {
          const hub = dataRef.current.hubs.find((h) => h.id === entity.id);
          if (!hub) return;
          tempDesiredTarget.set(hub.x, hub.elevation + 0.65, hub.z);
          tempDesiredPos.set(hub.x + 5.2, hub.elevation + 5.6, hub.z + 6.4);
        } else {
          const zone = dataRef.current.zones.find((z) => z.id === entity.id);
          if (!zone) return;
          tempDesiredTarget.set(zone.x, zone.elevation + 0.55, zone.z);
          tempDesiredPos.set(zone.x + 4.8, zone.elevation + 5.1, zone.z + 5.9);
        }
        focusGoalTarget = tempDesiredTarget.clone();
        focusGoalPos = tempDesiredPos.clone();
        scheduleRender();
      };

      const syncSelection = (nextSel: SelectedEntity, focusCamera: boolean) => {
        applyVisualHighlight(nextSel, hoveredEntity.value);
        if (focusCamera && nextSel) {
          focusOnEntity(nextSel);
        } else {
          scheduleRender();
        }
      };

      const resetView = () => {
        focusGoalPos = DEFAULT_CAM_POS.clone();
        focusGoalTarget = DEFAULT_CAM_TARGET.clone();
        scheduleRender();
      };

      apiRef.current = { rebuildData, syncSelection, resetView };

      // Build initial geometry immediately
      rebuildData(dataRef.current);

      const handleControlsChange = () => {
        scheduleRender();
      };
      const handleControlsStart = () => {
        // User takes direct camera control; cancel any scripted focus glide
        focusGoalPos = null;
        focusGoalTarget = null;
      };
      controls.addEventListener('change', handleControlsChange);
      controls.addEventListener('start', handleControlsStart);

      const domEl = renderer.domElement;

      const pickAtEvent = (ev: PointerEvent): SelectedEntity => {
        const rect = domEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(dynamicRefs.pickables, false);
        if (hits.length === 0) return null;
        const meta = hits[0].object.userData as {
          entityKind?: 'hub' | 'zone';
          entityId?: string;
        };
        if (!meta.entityKind || !meta.entityId) return null;
        return { kind: meta.entityKind, id: meta.entityId };
      };

      const handlePointerDown = (ev: PointerEvent) => {
        pointerDownX = ev.clientX;
        pointerDownY = ev.clientY;
      };

      const handlePointerUp = (ev: PointerEvent) => {
        const travel = Math.hypot(
          ev.clientX - pointerDownX,
          ev.clientY - pointerDownY,
        );
        if (travel > 6) return; // Ignore orbit drags
        const hit = pickAtEvent(ev);
        onSelectRef.current(hit);
      };

      const handlePointerMove = (ev: PointerEvent) => {
        const now = performance.now();
        if (now - lastHoverCheckMs < 40) return;
        lastHoverCheckMs = now;

        const hit = pickAtEvent(ev);
        const prev = hoveredEntity.value;
        const changed =
          hit?.kind !== prev?.kind || hit?.id !== prev?.id;

        if (changed) {
          hoveredEntity.value = hit;
          domEl.style.cursor = hit ? 'pointer' : 'grab';
          applyVisualHighlight(selectedRef.current, hit);
          scheduleRender();
        }

        if (!hit) {
          setTooltip(null);
          return;
        }

        const rect = domEl.getBoundingClientRect();
        const x = Math.min(rect.width - 180, Math.max(12, ev.clientX - rect.left + 14));
        const y = Math.min(rect.height - 72, Math.max(12, ev.clientY - rect.top - 12));

        if (hit.kind === 'hub') {
          const hub = dataRef.current.hubs.find((h) => h.id === hit.id);
          if (!hub) return;
          setTooltip({
            entity: hit,
            x,
            y,
            title: `${hub.center.code} · ${hub.center.name}`,
            meta: `${hub.assignedZoneCount} linked ${hub.assignedZoneCount === 1 ? 'zone' : 'zones'} · ${formatCompact(hub.totalAllocatedUnits)} planned units`,
            accent: '#2dd4bf',
          });
        } else {
          const zone = dataRef.current.zones.find((z) => z.id === hit.id);
          if (!zone) return;
          const pct = zone.allocation?.overallFulfillmentPct ?? 0;
          setTooltip({
            entity: hit,
            x,
            y,
            title: zone.location.name,
            meta: `${zone.location.severity} · ${formatPct(pct)} planned fulfillment`,
            accent: CORRIDOR_SEVERITY_HEX[zone.location.severity],
          });
        }
      };

      const handlePointerLeave = () => {
        if (hoveredEntity.value !== null) {
          hoveredEntity.value = null;
          applyVisualHighlight(selectedRef.current, null);
          scheduleRender();
        }
        setTooltip(null);
      };

      const handleContextLost = (ev: Event) => {
        ev.preventDefault();
        contextLost = true;
        setTooltip(null);
        // Wait briefly for driver recovery; fall back gracefully to 2D if unrecoverable
        if (contextLostTimerId === null) {
          contextLostTimerId = window.setTimeout(() => {
            contextLostTimerId = null;
            if (contextLost && !disposed) {
              onFailureRef.current('WebGL context lost — switched to 2D view');
            }
          }, 1800);
        }
      };

      const handleContextRestored = () => {
        if (contextLostTimerId !== null) {
          window.clearTimeout(contextLostTimerId);
          contextLostTimerId = null;
        }
        contextLost = false;
        scheduleRender();
      };

      domEl.style.cursor = 'grab';
      domEl.addEventListener('pointerdown', handlePointerDown);
      domEl.addEventListener('pointerup', handlePointerUp);
      domEl.addEventListener('pointermove', handlePointerMove);
      domEl.addEventListener('pointerleave', handlePointerLeave);
      domEl.addEventListener('webglcontextlost', handleContextLost, false);
      domEl.addEventListener('webglcontextrestored', handleContextRestored, false);

      resizeObserver = new ResizeObserver((entries) => {
        if (disposed || !renderer) return;
        const entry = entries[0];
        if (!entry) return;
        const nextW = Math.max(1, Math.floor(entry.contentRect.width));
        const nextH = Math.max(1, Math.floor(entry.contentRect.height));
        camera.aspect = nextW / nextH;
        camera.updateProjectionMatrix();
        renderer.setSize(nextW, nextH);
        scheduleRender();
      });
      resizeObserver.observe(container);

      scheduleRender();

      return () => {
        disposed = true;
        apiRef.current = null;
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        if (softwareTimerId !== null) window.clearTimeout(softwareTimerId);
        if (contextLostTimerId !== null) window.clearTimeout(contextLostTimerId);
        resizeObserver?.disconnect();
        reducedMotionQuery?.removeEventListener?.('change', handleMotionChange);
        controls?.removeEventListener('change', handleControlsChange);
        controls?.removeEventListener('start', handleControlsStart);
        domEl.removeEventListener('pointerdown', handlePointerDown);
        domEl.removeEventListener('pointerup', handlePointerUp);
        domEl.removeEventListener('pointermove', handlePointerMove);
        domEl.removeEventListener('pointerleave', handlePointerLeave);
        domEl.removeEventListener('webglcontextlost', handleContextLost, false);
        domEl.removeEventListener('webglcontextrestored', handleContextRestored, false);

        disposeObjectTree(scene);
        terrainTexture?.dispose();
        envRT?.dispose();
        pmrem?.dispose();
        controls?.dispose();
        renderer?.dispose();
      };
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `3D view unavailable (${err.message.slice(0, 60)})`
          : 'WebGL initialization failed';
      onFailureRef.current(msg);
      return () => {
        disposed = true;
        apiRef.current = null;
        reducedMotionQuery?.removeEventListener?.('change', handleMotionChange);
        resizeObserver?.disconnect();
        terrainTexture?.dispose();
        envRT?.dispose();
        pmrem?.dispose();
        controls?.dispose();
        renderer?.dispose();
      };
    }
  }, []);

  return (
    <div className="relative w-full h-full bg-[#060d18] overflow-hidden select-none">
      {/* Isolated WebGL canvas mount — NO backdrop-filter layered directly over this canvas */}
      <div ref={mountRef} className="w-full h-full touch-none" />

      {/* Lightweight solid hover tooltip (no backdrop-filter over WebGL) */}
      {tooltip && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-20 max-w-[240px] rounded-lg px-3 py-2 border border-slate-700/80 bg-[#080f1d]/95 shadow-xl"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="flex items-center gap-2">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: tooltip.accent }}
            />
            <p className="text-xs font-semibold text-slate-50 truncate">
              {tooltip.title}
            </p>
          </div>
          <p className="text-[11px] text-slate-300 mt-0.5 tabular-nums">
            {tooltip.meta}
          </p>
        </div>
      )}

      {/* Top-right compact Reset Camera control (solid surface, zero backdrop-filter) */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        <button
          type="button"
          onClick={() => apiRef.current?.resetView()}
          className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-[#080f1d]/92 text-xs font-medium text-slate-200 hover:text-white hover:border-sky-400/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Reset view
        </button>
      </div>

      {/* Bottom solid legend bar inside viewport (no backdrop-filter over WebGL) */}
      <div className="absolute bottom-0 inset-x-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2 border-t border-slate-800/90 bg-[#060c18]/92 text-[11px] text-slate-300">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 border border-teal-400 bg-slate-900" aria-hidden="true" />
            Hub Tower
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-0.5 rounded bg-teal-400" aria-hidden="true" />
            Planned Full
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 border-t-2 border-dashed border-sky-400" aria-hidden="true" />
            Planned Partial
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 border-t-2 border-dotted border-slate-400" aria-hidden="true" />
            Unserved
          </span>
        </div>
        <span className="text-slate-400">
          Drag to orbit · Scroll to zoom · Stylized relief · Planned allocation only
        </span>
      </div>
    </div>
  );
}
