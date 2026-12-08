import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BallState,
  CameraMode,
  ClubId,
  CourseData,
  CourseEditorTool,
  OmniUserPlayer,
  SwingParameters,
  WeatherPreset,
  WindState,
} from '../types/golf';
import { getClubById } from '../engine/clubs';
import {
  CODE_TO_SURFACE,
  sampleSurfaceType,
  sampleTerrainHeight,
  sampleTerrainNormal,
  SURFACE_TO_CODE,
  WEATHER_PRESETS,
} from '../engine/courses';
import {
  createBoulderGroup,
  createBridgeGroup,
  createFlagstickGroup,
  createGolfClubGroup,
  createOakTreeGroup,
  createPineTreeGroup,
  createTeeMarkersGroup,
} from '../engine/models';
import { generateAimArcPreview } from '../engine/physics';
import {
  createContactShadowTexture,
  createCourseAlbedoTexture,
  createGolfBallNormalMap,
  createTerrainDetailNormalMap,
  createWaterNormalMap,
} from '../engine/textures';

export interface ActiveSwingAnim {
  active: boolean;
  elapsed: number;
  duration: number;
  powerPct: number;
  impactFired: boolean;
  onImpact: () => void;
}

interface GolfViewportProps {
  course: CourseData;
  ballRef: React.MutableRefObject<BallState>;
  swingParams: SwingParameters;
  weather: WeatherPreset;
  wind: WindState;
  cameraMode: CameraMode;
  showGreenGrid: boolean;
  isEditorMode: boolean;
  editorTool: CourseEditorTool;
  editorBrushRadius: number;
  editorBrushStrength: number;
  onCourseMutate?: (updated: CourseData) => void;
  onAimChange?: (newAzimuthRad: number) => void;
  swingAnimRef: React.MutableRefObject<ActiveSwingAnim | null>;
  omniPlayers?: OmniUserPlayer[];
  localPlayerId?: string;
  onBallPositionTick?: (ball: BallState) => void;
  onTriggerSwing?: () => void;
}

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();
const _targetLookAt = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export const GolfViewport: React.FC<GolfViewportProps> = ({
  course,
  ballRef,
  swingParams,
  weather,
  wind,
  cameraMode,
  showGreenGrid,
  isEditorMode,
  editorTool,
  editorBrushRadius,
  editorBrushStrength,
  onCourseMutate,
  onAimChange,
  swingAnimRef,
  omniPlayers = [],
  localPlayerId,
  onBallPositionTick,
  onTriggerSwing,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);

  // Mutable refs so React prop updates never recreate the WebGL context
  const propsRef = useRef({
    course,
    swingParams,
    weather,
    wind,
    cameraMode,
    showGreenGrid,
    isEditorMode,
    editorTool,
    editorBrushRadius,
    editorBrushStrength,
    onCourseMutate,
    onAimChange,
    omniPlayers,
    localPlayerId,
    onBallPositionTick,
    onTriggerSwing,
  });

  propsRef.current = {
    course,
    swingParams,
    weather,
    wind,
    cameraMode,
    showGreenGrid,
    isEditorMode,
    editorTool,
    editorBrushRadius,
    editorBrushStrength,
    onCourseMutate,
    onAimChange,
    omniPlayers,
    localPlayerId,
    onBallPositionTick,
    onTriggerSwing,
  };

  // Scene object refs for reactive rebuilds without tearing down renderer
  const sceneSyncRef = useRef<{
    rebuildTerrainMesh: (c: CourseData, wet: number) => void;
    rebuildObstacles: (c: CourseData) => void;
    rebuildGreenGrid: (c: CourseData) => void;
    rebuildClubMesh: (clubId: ClubId) => void;
    applyWeatherVisuals: (w: WeatherPreset) => void;
    syncOmniMarkers: (players: OmniUserPlayer[], localId?: string) => void;
  } | null>(null);

  // Mount Three.js once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      48,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      2200,
    );

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 1.2;
    controls.maxDistance = 420;

    // Atmospheric Sky Dome Shader
    const skyUniforms = {
      uTopColor: { value: new THREE.Color('#1d4c82') },
      uHorizonColor: { value: new THREE.Color('#f0b67d') },
      uSunDir: { value: new THREE.Vector3(0.4, 0.35, -0.7).normalize() },
      uSunColor: { value: new THREE.Color('#ffe3b3') },
    };
    const skyGeo = new THREE.SphereGeometry(1500, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPos;
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(uHorizonColor, uTopColor, pow(h, 0.52));
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          col += uSunColor * pow(sunDot, 220.0) * 1.4;
          col += uSunColor * pow(sunDot, 14.0) * 0.25;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyMesh);

    // Horizon Fog
    const fog = new THREE.FogExp2(0xd9b58f, 0.0012);
    scene.fog = fog;

    // Three-Point / Outdoor Daylight Rig
    const hemiLight = new THREE.HemisphereLight(0x9ec5e8, 0x3b4d2b, 0.72);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffe3b3, 2.6);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 5;
    sunLight.shadow.camera.far = 360;
    const d = 75;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.025;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.42);
    rimLight.position.set(-80, 45, 90);
    scene.add(rimLight);

    // Distant Natural Horizon Skirt Terrain (prevents floating box in void)
    const outerGeo = new THREE.PlaneGeometry(2400, 2400, 64, 64);
    outerGeo.rotateX(-Math.PI / 2);
    const oPos = outerGeo.attributes.position;
    for (let i = 0; i < oPos.count; i++) {
      const ox = oPos.getX(i);
      const oz = oPos.getZ(i);
      const dist = Math.max(Math.abs(ox), Math.abs(oz));
      if (dist > 250) {
        const ridge =
          Math.sin(ox * 0.012) * Math.cos(oz * 0.012) * 18 +
          Math.sin(ox * 0.027 + 1.4) * 8 +
          Math.min(48, (dist - 250) * 0.075);
        oPos.setY(i, ridge - 3.5);
      } else {
        oPos.setY(i, -4.5);
      }
    }
    outerGeo.computeVertexNormals();
    const outerMat = new THREE.MeshStandardMaterial({
      color: 0x2a4526,
      roughness: 0.94,
      metalness: 0.02,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.receiveShadow = true;
    scene.add(outerMesh);

    // Procedural shared textures
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const terrainDetailNormal = createTerrainDetailNormalMap(maxAniso);
    const waterNormalMap = createWaterNormalMap();
    const ballNormalMap = createGolfBallNormalMap();
    const contactShadowTex = createContactShadowTexture();

    // Animated Water Plane
    const waterGeo = new THREE.PlaneGeometry(540, 540, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: 0x164c62,
      roughness: 0.1,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      normalMap: waterNormalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      transparent: true,
      opacity: 0.92,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = -1.6;
    waterMesh.receiveShadow = true;
    scene.add(waterMesh);

    // Main Playable Terrain Mesh
    let terrainMesh: THREE.Mesh | null = null;
    let terrainAlbedoTex: THREE.CanvasTexture | null = null;
    const terrainMat = new THREE.MeshStandardMaterial({
      roughness: 0.86,
      metalness: 0.02,
      normalMap: terrainDetailNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
    });

    // Instanced 3D Swaying Grass Blades
    const grassUniforms = {
      uTime: { value: 0 },
      uWindStrength: { value: 0.25 },
      uWindDir: { value: new THREE.Vector2(0, -1) },
    };
    const grassBladeGeo = new THREE.ConeGeometry(0.032, 0.26, 3);
    grassBladeGeo.translate(0, 0.13, 0);
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.02,
    });
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = grassUniforms.uTime;
      shader.uniforms.uWindStrength = grassUniforms.uWindStrength;
      shader.uniforms.uWindDir = grassUniforms.uWindDir;
      shader.vertexShader =
        `
        uniform float uTime;
        uniform float uWindStrength;
        uniform vec2 uWindDir;
        ` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float hFrac = clamp(position.y / 0.26, 0.0, 1.0);
        vec4 wPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float wave = sin(uTime * 2.4 + wPos.x * 0.35 + wPos.z * 0.35) * 0.5 + 0.5;
        transformed.x += uWindDir.x * uWindStrength * (0.25 + wave * 0.75) * hFrac * hFrac * 0.24;
        transformed.z += uWindDir.y * uWindStrength * (0.25 + wave * 0.75) * hFrac * hFrac * 0.24;
        `,
      );
    };
    const GRASS_COUNT = 6500;
    const grassInstanced = new THREE.InstancedMesh(grassBladeGeo, grassMat, GRASS_COUNT);
    grassInstanced.receiveShadow = true;
    grassInstanced.frustumCulled = false;
    scene.add(grassInstanced);

    const populateGrass = (c: CourseData) => {
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      let placed = 0;
      let attempts = 0;
      while (placed < GRASS_COUNT && attempts < GRASS_COUNT * 4) {
        attempts++;
        // Concentrate grass along fairway/rough corridor around tee-to-pin line
        const t = Math.random();
        const cx = c.tee.x + (c.pin.x - c.tee.x) * t + (Math.random() - 0.5) * 95;
        const cz = c.tee.z + (c.pin.z - c.tee.z) * t + (Math.random() - 0.5) * 95;
        const surf = sampleSurfaceType(c, cx, cz);
        if (surf === 'water' || surf === 'bunker' || surf === 'green') continue;

        const y = sampleTerrainHeight(c, cx, cz);
        dummy.position.set(cx, y - 0.02, cz);
        dummy.rotation.y = Math.random() * Math.PI * 2;
        const hScale =
          surf === 'deep_rough'
            ? 1.2 + Math.random() * 0.8
            : surf === 'rough'
              ? 0.75 + Math.random() * 0.45
              : 0.38 + Math.random() * 0.2;
        dummy.scale.set(0.8 + Math.random() * 0.5, hScale, 0.8 + Math.random() * 0.5);
        dummy.updateMatrix();
        grassInstanced.setMatrixAt(placed, dummy.matrix);

        if (surf === 'fairway' || surf === 'tee') {
          color.setRGB(0.24 + Math.random() * 0.06, 0.48 + Math.random() * 0.08, 0.18);
        } else if (surf === 'rough') {
          color.setRGB(0.19 + Math.random() * 0.06, 0.37 + Math.random() * 0.08, 0.14);
        } else {
          color.setRGB(0.14 + Math.random() * 0.06, 0.27 + Math.random() * 0.07, 0.11);
        }
        grassInstanced.setColorAt(placed, color);
        placed++;
      }
      grassInstanced.count = placed;
      grassInstanced.instanceMatrix.needsUpdate = true;
      if (grassInstanced.instanceColor) grassInstanced.instanceColor.needsUpdate = true;
      grassInstanced.computeBoundingSphere();
    };

    const rebuildTerrainMesh = (c: CourseData, wetness: number) => {
      const segs = c.gridSize - 1;
      if (!terrainMesh) {
        const geo = new THREE.PlaneGeometry(c.worldSize, c.worldSize, segs, segs);
        geo.rotateX(-Math.PI / 2);
        terrainMesh = new THREE.Mesh(geo, terrainMat);
        terrainMesh.receiveShadow = true;
        terrainMesh.layers.enable(1); // Raycast layer for course editor
        scene.add(terrainMesh);
      }

      const pos = terrainMesh.geometry.attributes.position;
      for (let iz = 0; iz < c.gridSize; iz++) {
        for (let ix = 0; ix < c.gridSize; ix++) {
          const idx = iz * c.gridSize + ix;
          pos.setY(idx, c.heights[idx]);
        }
      }
      pos.needsUpdate = true;
      terrainMesh.geometry.computeVertexNormals();
      terrainMesh.geometry.computeBoundingBox();
      terrainMesh.geometry.computeBoundingSphere();

      if (terrainAlbedoTex) terrainAlbedoTex.dispose();
      terrainAlbedoTex = createCourseAlbedoTexture(c, maxAniso, wetness);
      terrainMat.map = terrainAlbedoTex;
      terrainMat.roughness = 0.88 - wetness * 0.35;
      terrainMat.needsUpdate = true;

      populateGrass(c);
    };

    // Obstacles, Tee Markers & Flagstick Group
    const obstaclesGroup = new THREE.Group();
    scene.add(obstaclesGroup);
    let activeFlagMesh: THREE.Mesh | null = null;

    const rebuildObstacles = (c: CourseData) => {
      while (obstaclesGroup.children.length > 0) {
        const child = obstaclesGroup.children[0];
        obstaclesGroup.remove(child);
      }

      // Tee markers
      const teeGrp = createTeeMarkersGroup();
      const teeY = sampleTerrainHeight(c, c.tee.x, c.tee.z);
      teeGrp.position.set(c.tee.x, teeY, c.tee.z);
      const aimToPin = Math.atan2(c.pin.x - c.tee.x, -(c.pin.z - c.tee.z));
      teeGrp.rotation.y = -aimToPin;
      obstaclesGroup.add(teeGrp);

      // Flagstick + Cup
      const { group: flagGrp, flagMesh } = createFlagstickGroup();
      const pinY = sampleTerrainHeight(c, c.pin.x, c.pin.z);
      flagGrp.position.set(c.pin.x, pinY, c.pin.z);
      obstaclesGroup.add(flagGrp);
      activeFlagMesh = flagMesh;

      // Course obstacles
      for (const obs of c.obstacles) {
        const oy = sampleTerrainHeight(c, obs.x, obs.z);
        let mesh: THREE.Group;
        if (obs.type === 'pine') {
          mesh = createPineTreeGroup(obs.scale);
        } else if (obs.type === 'oak') {
          mesh = createOakTreeGroup(obs.scale);
        } else if (obs.type === 'bridge') {
          mesh = createBridgeGroup(obs.scale);
        } else {
          mesh = createBoulderGroup(obs.scale);
        }
        mesh.position.set(obs.x, oy, obs.z);
        mesh.rotation.y = obs.rotation;
        mesh.userData.obstacleId = obs.id;
        obstaclesGroup.add(mesh);
      }
    };

    // Green Slope / Contour Grid Overlay
    const greenGridGroup = new THREE.Group();
    scene.add(greenGridGroup);

    const rebuildGreenGrid = (c: CourseData) => {
      while (greenGridGroup.children.length > 0) {
        const child = greenGridGroup.children[0] as THREE.Mesh;
        child.geometry?.dispose();
        greenGridGroup.remove(child);
      }

      const stepM = 1.6;
      const radius = 20;
      const points: number[] = [];
      const colors: number[] = [];

      for (let dz = -radius; dz <= radius; dz += stepM) {
        for (let dx = -radius; dx <= radius; dx += stepM) {
          const wx = c.pin.x + dx;
          const wz = c.pin.z + dz;
          const surf = sampleSurfaceType(c, wx, wz);
          if (surf !== 'green') continue;
          const wy = sampleTerrainHeight(c, wx, wz) + 0.045;
          const norm = sampleTerrainNormal(c, wx, wz);
          const slopeMag = Math.hypot(norm.nx, norm.nz);

          // Tiny slope arrow / cross tick showing break direction
          const col = new THREE.Color().setHSL(
            THREE.MathUtils.clamp(0.35 - slopeMag * 3.5, 0.0, 0.35),
            0.9,
            0.55,
          );
          const ax = wx + norm.nx * 1.1;
          const az = wz + norm.nz * 1.1;
          const ay = sampleTerrainHeight(c, ax, az) + 0.045;

          points.push(wx, wy, wz, ax, ay, az);
          colors.push(col.r, col.g, col.b, col.r, col.g, col.b);
        }
      }

      if (points.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const mat = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.85,
        });
        const lines = new THREE.LineSegments(geo, mat);
        greenGridGroup.add(lines);
      }
    };

    // Golf Ball + Tee Peg + Grounded Contact Shadow
    const ballMat = new THREE.MeshPhysicalMaterial({
      color: 0xfafafa,
      roughness: 0.24,
      metalness: 0.02,
      clearcoat: 0.9,
      clearcoatRoughness: 0.15,
      normalMap: ballNormalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
    });
    const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(0.068, 24, 24), ballMat);
    ballMesh.castShadow = true;
    scene.add(ballMesh);

    const teePeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.006, 0.09, 10),
      new THREE.MeshStandardMaterial({ color: 0xe6d5b8, roughness: 0.6 }),
    );
    scene.add(teePeg);

    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.45, 0.45),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.6,
      }),
    );
    contactShadow.rotation.x = -Math.PI / 2;
    scene.add(contactShadow);

    // Shot Tracer Line + Aim Arc Line
    const tracerMaxPts = 240;
    const tracerGeo = new THREE.BufferGeometry();
    tracerGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(tracerMaxPts * 3), 3),
    );
    tracerGeo.setDrawRange(0, 0);
    const tracerLine = new THREE.Line(
      tracerGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 }),
    );
    tracerLine.frustumCulled = false;
    scene.add(tracerLine);

    const aimGeo = new THREE.BufferGeometry();
    aimGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(32 * 3), 3));
    aimGeo.setDrawRange(0, 0);
    const aimLine = new THREE.Line(
      aimGeo,
      new THREE.LineDashedMaterial({
        color: 0x00f3ff,
        dashSize: 0.8,
        gapSize: 0.3,
        transparent: true,
        opacity: 0.98,
      }),
    );
    aimLine.frustumCulled = false;
    scene.add(aimLine);

    const landingRingGeo = new THREE.RingGeometry(0.35, 0.5, 32);
    landingRingGeo.rotateX(-Math.PI / 2);
    const landingRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f3ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    });
    const landingRing = new THREE.Mesh(landingRingGeo, landingRingMat);
    landingRing.visible = false;
    scene.add(landingRing);

    // Active 3D Golf Club Holder
    const clubAnchor = new THREE.Group();
    scene.add(clubAnchor);
    let currentClubMesh: THREE.Group | null = null;
    const rebuildClubMesh = (clubId: ClubId) => {
      if (currentClubMesh) {
        clubAnchor.remove(currentClubMesh);
      }
      const spec = getClubById(clubId);
      currentClubMesh = createGolfClubGroup(spec.headStyle);
      clubAnchor.add(currentClubMesh);
    };

    // OmniUser Remote Player Ball Markers
    const omniMarkersGroup = new THREE.Group();
    scene.add(omniMarkersGroup);
    const syncOmniMarkers = (players: OmniUserPlayer[], localId?: string) => {
      while (omniMarkersGroup.children.length > 0) {
        omniMarkersGroup.remove(omniMarkersGroup.children[0]);
      }
      for (const p of players) {
        if (p.id === localId) continue;
        const grp = new THREE.Group();
        const ball = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 16, 16),
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(p.color),
            roughness: 0.25,
            emissive: new THREE.Color(p.color),
            emissiveIntensity: 0.22,
          }),
        );
        ball.position.y = 0.08;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.18, 0.26, 20),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(p.color),
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
          }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.03;
        grp.add(ball, ring);
        grp.position.set(p.ballPos.x, p.ballPos.y, p.ballPos.z);
        omniMarkersGroup.add(grp);
      }
    };

    // Rain / Pollen Atmosphere Particles
    const PARTICLE_COUNT = 1200;
    const particleGeo = new THREE.BufferGeometry();
    const particlePos = new Float32Array(PARTICLE_COUNT * 3);
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particlePos[i * 3] = (Math.random() - 0.5) * 100;
      particlePos[i * 3 + 1] = Math.random() * 45;
      particlePos[i * 3 + 2] = (Math.random() - 0.5) * 100;
    }
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePos, 3));
    const particleMat = new THREE.PointsMaterial({
      color: 0xdbeafe,
      size: 0.14,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    particles.frustumCulled = false;
    scene.add(particles);

    // Editor 3D Brush Ring Cursor
    const brushCursor = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1.0, 36),
      new THREE.MeshBasicMaterial({
        color: 0x10b981,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      }),
    );
    brushCursor.rotation.x = -Math.PI / 2;
    brushCursor.visible = false;
    scene.add(brushCursor);

    const applyWeatherVisuals = (wId: WeatherPreset) => {
      const wp = WEATHER_PRESETS[wId];
      skyUniforms.uTopColor.value.set(wp.skyTopColor);
      skyUniforms.uHorizonColor.value.set(wp.skyHorizonColor);
      skyUniforms.uSunColor.value.set(wp.sunColor);

      const elev = THREE.MathUtils.degToRad(wp.sunElevationDeg);
      const azim = THREE.MathUtils.degToRad(wp.sunAzimuthDeg);
      skyUniforms.uSunDir.value
        .set(
          Math.cos(elev) * Math.sin(azim),
          Math.sin(elev),
          Math.cos(elev) * Math.cos(azim),
        )
        .normalize();

      sunLight.color.set(wp.sunColor);
      sunLight.intensity = wp.sunIntensity;
      fog.color.set(wp.fogColor);
      fog.density = wp.fogDensity;

      if (wp.rainIntensity > 0.2) {
        particleMat.color.set(0xcbd5e1);
        particleMat.size = 0.22;
        particleMat.opacity = 0.65;
      } else {
        particleMat.color.set(0xfef3c7);
        particleMat.size = 0.08;
        particleMat.opacity = 0.28;
      }
    };

    sceneSyncRef.current = {
      rebuildTerrainMesh,
      rebuildObstacles,
      rebuildGreenGrid,
      rebuildClubMesh,
      applyWeatherVisuals,
      syncOmniMarkers,
    };

    // Initial scene population
    const initWet = WEATHER_PRESETS[propsRef.current.weather].turfWetness;
    rebuildTerrainMesh(propsRef.current.course, initWet);
    rebuildObstacles(propsRef.current.course);
    rebuildGreenGrid(propsRef.current.course);
    rebuildClubMesh(propsRef.current.swingParams.clubId);
    applyWeatherVisuals(propsRef.current.weather);

    // Pre-warm shaders on hardware WebGL
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Raycasting for aiming & Course Editor sculpting
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let isPointerDown = false;
    let isDraggingAim = false;
    let lastPointerX = 0;

    const applyEditorBrushAt = (hitX: number, hitZ: number) => {
      const p = propsRef.current;
      if (!p.isEditorMode || !p.onCourseMutate) return;
      const c = p.course;
      const half = c.worldSize / 2;
      const n = c.gridSize;
      const step = c.worldSize / (n - 1);
      const rad = p.editorBrushRadius;
      const strength = p.editorBrushStrength;

      if (p.editorTool === 'set_tee') {
        const updated = { ...c, tee: { x: Number(hitX.toFixed(1)), z: Number(hitZ.toFixed(1)) } };
        p.onCourseMutate(updated);
        return;
      }
      if (p.editorTool === 'set_pin') {
        const updated = { ...c, pin: { x: Number(hitX.toFixed(1)), z: Number(hitZ.toFixed(1)) } };
        p.onCourseMutate(updated);
        return;
      }
      if (
        p.editorTool === 'place_pine' ||
        p.editorTool === 'place_oak' ||
        p.editorTool === 'place_boulder' ||
        p.editorTool === 'place_bridge'
      ) {
        const obsType = p.editorTool.replace('place_', '') as 'pine' | 'oak' | 'boulder' | 'bridge';
        const newObs = {
          id: `obs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          type: obsType,
          x: Number(hitX.toFixed(2)),
          z: Number(hitZ.toFixed(2)),
          scale: 1.0 + (Math.random() - 0.5) * 0.25,
          rotation: Math.random() * Math.PI * 2,
        };
        p.onCourseMutate({ ...c, obstacles: [...c.obstacles, newObs] });
        return;
      }
      if (p.editorTool === 'erase_obstacle') {
        const filtered = c.obstacles.filter((o) => Math.hypot(o.x - hitX, o.z - hitZ) > rad);
        if (filtered.length !== c.obstacles.length) {
          p.onCourseMutate({ ...c, obstacles: filtered });
        }
        return;
      }

      // Terrain sculpting / surface painting
      const heights = c.heights.slice();
      const surfaces = c.surfaces.slice();
      const centerHeight = sampleTerrainHeight(c, hitX, hitZ);

      let modified = false;
      for (let iz = 0; iz < n; iz++) {
        const wz = -half + iz * step;
        if (Math.abs(wz - hitZ) > rad) continue;
        for (let ix = 0; ix < n; ix++) {
          const wx = -half + ix * step;
          const dist = Math.hypot(wx - hitX, wz - hitZ);
          if (dist > rad) continue;
          const falloff = Math.cos((dist / rad) * (Math.PI / 2));
          const idx = iz * n + ix;
          modified = true;

          if (p.editorTool === 'raise') {
            heights[idx] = Number((heights[idx] + falloff * strength * 0.65).toFixed(3));
          } else if (p.editorTool === 'lower') {
            heights[idx] = Number((heights[idx] - falloff * strength * 0.65).toFixed(3));
          } else if (p.editorTool === 'flatten') {
            heights[idx] = Number(
              THREE.MathUtils.lerp(heights[idx], centerHeight, falloff * 0.35).toFixed(3),
            );
          } else if (p.editorTool === 'smooth') {
            const avg =
              (c.heights[Math.max(0, iz - 1) * n + ix] +
                c.heights[Math.min(n - 1, iz + 1) * n + ix] +
                c.heights[iz * n + Math.max(0, ix - 1)] +
                c.heights[iz * n + Math.min(n - 1, ix + 1)]) /
              4;
            heights[idx] = Number(
              THREE.MathUtils.lerp(heights[idx], avg, falloff * 0.45).toFixed(3),
            );
          } else if (p.editorTool.startsWith('paint_')) {
            const surfName = p.editorTool.replace('paint_', '') as keyof typeof SURFACE_TO_CODE;
            surfaces[idx] = SURFACE_TO_CODE[surfName] ?? 1;
            if (surfName === 'water') {
              heights[idx] = Math.min(heights[idx], -2.1);
            } else if (surfName === 'bunker') {
              heights[idx] = Number((heights[idx] - falloff * 0.18).toFixed(3));
            } else if (heights[idx] < -1.2) {
              heights[idx] = 0.2;
            }
          }
        }
      }

      if (modified) {
        const updated = { ...c, heights, surfaces };
        p.onCourseMutate(updated);
      }
    };

    const raycastTerrain = (clientX: number, clientY: number): THREE.Vector3 | null => {
      if (!terrainMesh) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObject(terrainMesh, false);
      return hits.length > 0 ? hits[0].point : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      isPointerDown = true;
      lastPointerX = e.clientX;
      const p = propsRef.current;
      renderer.domElement.requestPointerLock().catch(() => {});

      if (p.isEditorMode && e.button === 0 && !e.shiftKey) {
        const hit = raycastTerrain(e.clientX, e.clientY);
        if (hit) {
          controls.enabled = false;
          applyEditorBrushAt(hit.x, hit.z);
        }
      } else if (!p.isEditorMode && e.button === 0) {
        isDraggingAim = true;
        p.onTriggerSwing?.();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = propsRef.current;
      if (p.isEditorMode) {
        const hit = raycastTerrain(e.clientX, e.clientY);
        if (hit) {
          brushCursor.visible = true;
          brushCursor.position.set(hit.x, hit.y + 0.12, hit.z);
          brushCursor.scale.setScalar(
            p.editorTool.startsWith('place_') || p.editorTool.startsWith('set_')
              ? 1.5
              : p.editorBrushRadius,
          );
          if (
            isPointerDown &&
            !e.shiftKey &&
            !p.editorTool.startsWith('place_') &&
            !p.editorTool.startsWith('set_')
          ) {
            applyEditorBrushAt(hit.x, hit.z);
          }
        } else {
          brushCursor.visible = false;
        }
        return;
      }

      brushCursor.visible = false;
      const isLocked = document.pointerLockElement === renderer.domElement;
      if ((isLocked || isDraggingAim) && p.onAimChange && !ballRef.current.isMoving) {
        const dx = isLocked ? e.movementX : e.clientX - lastPointerX;
        lastPointerX = e.clientX;
        p.onAimChange(p.swingParams.aimAzimuthRad + dx * 0.0035);
      }
    };

    const onPointerUp = () => {
      isPointerDown = false;
      isDraggingAim = false;
      controls.enabled = propsRef.current.isEditorMode || propsRef.current.cameraMode === 'free';
    };

    const domEl = renderer.domElement;
    domEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // Resize Observer
    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    // Initial Camera Placement
    const b0 = ballRef.current;
    camera.position.set(b0.x, b0.y + 3.2, b0.z + 6.5);
    controls.target.set(propsRef.current.course.pin.x, 1, propsRef.current.course.pin.z);

    // Main Render & Animation Loop
    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.05);
      const elapsed = clock.elapsedTime;
      const p = propsRef.current;
      const ball = ballRef.current;
      const wp = WEATHER_PRESETS[p.weather];

      // Animate water & grass wind shaders
      waterNormalMap.offset.x = elapsed * 0.028;
      waterNormalMap.offset.y = elapsed * 0.019;
      grassUniforms.uTime.value = elapsed;
      grassUniforms.uWindStrength.value = THREE.MathUtils.clamp(p.wind.speedMph / 24, 0.06, 1.4);
      const wRad = THREE.MathUtils.degToRad(p.wind.directionDeg);
      grassUniforms.uWindDir.value.set(Math.sin(wRad), -Math.cos(wRad));

      // Animate flag pennant in wind
      if (activeFlagMesh) {
        const fPos = activeFlagMesh.geometry.attributes.position;
        const windAmp = THREE.MathUtils.clamp(p.wind.speedMph / 18, 0.15, 1.25);
        activeFlagMesh.rotation.y = Math.atan2(Math.sin(wRad), -Math.cos(wRad)) - Math.PI / 2;
        for (let i = 0; i < fPos.count; i++) {
          const x = fPos.getX(i);
          const wave = Math.sin(elapsed * (6 + windAmp * 5) - x * 9) * 0.09 * windAmp * (x / 0.62);
          fPos.setZ(i, wave);
        }
        fPos.needsUpdate = true;
      }

      // Animate rain/pollen particles around camera
      const pAttr = particleGeo.attributes.position as THREE.BufferAttribute;
      const isRain = wp.rainIntensity > 0.2;
      const fallRate = isRain ? 26 : 0.75;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        let px = pAttr.getX(i) + Math.sin(wRad) * p.wind.speedMph * 0.02 * delta;
        let py = pAttr.getY(i) - fallRate * delta;
        let pz = pAttr.getZ(i) - Math.cos(wRad) * p.wind.speedMph * 0.02 * delta;
        if (py < 0) py = 45;
        if (px > 50) px -= 100;
        if (px < -50) px += 100;
        if (pz > 50) pz -= 100;
        if (pz < -50) pz += 100;
        pAttr.setXYZ(i, px, py, pz);
      }
      pAttr.needsUpdate = true;
      particles.position.set(ball.x, 0, ball.z);

      // Update ball mesh & grounded shadow
      const groundY = sampleTerrainHeight(p.course, ball.x, ball.z);
      const activeClubSpec = getClubById(p.swingParams.clubId);
      const isDriver = activeClubSpec.headStyle === 'driver';
      const isOnTee = !ball.isMoving && ball.lie === 'tee' && isDriver;
      const teeOffset = isOnTee ? 0.055 : 0;
      ballMesh.position.set(ball.x, ball.y + 0.068 + teeOffset, ball.z);
      if (ball.isMoving) {
        ballMesh.rotation.x -= (ball.vz * delta) / 0.068;
        ballMesh.rotation.z += (ball.vx * delta) / 0.068;
      }

      teePeg.visible = isOnTee;
      teePeg.position.set(ball.x, groundY + 0.04, ball.z);

      contactShadow.position.set(ball.x, groundY + 0.02, ball.z);
      const heightFade = Math.max(0.08, 1 - Math.max(0, ball.y - groundY) / 14);
      (contactShadow.material as THREE.MeshBasicMaterial).opacity = 0.55 * heightFade;
      contactShadow.scale.setScalar(1 + Math.max(0, ball.y - groundY) * 0.14);

      // Update shot tracer ribbon
      const trailCount = Math.min(tracerMaxPts, ball.trail.length);
      if (trailCount > 1) {
        const tAttr = tracerGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < trailCount; i++) {
          const pt = ball.trail[i];
          tAttr.setXYZ(i, pt.x, pt.y + 0.07, pt.z);
        }
        tAttr.needsUpdate = true;
        tracerGeo.setDrawRange(0, trailCount);
      } else {
        tracerGeo.setDrawRange(0, 0);
      }

      // Aim preview arc when stationary and not in editor
      if (!ball.isMoving && !p.isEditorMode && !ball.inCup) {
        const arcPts = generateAimArcPreview(
          { x: ball.x, y: ball.y + 0.07, z: ball.z },
          p.swingParams,
          ball.lie,
          p.weather,
          p.course,
        );
        const aAttr = aimGeo.attributes.position as THREE.BufferAttribute;
        const count = Math.min(32, arcPts.length);
        for (let i = 0; i < count; i++) {
          aAttr.setXYZ(i, arcPts[i].x, arcPts[i].y, arcPts[i].z);
        }
        aAttr.needsUpdate = true;
        aimGeo.setDrawRange(0, count);
        aimLine.computeLineDistances();
        aimLine.visible = true;

        if (count > 0) {
          const lastPt = arcPts[count - 1];
          const landH = sampleTerrainHeight(p.course, lastPt.x, lastPt.z);
          landingRing.position.set(lastPt.x, landH + 0.05, lastPt.z);
          landingRing.visible = true;
        } else {
          landingRing.visible = false;
        }
      } else {
        aimLine.visible = false;
        landingRing.visible = false;
      }

      // 3D Club address & swing kinematics
      const anim = swingAnimRef.current;
      const aimSin = Math.sin(p.swingParams.aimAzimuthRad);
      const aimCos = Math.cos(p.swingParams.aimAzimuthRad);
      if (!ball.isMoving && !p.isEditorMode && !ball.inCup) {
        clubAnchor.visible = true;
        // Position grip above & right of ball (right-handed golfer stance)
        const sideOffset = -0.32;
        const gripX = ball.x - aimCos * sideOffset - aimSin * 0.06;
        const gripZ = ball.z - aimSin * sideOffset + aimCos * 0.06;
        const clubLen = isDriver ? 1.12 : p.swingParams.clubId === 'PT' ? 0.88 : 0.96;
        clubAnchor.position.set(gripX, ball.y + clubLen * 0.86, gripZ);
        clubAnchor.rotation.set(0, -p.swingParams.aimAzimuthRad, 0);

        if (anim && anim.active) {
          anim.elapsed += delta;
          const t = anim.elapsed / anim.duration;
          // Phase 1 (0..0.48): Backswing, Phase 2 (0.48..0.62): Downswing to impact, Phase 3 (0.62..1.0): Follow-through
          let swingAngle = 0;
          if (t < 0.48) {
            const pBack = t / 0.48;
            swingAngle = -THREE.MathUtils.smoothstep(pBack, 0, 1) * (p.swingParams.clubId === 'PT' ? 0.55 : 2.15) * (0.45 + 0.55 * anim.powerPct);
          } else if (t < 0.62) {
            const pDown = (t - 0.48) / 0.14;
            const maxBack = -(p.swingParams.clubId === 'PT' ? 0.55 : 2.15) * (0.45 + 0.55 * anim.powerPct);
            swingAngle = THREE.MathUtils.lerp(maxBack, 0.15, pDown * pDown);
          } else {
            if (!anim.impactFired) {
              anim.impactFired = true;
              anim.onImpact();
            }
            const pFollow = Math.min(1, (t - 0.62) / 0.38);
            swingAngle = THREE.MathUtils.lerp(0.15, (p.swingParams.clubId === 'PT' ? 0.5 : 1.95) * (0.4 + 0.6 * anim.powerPct), 1 - Math.pow(1 - pFollow, 2));
          }
          if (currentClubMesh) {
            currentClubMesh.rotation.z = 0.42;
            currentClubMesh.rotation.x = swingAngle;
          }
          if (t >= 1) {
            anim.active = false;
          }
        } else if (currentClubMesh) {
          currentClubMesh.rotation.set(Math.sin(elapsed * 2.2) * 0.015, 0, 0.42);
        }
      } else {
        clubAnchor.visible = false;
      }

      // Sync shadow frustum center to ball or camera target so shadows stay sharp
      const focusX = p.isEditorMode ? controls.target.x : ball.x;
      const focusZ = p.isEditorMode ? controls.target.z : ball.z;
      const focusY = sampleTerrainHeight(p.course, focusX, focusZ);
      sunLight.position
        .copy(skyUniforms.uSunDir.value)
        .multiplyScalar(140)
        .add(_v1.set(focusX, focusY, focusZ));
      sunLight.target.position.set(focusX, focusY, focusZ);

      // Green Grid visibility
      greenGridGroup.visible = p.showGreenGrid;

      // Camera Choreography (smooth exponential damping)
      controls.enabled = p.isEditorMode || p.cameraMode === 'free';
      if (p.isEditorMode || p.cameraMode === 'free') {
        controls.update();
      } else {
        if (p.cameraMode === 'overhead') {
          const midX = (ball.x + p.course.pin.x) * 0.5;
          const midZ = (ball.z + p.course.pin.z) * 0.5;
          const span = Math.max(60, Math.hypot(p.course.pin.x - ball.x, p.course.pin.z - ball.z) * 0.72);
          _targetCamPos.set(midX + span * 0.22, span * 0.95, midZ + span * 0.45);
          _targetLookAt.set(midX, focusY, midZ);
        } else if (p.cameraMode === 'green_read') {
          const dx = p.course.pin.x - ball.x;
          const dz = p.course.pin.z - ball.z;
          const len = Math.hypot(dx, dz) || 1;
          _targetCamPos.set(
            ball.x - (dx / len) * 3.8,
            ball.y + 1.35,
            ball.z - (dz / len) * 3.8,
          );
          _targetLookAt.set(p.course.pin.x, sampleTerrainHeight(p.course, p.course.pin.x, p.course.pin.z) + 0.15, p.course.pin.z);
        } else if (ball.isMoving && p.cameraMode === 'follow') {
          const spd = Math.hypot(ball.vx, ball.vz);
          const dirX = spd > 0.5 ? ball.vx / spd : aimSin;
          const dirZ = spd > 0.5 ? ball.vz / spd : -aimCos;
          _targetCamPos.set(
            ball.x - dirX * 9.5,
            Math.max(groundY + 2.2, ball.y + 3.4),
            ball.z - dirZ * 9.5,
          );
          _targetLookAt.set(ball.x + dirX * 8, ball.y + 0.5, ball.z + dirZ * 8);
        } else {
          // Default behind-the-ball golfer perspective
          _targetCamPos.set(
            ball.x - aimSin * 5.2,
            ball.y + 2.15,
            ball.z + aimCos * 5.2,
          );
          _targetLookAt.set(
            ball.x + aimSin * 28,
            ball.y + 1.2,
            ball.z - aimCos * 28,
          );
        }

        const dampFactor = isSoftwareGl ? 0.35 : 6.5;
        if (isSoftwareGl) {
          camera.position.lerp(_targetCamPos, dampFactor);
          controls.target.lerp(_targetLookAt, dampFactor);
        } else {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, dampFactor, delta);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, dampFactor, delta);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, dampFactor, delta);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLookAt.x, dampFactor, delta);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLookAt.y, dampFactor, delta);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLookAt.z, dampFactor, delta);
        }
        camera.lookAt(controls.target);
      }

      if (p.onBallPositionTick) {
        p.onBallPositionTick(ball);
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      domEl.removeEventListener('pointerdown', onPointerDown);
      domEl.removeEventListener('webglcontextlost', handleContextLost);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envTex.dispose();
      terrainAlbedoTex?.dispose();
      terrainDetailNormal.dispose();
      waterNormalMap.dispose();
      ballNormalMap.dispose();
      contactShadowTex.dispose();
      renderer.dispose();
      if (domEl.parentNode === container) {
        container.removeChild(domEl);
      }
    };
  }, []);

  // Reactive scene updates (never tear down WebGL context)
  useEffect(() => {
    const sync = sceneSyncRef.current;
    if (!sync) return;
    const wet = WEATHER_PRESETS[weather].turfWetness;
    sync.rebuildTerrainMesh(course, wet);
    sync.rebuildObstacles(course);
    sync.rebuildGreenGrid(course);
  }, [course, weather]);

  useEffect(() => {
    sceneSyncRef.current?.rebuildClubMesh(swingParams.clubId);
  }, [swingParams.clubId]);

  useEffect(() => {
    sceneSyncRef.current?.applyWeatherVisuals(weather);
  }, [weather]);

  useEffect(() => {
    sceneSyncRef.current?.syncOmniMarkers(omniPlayers, localPlayerId);
  }, [omniPlayers, localPlayerId]);

  return <div ref={mountRef} className="w-full h-full relative" />;
};
