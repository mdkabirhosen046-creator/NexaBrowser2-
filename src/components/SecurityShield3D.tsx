import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface SecurityShield3DProps {
  healthyCount: number;
  alertCount: number;
  darkMode?: boolean;
  heightClass?: string;
}

const _vec3 = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _color = new THREE.Color();

const GREEN_COLOR = 0x10b981;
const RED_COLOR = 0xef4444;

export default function SecurityShield3D({
  healthyCount,
  alertCount,
  darkMode = false,
  heightClass = 'h-64',
}: SecurityShield3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef({ healthyCount, alertCount, darkMode });
  statusRef.current = { healthyCount, alertCount, darkMode };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 200);

    const scene = new THREE.Scene();
    const bgHex = statusRef.current.darkMode ? 0x0b0f19 : 0xf1f5f9;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.065);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.45, 6.2);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(renderer.domElement);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    // 3-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.8);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e6, 1.8);
    keyLight.position.set(4, 6, 5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 512;
    keyLight.shadow.mapSize.height = 512;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -3.5;
    keyLight.shadow.camera.right = 3.5;
    keyLight.shadow.camera.top = 3.5;
    keyLight.shadow.camera.bottom = -3.5;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.1);
    rimLight.position.set(-4, -2, -4);
    scene.add(rimLight);

    // Ground contact shadow + recessed grid pedestal
    const pedestalGeo = new THREE.CylinderGeometry(2.35, 2.55, 0.14, 48);
    const pedestalMat = new THREE.MeshStandardMaterial({
      color: statusRef.current.darkMode ? 0x111827 : 0xe2e8f0,
      metalness: 0.72,
      roughness: 0.35,
    });
    const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
    pedestal.position.y = -1.78;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const contactGeo = new THREE.RingGeometry(0.1, 1.95, 48);
    const contactMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: statusRef.current.darkMode ? 0.38 : 0.12,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = -1.7;
    scene.add(contactPlane);

    // Composite 3D Hero Assembly (5+ distinct parts across silhouette scales)
    const assembly = new THREE.Group();
    scene.add(assembly);

    // 1. Primary Core Polyhedron (Octahedron shield core)
    const coreGeo = new THREE.OctahedronGeometry(0.92, 0);
    const coreMat = new THREE.MeshPhysicalMaterial({
      color: 0x2563eb,
      metalness: 0.88,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.castShadow = !isSoftwareGl;
    assembly.add(coreMesh);

    // 2. Inner Lattice Cage (Matte metallic wireframe contrast)
    const cageGeo = new THREE.IcosahedronGeometry(1.18, 1);
    const cageMat = new THREE.MeshStandardMaterial({
      color: 0x60a5fa,
      wireframe: true,
      metalness: 0.35,
      roughness: 0.65,
      transparent: true,
      opacity: 0.42,
    });
    const cageMesh = new THREE.Mesh(cageGeo, cageMat);
    assembly.add(cageMesh);

    // 3. Outer Gyroscope Ring A (Green healthy orbit)
    const ringAGeo = new THREE.TorusGeometry(1.52, 0.045, 16, 64);
    const ringAMat = new THREE.MeshStandardMaterial({
      color: GREEN_COLOR,
      emissive: GREEN_COLOR,
      emissiveIntensity: 0.55,
      metalness: 0.85,
      roughness: 0.2,
    });
    const ringAMesh = new THREE.Mesh(ringAGeo, ringAMat);
    ringAMesh.rotation.x = Math.PI * 0.36;
    assembly.add(ringAMesh);

    // 4. Outer Gyroscope Ring B (Red alert/defense orbit)
    const ringBGeo = new THREE.TorusGeometry(1.78, 0.036, 16, 64);
    const ringBMat = new THREE.MeshStandardMaterial({
      color: RED_COLOR,
      emissive: RED_COLOR,
      emissiveIntensity: 0.45,
      metalness: 0.55,
      roughness: 0.45,
    });
    const ringBMesh = new THREE.Mesh(ringBGeo, ringBMat);
    ringBMesh.rotation.y = Math.PI * 0.28;
    ringBMesh.rotation.x = -Math.PI * 0.25;
    assembly.add(ringBMesh);

    // 5. Instanced Orbiting Live Nodes (Green = Protected/Active, Red = Alert/Stopped)
    const NODE_COUNT = 24;
    const nodeGeo = new THREE.SphereGeometry(0.068, 12, 12);
    const nodeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.4,
      roughness: 0.25,
      emissive: 0x111827,
      emissiveIntensity: 0.35,
    });
    const instancedNodes = new THREE.InstancedMesh(nodeGeo, nodeMat, NODE_COUNT);
    instancedNodes.frustumCulled = false;
    assembly.add(instancedNodes);

    const updateNodeColors = () => {
      const { healthyCount: h, alertCount: a } = statusRef.current;
      const total = Math.max(h + a, 1);
      const greenNodes = Math.round((h / total) * NODE_COUNT);
      for (let i = 0; i < NODE_COUNT; i++) {
        _color.setHex(i < greenNodes ? GREEN_COLOR : RED_COLOR);
        instancedNodes.setColorAt(i, _color);
      }
      if (instancedNodes.instanceColor) {
        instancedNodes.instanceColor.needsUpdate = true;
      }
    };
    updateNodeColors();

    // Pre-compile shaders on real GPUs
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    container.addEventListener('pointermove', onPointerMove);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 240);
      const h = Math.max(container.clientHeight, 200);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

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

    let lastDark = statusRef.current.darkMode;
    let lastHealthy = statusRef.current.healthyCount;
    let lastAlert = statusRef.current.alertCount;

    function tick() {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.1);
      const elapsed = clock.getElapsedTime();

      if (
        lastDark !== statusRef.current.darkMode ||
        lastHealthy !== statusRef.current.healthyCount ||
        lastAlert !== statusRef.current.alertCount
      ) {
        lastDark = statusRef.current.darkMode;
        lastHealthy = statusRef.current.healthyCount;
        lastAlert = statusRef.current.alertCount;
        const nextBg = lastDark ? 0x0b0f19 : 0xf1f5f9;
        (scene.background as THREE.Color).setHex(nextBg);
        if (scene.fog instanceof THREE.FogExp2) scene.fog.color.setHex(nextBg);
        pedestalMat.color.setHex(lastDark ? 0x111827 : 0xe2e8f0);
        contactMat.opacity = lastDark ? 0.38 : 0.12;
        updateNodeColors();
      }

      // Smooth damped pointer tilt
      assembly.rotation.y = THREE.MathUtils.damp(
        assembly.rotation.y,
        pointerX * 0.45 + elapsed * 0.25,
        4,
        delta,
      );
      assembly.rotation.x = THREE.MathUtils.damp(
        assembly.rotation.x,
        -pointerY * 0.25,
        4,
        delta,
      );
      assembly.position.y = Math.sin(elapsed * 1.6) * 0.08 + 0.05;

      coreMesh.rotation.y += delta * 0.7;
      coreMesh.rotation.z += delta * 0.3;
      cageMesh.rotation.y -= delta * 0.35;
      ringAMesh.rotation.z += delta * 0.55;
      ringBMesh.rotation.z -= delta * 0.45;
      ringBMesh.rotation.y += delta * 0.25;

      // Dynamic Red/Green intensity modulation
      const greenRatio =
        lastHealthy + lastAlert > 0 ? lastHealthy / (lastHealthy + lastAlert) : 1;
      ringAMat.emissiveIntensity = 0.45 + Math.sin(elapsed * 3.2) * 0.25 * greenRatio;
      ringBMat.emissiveIntensity =
        lastAlert > 0 ? 0.65 + Math.sin(elapsed * 4.5) * 0.35 : 0.18;

      for (let i = 0; i < NODE_COUNT; i++) {
        const angle = (i / NODE_COUNT) * Math.PI * 2 + elapsed * (i % 2 === 0 ? 0.5 : -0.35);
        const radius = i % 2 === 0 ? 1.52 : 1.78;
        const tilt = i % 2 === 0 ? 0.6 : -0.5;
        _vec3.set(
          Math.cos(angle) * radius,
          Math.sin(angle * 2) * 0.35 + Math.sin(angle) * tilt,
          Math.sin(angle) * radius,
        );
        const pulse = 0.85 + Math.sin(elapsed * 3 + i) * 0.18;
        _scale.setScalar(pulse);
        _euler.set(0, angle, 0);
        _quat.setFromEuler(_euler);
        _mat4.compose(_vec3, _quat, _scale);
        instancedNodes.setMatrixAt(i, _mat4);
      }
      instancedNodes.instanceMatrix.needsUpdate = true;

      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      container.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', onResize);

      [pedestalGeo, contactGeo, coreGeo, cageGeo, ringAGeo, ringBGeo, nodeGeo].forEach((g) =>
        g.dispose(),
      );
      [pedestalMat, contactMat, coreMat, cageMat, ringAMat, ringBMat, nodeMat].forEach((m) =>
        m.dispose(),
      );
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      className={`w-full overflow-hidden rounded-xl ${heightClass}`}
      aria-label="Interactive 3D anti-leak security core"
    />
  );
}
