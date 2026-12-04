import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Droplets,
  Film,
  Hash,
  HelpCircle,
  Loader2,
  Move,
  RotateCcw,
  Shield,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import { useFreeChemStore } from '../../store/useFreeChemStore';
import { useChemStore } from '../../store/useChemStore';
import {
  exportFreeStagesVideo,
  triggerBlobDownload,
  type VideoExportProgress,
} from '../../engine/freeVideoExporter';
import { CustomSelect } from '../Common/CustomSelect';
import { ReactionPESHUD } from '../Common/ReactionPESHUD';
import { CurvedMechanismArrows, type ArrowSpec } from '../Common/CurvedArrowFX';
import { BondCleavageFX, type ActiveBondCleavage } from '../Common/BondCleavageFX';
import {
  formatFormulaHtml,
  sampleFreeStage,
  type FreeSampledFrame,
  type FreeStageLabelInstance,
} from '../../engine/freeReactionEngine';
import {
  ELEMENT_MAP,
  RADICAL_COLOR,
  SELECTION_EMISSIVE,
  getElementColor,
  getElementColorHex,
  getElementRadius,
  getElementSpriteTexture,
} from '../../engine/cpkPalette';

type ChemicalBondType = 'covalent' | 'ionic' | 'metallic';

const BOND_TYPE_OPTIONS: { id: ChemicalBondType; label: string }[] = [
  { id: 'covalent', label: 'Covalent' },
  { id: 'ionic', label: 'Ionic' },
  { id: 'metallic', label: 'Metallic' },
];

const METAL_CATEGORIES = new Set([
  'alkali-metal',
  'alkaline-earth',
  'transition',
  'post-transition',
  'lanthanide',
  'actinide',
]);

function classifyChemicalBond(bondLabel: string): {
  primary: ChemicalBondType;
  accepted: ChemicalBondType[];
} {
  const cleaned = bondLabel.replace(/\s*\([^)]*\)\s*/g, '').trim();
  const parts = cleaned.split(/[—\-=≡]/).map((s) => s.trim());
  if (parts.length !== 2) {
    return { primary: 'covalent', accepted: ['covalent'] };
  }
  const [e1, e2] = parts;
  const c1 = ELEMENT_MAP[e1]?.category;
  const c2 = ELEMENT_MAP[e2]?.category;
  const m1 = c1 ? METAL_CATEGORIES.has(c1) : false;
  const m2 = c2 ? METAL_CATEGORIES.has(c2) : false;

  if (m1 && m2) {
    return { primary: 'metallic', accepted: ['metallic'] };
  }
  if (m1 !== m2) {
    const nonMetal = m1 ? e2 : e1;
    const isStrongElectronegative = ['F', 'Cl', 'Br', 'I', 'O', 'N', 'S'].includes(nonMetal);
    return isStrongElectronegative
      ? { primary: 'ionic', accepted: ['ionic', 'covalent'] }
      : { primary: 'covalent', accepted: ['covalent', 'ionic'] };
  }
  return { primary: 'covalent', accepted: ['covalent'] };
}

export const FreeStageScreen: React.FC = () => {
  const compiledStages = useFreeChemStore((s) => s.compiledStages);
  const stageIndex = useFreeChemStore((s) => s.stageIndex);
  const progress = useFreeChemStore((s) => s.progress);
  const playing = useFreeChemStore((s) => s.playing);
  const speed = useFreeChemStore((s) => s.speed);
  const selection = useFreeChemStore((s) => s.selection);
  const resetCameraTrigger = useFreeChemStore((s) => s.resetCameraTrigger);

  const goStage = useFreeChemStore((s) => s.goStage);
  const play = useFreeChemStore((s) => s.play);
  const pause = useFreeChemStore((s) => s.pause);
  const restart = useFreeChemStore((s) => s.restart);
  const triggerResetView = useFreeChemStore((s) => s.triggerResetView);
  const setProgress = useFreeChemStore((s) => s.setProgress);
  const setSpeed = useFreeChemStore((s) => s.setSpeed);
  const setScreen = useFreeChemStore((s) => s.setScreen);
  const setStageMoleculeOffset = useFreeChemStore((s) => s.setStageMoleculeOffset);
  const setStageMoleculeRotation = useFreeChemStore((s) => s.setStageMoleculeRotation);
  const resetStageMoleculeOffsets = useFreeChemStore((s) => s.resetStageMoleculeOffsets);
  const stageDeductions = useFreeChemStore((s) => s.stageDeductions);
  const updateStageDeduction = useFreeChemStore((s) => s.updateStageDeduction);
  const stages = useFreeChemStore((s) => s.stages);
  const showToast = useChemStore((s) => s.showToast);

  const stageRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showArrows, setShowArrows] = useState(true);
  const [showVdwShell, setShowVdwShell] = useState(false);
  const [showAtomIndices, setShowAtomIndices] = useState(false);
  const [moveMode, setMoveMode] = useState(true);
  const [focusedAtomId, setFocusedAtomId] = useState<string | null>(null);

  // Video export state
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<VideoExportProgress | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort();
    };
  }, []);

  const currentStage = compiledStages[stageIndex] || compiledStages[0];

  // Persisted per-stage Deduction state (survives stage switches & page reloads)
  const currentDeduction = currentStage ? stageDeductions[currentStage.stageId] : undefined;
  const userBrokenBonds = currentDeduction?.brokenBonds ?? [];
  const userFormedBonds = currentDeduction?.formedBonds ?? [];
  const userBrokenBondTypes = currentDeduction?.brokenBondTypes ?? ['covalent'];
  const userFormedBondTypes = currentDeduction?.formedBondTypes ?? ['covalent'];
  const deductionFeedback = currentDeduction?.feedback ?? null;
  const isCurrentStageSolved = Boolean(currentDeduction?.solved);

  const showArrowsRef = useRef(true);
  const showVdwShellRef = useRef(false);
  const showAtomIndicesRef = useRef(false);
  const moveModeRef = useRef(true);
  const focusedAtomIdRef = useRef<string | null>(null);

  useEffect(() => {
    showArrowsRef.current = showArrows;
  }, [showArrows]);

  useEffect(() => {
    showVdwShellRef.current = showVdwShell;
  }, [showVdwShell]);

  useEffect(() => {
    showAtomIndicesRef.current = showAtomIndices;
  }, [showAtomIndices]);

  useEffect(() => {
    moveModeRef.current = moveMode;
  }, [moveMode]);

  const rotationRef = useRef({ x: 0.14, y: 0.16 });
  const zoomRef = useRef(1);
  const currentSampleRef = useRef<FreeSampledFrame | null>(null);

  useEffect(() => {
    rotationRef.current = { x: 0.14, y: 0.16 };
    zoomRef.current = 1;
    focusedAtomIdRef.current = null;
    setFocusedAtomId(null);
  }, [resetCameraTrigger]);

  // Three.js WebGL lifecycle for the active custom stage
  useEffect(() => {
    if (!currentStage || !viewportRef.current || !stageRef.current) return;

    const vp = viewportRef.current;
    const stageEl = stageRef.current;
    vp.replaceChildren();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: false,
      });
    } catch (e: any) {
      setLoadError('Failed to initialize WebGL 3D renderer: ' + e.message);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    vp.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-6, 6, 3, -3, 0.1, 100);
    camera.position.set(0, -0.25, 20);
    camera.lookAt(0, -0.25, 0);

    const root = new THREE.Group();
    scene.add(root);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x94a3b8, 0.65));
    const light = new THREE.DirectionalLight(0xfffdf5, 1.3);
    light.position.set(-4, 7, 9);
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    scene.add(light);
    const fill = new THREE.DirectionalLight(0xe0f2fe, 0.4);
    fill.position.set(7, -2, 5);
    scene.add(fill);

    const sphereGeo = new THREE.SphereGeometry(1, 40, 28);
    const cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 16);
    const raycaster = new THREE.Raycaster();

    const meshes = new Map<
      string,
      {
        mesh: THREE.Mesh;
        label: THREE.Sprite;
        dot: THREE.Mesh;
        vdwShell: THREE.Mesh;
        element: string;
        indexNum?: string;
        lastIndexed?: boolean;
      }
    >();
    const bonds = new Map<string, THREE.Mesh[][]>();

    const mechArrows = new CurvedMechanismArrows();
    root.add(mechArrows.group);

    for (const [id, a] of Object.entries(currentStage.atoms)) {
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(getElementColor(a.element)),
        roughness: 0.36,
        metalness: 0,
        transparent: true,
      });
      const mesh = new THREE.Mesh(sphereGeo, material);
      const r = getElementRadius(a.element);
      mesh.scale.setScalar(r);
      mesh.castShadow = true;
      mesh.userData.id = id;

      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: getElementSpriteTexture(a.element),
          transparent: true,
          depthTest: true,
          depthWrite: false,
          toneMapped: false,
        })
      );
      label.scale.setScalar(r * 1.14);

      const dot = new THREE.Mesh(
        sphereGeo,
        new THREE.MeshBasicMaterial({ color: RADICAL_COLOR, transparent: true })
      );
      dot.scale.setScalar(0.075);

      const vdwShell = new THREE.Mesh(
        sphereGeo,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(getElementColor(a.element)),
          wireframe: true,
          transparent: true,
          opacity: 0.18,
          depthWrite: false,
        })
      );
      vdwShell.scale.setScalar(r * 2.18);
      vdwShell.visible = false;

      const idxNum =
        a.element !== 'H' && a.displayLabel
          ? a.displayLabel.replace(/^[A-Za-z]+/, '')
          : undefined;
      root.add(mesh, label, dot, vdwShell);
      meshes.set(id, {
        mesh,
        label,
        dot,
        vdwShell,
        element: a.element,
        indexNum: idxNum,
        lastIndexed: false,
      });
    }

    // High-fidelity Microscopic Quantum Bond Cleavage & Formation FX
    const cleavageFX = new BondCleavageFX();
    root.add(cleavageFX.group);

    for (const [k, b] of Object.entries(currentStage.bonds)) {
      const maxOrd = Math.max(1, b.startOrder || 0, b.endOrder || 0, b.order || 1);
      const strands: THREE.Mesh[][] = [];
      for (let s = 0; s < maxOrd; s++) {
        const pair = b.atoms.map(
          (id) =>
            new THREE.Mesh(
              cylinderGeo,
              new THREE.MeshStandardMaterial({
                color: new THREE.Color(getElementColor(currentStage.atoms[id].element)),
                roughness: 0.5,
                transparent: true,
              })
            )
        );
        pair.forEach((m) => {
          m.castShadow = true;
          root.add(m);
        });
        strands.push(pair);
      }
      bonds.set(k, strands);
    }

    let width = 1;
    let height = 1;
    let currentLabelPhase = '';
    const labelNodes: { node: HTMLDivElement; inst: FreeStageLabelInstance }[] = [];

    const worldToScreen = (position: [number, number, number]) => {
      const v = new THREE.Vector3(...position);
      root.localToWorld(v);
      v.project(camera);
      return { x: (v.x * 0.5 + 0.5) * width, y: (-0.5 * v.y + 0.5) * height };
    };

    const syncLabels = (prog: number) => {
      const labelsContainer = labelsRef.current;
      if (!labelsContainer) return;
      const phase = prog < 0.52 ? 'pre' : 'post';
      if (phase === currentLabelPhase) return;
      currentLabelPhase = phase;

      labelsContainer.replaceChildren();
      labelNodes.length = 0;
      const list =
        phase === 'pre' ? currentStage.reactantLabels : currentStage.productLabels;
      for (const inst of list) {
        const n = document.createElement('div');
        n.className = 'molecule-label';
        const strong = document.createElement('strong');
        strong.innerHTML = formatFormulaHtml(inst.formula);
        const small = document.createElement('small');
        small.textContent = inst.name;
        n.append(strong, small);
        labelsContainer.append(n);
        labelNodes.push({ node: n, inst });
      }
    };

    const currentPivot = new THREE.Vector3(0, 0, 0);
    const targetPivot = new THREE.Vector3(0, 0, 0);
    let targetZoom = 1.0;

    // Live drag state for repositioning or rotating a molecule smoothly before committing to store
    let draggingMol: {
      pointerId: number;
      mode: 'move' | 'rotate';
      role: 'reactants' | 'products';
      instanceIdx: number;
      atomIds: Set<string>;
      centroid: [number, number, number];
      deltaX: number;
      deltaY: number;
      deltaAngleDeg: number;
    } | null = null;

    const getAtomPos = (id: string, basePos: [number, number, number]): [number, number, number] => {
      if (draggingMol && draggingMol.atomIds.has(id)) {
        if (draggingMol.mode === 'rotate' && Math.abs(draggingMol.deltaAngleDeg) > 0.01) {
          const rad = (draggingMol.deltaAngleDeg * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const rx = basePos[0] - draggingMol.centroid[0];
          const ry = basePos[1] - draggingMol.centroid[1];
          return [
            draggingMol.centroid[0] + rx * cos - ry * sin,
            draggingMol.centroid[1] + rx * sin + ry * cos,
            basePos[2],
          ];
        }
        return [basePos[0] + draggingMol.deltaX, basePos[1] + draggingMol.deltaY, basePos[2]];
      }
      return basePos;
    };

    const draw = (state: FreeSampledFrame, prog: number) => {
      const st = useFreeChemStore.getState();
      syncLabels(prog);

      // Cinematic Focus Lock Lerp
      const focusId = focusedAtomIdRef.current;
      if (focusId && state.atoms[focusId]) {
        const atomPos = state.atoms[focusId].position;
        targetPivot.set(atomPos[0], atomPos[1], atomPos[2]);
        targetZoom = 1.85;
      } else {
        targetPivot.set(0, 0, 0);
        targetZoom = 1.0;
      }
      currentPivot.lerp(targetPivot, 0.08);
      root.position.set(-currentPivot.x, -currentPivot.y, -currentPivot.z);

      const zoomDiff = targetZoom - zoomRef.current;
      if (Math.abs(zoomDiff) > 0.005) {
        zoomRef.current += zoomDiff * 0.08;
        resize();
      }

      root.rotation.set(rotationRef.current.x, rotationRef.current.y, 0);
      root.updateMatrixWorld(true);
      const inv = root.quaternion.clone().invert();
      const front = new THREE.Vector3(0, 0, 1).applyQuaternion(inv);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(inv);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(inv);

      for (const [id, a] of Object.entries(state.atoms)) {
        const obj = meshes.get(id);
        if (!obj) continue;
        if (a.opacity < 0.02) {
          obj.mesh.visible = false;
          obj.label.visible = false;
          obj.dot.visible = false;
          obj.vdwShell.visible = false;
          continue;
        }
        obj.mesh.visible = true;
        obj.label.visible = true;
        const radius = getElementRadius(a.element);
        obj.mesh.position.fromArray(getAtomPos(id, a.position));
        const meshMat = obj.mesh.material as THREE.MeshStandardMaterial;
        meshMat.opacity = a.opacity;
        meshMat.depthWrite = a.opacity > 0.7;
        obj.mesh.castShadow = a.opacity > 0.7;
        meshMat.emissive.setHex(st.selection === id ? SELECTION_EMISSIVE : 0x000000);
        meshMat.emissiveIntensity = 0.35;

        // Steric Clash Van der Waals Wireframe Shell Update
        obj.vdwShell.position.copy(obj.mesh.position);
        const isVdwVisible = showVdwShellRef.current && a.opacity > 0.05;
        obj.vdwShell.visible = isVdwVisible;
        if (isVdwVisible) {
          (obj.vdwShell.material as THREE.MeshBasicMaterial).opacity = a.opacity * 0.22;
        }

        // Dynamically toggle indexed element sprite texture (e.g. C1, C2, Br1)
        const wantIdx = Boolean(showAtomIndicesRef.current && obj.indexNum);
        if (obj.lastIndexed !== wantIdx) {
          obj.label.material.map = getElementSpriteTexture(
            a.element,
            0,
            wantIdx ? obj.indexNum : undefined
          );
          obj.label.material.needsUpdate = true;
          obj.lastIndexed = wantIdx;
        }

        obj.label.position
          .copy(obj.mesh.position)
          .addScaledVector(front, radius + 0.02);
        obj.label.material.opacity = a.opacity;

        obj.dot.position
          .copy(obj.mesh.position)
          .addScaledVector(right, radius * 0.9)
          .addScaledVector(up, radius * 0.9)
          .addScaledVector(front, 0.05);
        const dotMat = obj.dot.material as THREE.MeshBasicMaterial;
        dotMat.opacity = a.radical * a.opacity;
        obj.dot.visible = a.radical > 0.02 && a.opacity > 0.05;
        if (a.radical > 0.02) {
          const pulse = 0.075 * (1 + 0.32 * Math.sin(Date.now() * 0.009));
          obj.dot.scale.setScalar(pulse);
        }
      }

      const axis = new THREE.Vector3(0, 1, 0);
      let activeCleavage: ActiveBondCleavage | null = null;
      let minTsDelta = Infinity;

      for (const [k, strands] of bonds) {
        const b = state.bonds[k];
        if (!b || b.weight < 0.01 || b.opacity < 0.02) {
          strands.forEach((pair) => pair.forEach((m) => (m.visible = false)));
          continue;
        }
        const a = new THREE.Vector3(...getAtomPos(b.atoms[0], state.atoms[b.atoms[0]].position));
        const z = new THREE.Vector3(...getAtomPos(b.atoms[1], state.atoms[b.atoms[1]].position));
        const direction = z.clone().sub(a);
        const len = direction.length();
        if (len < 1e-4) {
          strands.forEach((pair) => pair.forEach((m) => (m.visible = false)));
          continue;
        }
        const dirNorm = direction.clone().normalize();
        const refAxis = Math.abs(dirNorm.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
        const perp = dirNorm.clone().cross(refAxis).normalize();

        const strandWeights = b.strandWeights && b.strandWeights.length ? b.strandWeights : [b.weight];
        const totalStrands = strands.length;
        const baseRadius = totalStrands === 1 ? 0.066 : totalStrands === 2 ? 0.048 : 0.04;
        const offsets =
          totalStrands === 1
            ? [0]
            : totalStrands === 2
            ? [-0.088, 0.088]
            : [-0.125, 0, 0.125];

        strands.forEach((pair, sIdx) => {
          const w = strandWeights[sIdx] ?? b.weight;
          if (w < 0.01) {
            pair.forEach((m) => (m.visible = false));
            return;
          }

          const isTransitionStrand = w > 0.01 && w < 0.94;
          const normalHalf = len / 2;
          const gapFactor = isTransitionStrand ? Math.pow(1 - w, 1.4) : 0;
          const stubLen = Math.max(0.04, normalHalf * (1 - gapFactor * 0.72));
          const latShift = perp.clone().multiplyScalar(offsets[sIdx] || 0);

          if (isTransitionStrand) {
            const delta = Math.abs(w - 0.5);
            if (delta < minTsDelta) {
              minTsDelta = delta;
              activeCleavage = {
                id: `${k}_s${sIdx}`,
                posA: a.clone().add(latShift),
                posB: z.clone().add(latShift),
                weight: w,
              };
            }
          }

          pair.forEach((m, i) => {
            m.visible = true;
            const centerDist = i === 0 ? stubLen / 2 : len - stubLen / 2;
            const stubCenter = a.clone().addScaledVector(dirNorm, centerDist).add(latShift);
            m.position.copy(stubCenter);
            m.quaternion.setFromUnitVectors(axis, dirNorm);

            const neckFactor = isTransitionStrand ? 1 - 0.32 * Math.sin(w * Math.PI) : 1;
            const bondRadius = baseRadius * neckFactor;
            m.scale.set(bondRadius, stubLen, bondRadius);

            const mat = m.material as THREE.MeshStandardMaterial;
            mat.opacity = w * b.opacity;
            mat.depthWrite = mat.opacity > 0.8;
            m.castShadow = mat.opacity > 0.8;

            if (isTransitionStrand) {
              const glowFactor = Math.sin(w * Math.PI);
              mat.emissive.setHex(w > 0.5 ? 0xf59e0b : 0x38bdf8);
              mat.emissiveIntensity = glowFactor * 1.5;
            } else {
              mat.emissive.setHex(0x000000);
              mat.emissiveIntensity = 0;
            }
          });
        });
      }

      // Update localized bond cleavage/formation quantum micro-sparks and plasma ring
      cleavageFX.update(activeCleavage, Date.now() * 0.0018);

      // Free Mode 3D Electron-Pushing Mechanism Arrows Update
      const arrowOpacity = Math.sin(Math.min(prog, 1) * Math.PI);
      const arrowSpecs: ArrowSpec[] = [];

      if (arrowOpacity > 0.02) {
        const atomList = Object.entries(state.atoms);
        const radicals = atomList.filter(([_, a]) => a.opacity > 0.5 && a.radical > 0.05);
        let arrowIdx = 0;

        for (const [k, b] of Object.entries(state.bonds)) {
          const sw = b.strandWeights && b.strandWeights.length ? b.strandWeights : [b.weight];
          const hasActiveStrand = sw.some((w) => w > 0.02 && w < 0.95);
          if (hasActiveStrand && state.atoms[b.atoms[0]] && state.atoms[b.atoms[1]]) {
            const p1 = new THREE.Vector3(...state.atoms[b.atoms[0]].position);
            const p2 = new THREE.Vector3(...state.atoms[b.atoms[1]].position);
            const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);

            if (radicals.length > 0) {
              const radPos = new THREE.Vector3(...radicals[0][1].position);
              arrowSpecs.push({
                id: `free_rad_${k}`,
                start: radPos,
                end: mid,
                curveHeight: 0.48,
                color: 0x38bdf8,
                pulsePhase: 0,
              });
            }

            arrowSpecs.push(
              { id: `free_cleave_1_${k}`, start: mid, end: p1, curveHeight: 0.36, color: 0x38bdf8, pulsePhase: 0.35 },
              { id: `free_cleave_2_${k}`, start: mid, end: p2, curveHeight: 0.36, color: 0x38bdf8, pulsePhase: 0.7 }
            );
            arrowIdx++;
            if (arrowIdx >= 3) break;
          }
        }
      }

      mechArrows.update(arrowSpecs, Date.now() * 0.0018, showArrowsRef.current, arrowOpacity);

      root.updateMatrixWorld(true);
      renderer.render(scene, camera);

      for (const { node, inst } of labelNodes) {
        const validIds = inst.atomIds.filter((id) => state.atoms[id]);
        if (!validIds.length) {
          node.style.display = 'none';
          continue;
        }
        node.style.display = '';
        const positions = validIds.map((id) =>
          worldToScreen(getAtomPos(id, state.atoms[id].position))
        );
        const x = positions.reduce((s, p) => s + p.x, 0) / positions.length;
        const bottom = Math.max(...positions.map((p) => p.y));
        const maxRadius = Math.max(
          ...validIds.map((id) => getElementRadius(state.atoms[id].element))
        );
        const offset = (maxRadius * height) / (camera.top - camera.bottom) + 10;
        node.style.left = Math.max(72, Math.min(width - 72, x)) + 'px';
        node.style.top = Math.min(height - 35, bottom + offset) + 'px';
        node.style.opacity = '1';
      }
    };

    const resize = () => {
      const rect = stageEl.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      renderer.setSize(width, height);
      const aspect = width / height;
      const halfHeight = Math.max(3.2, 5.9 / aspect) / zoomRef.current;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.updateProjectionMatrix();
      if (currentSampleRef.current) {
        draw(currentSampleRef.current, useFreeChemStore.getState().progress);
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(stageEl);
    resize();

    const pointers = new Map<number, { x: number; y: number }>();
    let dragDistance = 0;

    const onPointerDown = (e: PointerEvent) => {
      vp.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      dragDistance = 0;

      // In Move Mode or when holding Shift/Alt, check if user clicked a molecule to move or rotate it
      if (moveModeRef.current || e.shiftKey || e.altKey) {
        const rect = vp.getBoundingClientRect();
        raycaster.setFromCamera(
          new THREE.Vector2(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            -((e.clientY - rect.top) / rect.height) * 2 + 1
          ),
          camera
        );
        const hit = raycaster.intersectObjects([...meshes.values()].map((m) => m.mesh));
        const hitId = hit[0]?.object.userData.id as string | undefined;
        if (hitId) {
          const st = useFreeChemStore.getState();
          const useProductList =
            currentStage.processType === 'reaction' && st.progress >= 0.52;
          const labelList = useProductList
            ? currentStage.productLabels
            : currentStage.reactantLabels;
          const inst = labelList.find((l) => l.atomIds.includes(hitId));
          if (inst && inst.role && typeof inst.instanceIdx === 'number') {
            st.pause();
            const sample = currentSampleRef.current;
            let cx = 0, cy = 0, cz = 0, cnt = 0;
            if (sample) {
              for (const aid of inst.atomIds) {
                const aPos = sample.atoms[aid]?.position;
                if (aPos) {
                  cx += aPos[0];
                  cy += aPos[1];
                  cz += aPos[2];
                  cnt++;
                }
              }
            }
            const dragMode: 'move' | 'rotate' = e.altKey ? 'rotate' : 'move';
            draggingMol = {
              pointerId: e.pointerId,
              mode: dragMode,
              role: inst.role,
              instanceIdx: inst.instanceIdx,
              atomIds: new Set(inst.atomIds),
              centroid: cnt > 0 ? [cx / cnt, cy / cnt, cz / cnt] : [0, 0, 0],
              deltaX: 0,
              deltaY: 0,
              deltaAngleDeg: 0,
            };
            vp.style.cursor = dragMode === 'rotate' ? 'ew-resize' : 'grabbing';
          }
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const old = pointers.get(e.pointerId);
      if (!old) return;
      const dx = e.clientX - old.x;
      const dy = e.clientY - old.y;
      dragDistance += Math.abs(dx) + Math.abs(dy);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (draggingMol && draggingMol.pointerId === e.pointerId) {
        if (draggingMol.mode === 'rotate') {
          draggingMol.deltaAngleDeg -= dx * 0.75;
        } else {
          const worldUnitsPerPx = (camera.top - camera.bottom) / Math.max(1, height);
          const deltaWorld = new THREE.Vector3(
            dx * worldUnitsPerPx,
            -dy * worldUnitsPerPx,
            0
          );
          const invQuat = root.quaternion.clone().invert();
          deltaWorld.applyQuaternion(invQuat);
          draggingMol.deltaX += deltaWorld.x;
          draggingMol.deltaY += deltaWorld.y;
        }
        if (currentSampleRef.current) {
          draw(currentSampleRef.current, useFreeChemStore.getState().progress);
        }
        return;
      }

      rotationRef.current.y += dx * 0.007;
      rotationRef.current.x = Math.max(
        -1.3,
        Math.min(1.3, rotationRef.current.x + dy * 0.007)
      );
      if (currentSampleRef.current) {
        draw(currentSampleRef.current, useFreeChemStore.getState().progress);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      const click = dragDistance < 5 && pointers.size === 1;
      pointers.delete(e.pointerId);

      if (draggingMol && draggingMol.pointerId === e.pointerId) {
        const finished = draggingMol;
        draggingMol = null;
        vp.style.cursor = moveModeRef.current ? 'grab' : '';
        const st = useFreeChemStore.getState();
        const rawStage = st.stages.find((s) => s.id === currentStage.stageId);
        if (finished.mode === 'rotate' && Math.abs(finished.deltaAngleDeg) > 1) {
          const rotMap =
            finished.role === 'reactants'
              ? rawStage?.reactantRotations
              : rawStage?.productRotations;
          const prevDeg = rotMap?.[finished.instanceIdx] || 0;
          st.setStageMoleculeRotation(
            currentStage.stageId,
            finished.role,
            finished.instanceIdx,
            prevDeg + finished.deltaAngleDeg
          );
        } else if (finished.mode === 'move' && Math.hypot(finished.deltaX, finished.deltaY) > 0.02) {
          const offMap =
            finished.role === 'reactants'
              ? rawStage?.reactantOffsets
              : rawStage?.productOffsets;
          const prev = offMap?.[finished.instanceIdx] || [0, 0];
          st.setStageMoleculeOffset(currentStage.stageId, finished.role, finished.instanceIdx, [
            prev[0] + finished.deltaX,
            prev[1] + finished.deltaY,
          ]);
        }
        return;
      }

      if (click) {
        const rect = vp.getBoundingClientRect();
        raycaster.setFromCamera(
          new THREE.Vector2(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            -((e.clientY - rect.top) / rect.height) * 2 + 1
          ),
          camera
        );
        const hit = raycaster.intersectObjects(
          [...meshes.values()].map((m) => m.mesh)
        );
        useFreeChemStore.getState().setSelection(hit[0]?.object.userData.id || null);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current = Math.max(
        0.65,
        Math.min(2.3, zoomRef.current * Math.exp(-e.deltaY * 0.001))
      );
      resize();
    };

    vp.addEventListener('pointerdown', onPointerDown);
    vp.addEventListener('pointermove', onPointerMove);
    vp.addEventListener('pointerup', onPointerUp);
    vp.addEventListener('pointercancel', onPointerUp);
    vp.addEventListener('wheel', onWheel, { passive: false });

    const onDblClick = (e: MouseEvent) => {
      const rect = vp.getBoundingClientRect();
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1
        ),
        camera
      );
      const hit = raycaster.intersectObjects([...meshes.values()].map((m) => m.mesh));
      const hitId = hit[0]?.object.userData.id;
      if (hitId) {
        const next = focusedAtomIdRef.current === hitId ? null : hitId;
        focusedAtomIdRef.current = next;
        setFocusedAtomId(next);
      } else {
        focusedAtomIdRef.current = null;
        setFocusedAtomId(null);
      }
      if (currentSampleRef.current) {
        draw(currentSampleRef.current, useFreeChemStore.getState().progress);
      }
    };
    vp.addEventListener('dblclick', onDblClick);

    let rafId = 0;
    let lastTime = performance.now();
    let hold = 0;

    const frame = (timestamp: number) => {
      const dt = Math.min((timestamp - lastTime) / 1000, 0.08);
      lastTime = timestamp;

      const st = useFreeChemStore.getState();
      const activeStage = st.compiledStages[st.stageIndex];
      if (st.playing && activeStage) {
        if (st.progress < 1) {
          const duration = activeStage.duration || 2.8;
          const nextProg = Math.min(1, st.progress + (dt * st.speed) / duration);
          if (nextProg === 1) {
            hold = 0;
            if (!st.continuous) {
              useFreeChemStore.setState({ progress: 1, playing: false });
            } else {
              useFreeChemStore.setState({ progress: 1 });
            }
          } else {
            useFreeChemStore.setState({ progress: nextProg });
          }
        } else if (st.continuous) {
          hold += dt;
          if (hold >= 1.1) {
            hold = 0;
            if (st.stageIndex >= st.compiledStages.length - 1) {
              st.pause();
            } else {
              useFreeChemStore.setState({
                stageIndex: st.stageIndex + 1,
                progress: 0,
                selection: null,
              });
            }
          }
        }
      }

      const latest = useFreeChemStore.getState();
      const latestStage = latest.compiledStages[latest.stageIndex];
      if (latestStage) {
        const sampled = sampleFreeStage(latestStage, latest.progress);
        currentSampleRef.current = sampled;
        draw(sampled, latest.progress);
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      vp.removeEventListener('pointerdown', onPointerDown);
      vp.removeEventListener('pointermove', onPointerMove);
      vp.removeEventListener('pointerup', onPointerUp);
      vp.removeEventListener('pointercancel', onPointerUp);
      vp.removeEventListener('wheel', onWheel);
      vp.removeEventListener('dblclick', onDblClick);
      mechArrows.dispose();
      cleavageFX.dispose();
      sphereGeo.dispose();
      cylinderGeo.dispose();
      renderer.dispose();
    };
  }, [currentStage]);

  if (!currentStage) {
    return (
      <div className="free-stage-empty">
        <p>No reaction stages configured yet. Please return to Step 2 to add stages and substances.</p>
        <button
          type="button"
          className="primary-button"
          onClick={() => setScreen('pipeline')}
        >
          Back to Stage Orchestration
        </button>
      </div>
    );
  }

  // Available bond options extracted from stage + common covalent bonds
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const availableBondOptions = useMemo(() => {
    if (!currentStage) return ['None'];
    const opts = new Set<string>(['None']);
    Object.values(currentStage.bonds).forEach((b) => {
      if (b.label) opts.add(b.label);
    });
    const els = new Set(Object.values(currentStage.atoms).map((a) => a.element));
    if (els.has('C') && els.has('H')) opts.add('C—H');
    if (els.has('Br')) opts.add('Br—Br');
    if (els.has('C') && els.has('Br')) opts.add('C—Br');
    if (els.has('H') && els.has('Br')) opts.add('H—Br');
    if (els.has('C')) opts.add('C—C');
    return Array.from(opts);
  }, [currentStage]);

  const toggleBondSelection = (role: 'broken' | 'formed', bondLabel: string) => {
    if (!currentStage) return;
    const isBroken = role === 'broken';
    const currentList = isBroken ? userBrokenBonds : userFormedBonds;
    const patchKey = isBroken ? 'brokenBonds' : 'formedBonds';

    if (bondLabel === 'None') {
      updateStageDeduction(currentStage.stageId, {
        [patchKey]: currentList.includes('None') ? [] : ['None'],
      });
      return;
    }

    const withoutNone = currentList.filter((b) => b !== 'None');
    const nextList = withoutNone.includes(bondLabel)
      ? withoutNone.filter((b) => b !== bondLabel)
      : [...withoutNone, bondLabel];
    updateStageDeduction(currentStage.stageId, { [patchKey]: nextList });
  };

  const toggleBondTypeSelection = (role: 'broken' | 'formed', bondType: ChemicalBondType) => {
    if (!currentStage) return;
    const isBroken = role === 'broken';
    const current = isBroken ? userBrokenBondTypes : userFormedBondTypes;
    const patchKey = isBroken ? 'brokenBondTypes' : 'formedBondTypes';
    if (current.includes(bondType)) {
      if (current.length > 1) {
        updateStageDeduction(currentStage.stageId, {
          [patchKey]: current.filter((t) => t !== bondType),
        });
      }
    } else {
      updateStageDeduction(currentStage.stageId, {
        [patchKey]: [...current, bondType],
      });
    }
  };

  const handleVerifyDeduction = () => {
    if (!currentStage) return;
    const actualBroken =
      currentStage.brokenBondLabels.length > 0 ? currentStage.brokenBondLabels : ['None'];
    const actualFormed =
      currentStage.formedBondLabels.length > 0 ? currentStage.formedBondLabels : ['None'];

    const chosenBroken = userBrokenBonds.length > 0 ? userBrokenBonds : ['None'];
    const chosenFormed = userFormedBonds.length > 0 ? userFormedBonds : ['None'];

    const brokenMatch =
      chosenBroken.length === actualBroken.length &&
      [...chosenBroken].sort().join(',') === [...actualBroken].sort().join(',');

    const formedMatch =
      chosenFormed.length === actualFormed.length &&
      [...chosenFormed].sort().join(',') === [...actualFormed].sort().join(',');

    // Validate selected chemical bond types (Covalent / Ionic / Metallic) against actual bonds
    const checkBondTypesValid = (
      actualLabels: string[],
      chosenTypes: ChemicalBondType[]
    ): boolean => {
      if (actualLabels.length === 1 && actualLabels[0] === 'None') return true;
      if (chosenTypes.length === 0) return false;
      const allAccepted = new Set<ChemicalBondType>();
      for (const lbl of actualLabels) {
        const { accepted } = classifyChemicalBond(lbl);
        // Each actual bond must be covered by at least one chosen bond type
        if (!accepted.some((t) => chosenTypes.includes(t))) return false;
        accepted.forEach((t) => allAccepted.add(t));
      }
      // Every chosen bond type must apply to at least one actual bond
      return chosenTypes.every((t) => allAccepted.has(t));
    };

    const brokenTypesOk = checkBondTypesValid(actualBroken, userBrokenBondTypes);
    const formedTypesOk = checkBondTypesValid(actualFormed, userFormedBondTypes);

    if (brokenMatch && formedMatch && brokenTypesOk && formedTypesOk) {
      const successMsg =
        currentStage.processType === 'approach'
          ? 'Correct! In a physical approach process, particles translate and align without chemical bond cleavage or formation.'
          : currentStage.processType === 'excitation'
          ? 'Correct! Photoexcitation / energy absorption excites molecular orbitals without chemical bond breaking or forming.'
          : 'Correct! Chemical bond types, cleavage, and formation mechanism verified.';
      updateStageDeduction(currentStage.stageId, {
        feedback: { ok: true, message: successMsg },
        solved: true,
      });
    } else if (currentStage.processType === 'approach' || currentStage.processType === 'excitation') {
      updateStageDeduction(currentStage.stageId, {
        feedback: {
          ok: false,
          message: `In this ${
            currentStage.processType === 'approach' ? 'physical approach' : 'energy excitation'
          } process, particles do not break or form chemical bonds. Please select "None" for both.`,
        },
        solved: false,
      });
    } else if (!brokenMatch) {
      updateStageDeduction(currentStage.stageId, {
        feedback: {
          ok: false,
          message: 'Broken bonds mismatch: review reactants undergoing bond cleavage.',
        },
        solved: false,
      });
    } else if (!brokenTypesOk) {
      updateStageDeduction(currentStage.stageId, {
        feedback: {
          ok: false,
          message: 'Broken bond type mismatch: check whether the broken bond(s) are Covalent, Ionic, or Metallic.',
        },
        solved: false,
      });
    } else if (!formedMatch) {
      updateStageDeduction(currentStage.stageId, {
        feedback: {
          ok: false,
          message: 'Formed bonds mismatch: check the newly formed bonds in the products.',
        },
        solved: false,
      });
    } else {
      updateStageDeduction(currentStage.stageId, {
        feedback: {
          ok: false,
          message: 'Formed bond type mismatch: check whether the formed bond(s) are Covalent, Ionic, or Metallic.',
        },
        solved: false,
      });
    }
  };

  const handleShowAnswer = () => {
    if (!currentStage) return;
    const actualBroken =
      currentStage.brokenBondLabels.length > 0 ? currentStage.brokenBondLabels : ['None'];
    const actualFormed =
      currentStage.formedBondLabels.length > 0 ? currentStage.formedBondLabels : ['None'];

    const brokenTypes = Array.from(
      new Set(
        currentStage.brokenBondLabels.map((lbl) => classifyChemicalBond(lbl).primary)
      )
    );
    const formedTypes = Array.from(
      new Set(
        currentStage.formedBondLabels.map((lbl) => classifyChemicalBond(lbl).primary)
      )
    );

    updateStageDeduction(currentStage.stageId, {
      brokenBonds: actualBroken,
      formedBonds: actualFormed,
      brokenBondTypes: brokenTypes.length ? brokenTypes : ['covalent'],
      formedBondTypes: formedTypes.length ? formedTypes : ['covalent'],
      feedback: {
        ok: true,
        message: 'Solution revealed and verified.',
      },
      solved: true,
    });
  };

  const handleExportVideo = async () => {
    if (exporting || !compiledStages.length) return;
    pause();

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    setExportProgress({
      percent: 0,
      stageIndex: 0,
      totalStages: compiledStages.length,
      stageName: compiledStages[0].name,
      engine: 'webcodecs',
      phase: 'rendering',
    });

    try {
      const result = await exportFreeStagesVideo({
        stages: compiledStages,
        speed,
        width: 1280,
        height: 720,
        fps: 30,
        rotation: { ...rotationRef.current },
        zoom: zoomRef.current,
        showArrows: showArrowsRef.current,
        showVdwShell: showVdwShellRef.current,
        showAtomIndices: showAtomIndicesRef.current,
        signal: controller.signal,
        onProgress: (info) => setExportProgress(info),
      });

      triggerBlobDownload(result.blob, result.filename);
      const formatTag = result.mimeType.includes('mp4') ? 'MP4' : 'WebM';
      showToast(`Animation exported (${formatTag}, ${result.durationSec.toFixed(1)}s)`, 'success');
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        showToast('Video export cancelled', 'info');
      } else {
        showToast(`Video export failed: ${err?.message || 'Unknown error'}`, 'error');
      }
    } finally {
      setExporting(false);
      setExportProgress(null);
      exportAbortRef.current = null;
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const sampledFrame = sampleFreeStage(currentStage, progress);
  const selectedAtom = selection ? sampledFrame.atoms[selection] : null;
  const uniqueElements = [
    ...new Set(Object.values(currentStage.atoms).map((a) => a.element)),
  ];

  let playIcon = '▶';
  let playText = 'Play';
  if (playing) {
    playIcon = 'Ⅱ';
    playText = 'Pause';
  } else if (progress >= 1) {
    playIcon = '↻';
    playText = 'Replay';
  } else if (progress > 0) {
    playIcon = '▶';
    playText = 'Resume';
  }

  const phaseHintText =
    progress < 0.28
      ? 'Reactants approaching collision zone…'
      : progress < 0.52
      ? 'Old covalent bonds cleaving (Cleavage)…'
      : progress < 0.76
      ? 'Fragments recombining & new bonds forming…'
      : progress < 1
      ? 'Products separating…'
      : 'Stage complete';

  return (
    <div className="stage-screen-shell">
      <div className="app-layout has-fixed-bottom-bar-stage" id="free-main-stage">
        {/* Left Sidebar: Custom Reaction Stages (no redundant back button here) */}
        <aside className="sidebar" aria-label="Reaction Stages">
          <div className="sidebar-heading">
            <span>Reaction Stages ({compiledStages.length})</span>
          </div>
          <nav id="free-steps" aria-label="Select Reaction Stage">
            {compiledStages.map((st, i) => {
              const displayStepName = (st.name || '')
                .replace(/^(?:stage|step)\s*\d+[\s:：\-_.]*/i, '')
                .trim() || `Reaction Step ${i + 1}`;
              return (
                <button
                  key={st.stageId}
                  type="button"
                  className="step-button solved"
                  aria-current={i === stageIndex ? 'step' : undefined}
                  onClick={() => goStage(i, true)}
                >
                  <span className="step-num mono">{String(i + 1).padStart(2, '0')}</span>
                  <span className="step-text">
                    <span className="step-name">{displayStepName}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Center 3D Reaction Stage */}
        <main className="workspace">
          <section className="step-heading" aria-live="polite" aria-atomic="true">
            <div className="stage-nature-badge-wrap">
              <span className={`stage-nature-badge ${currentStage.processType || 'reaction'}`}>
                {currentStage.processType === 'approach'
                  ? '↔️ Physical Process · Spatial Approach & Alignment'
                  : currentStage.processType === 'excitation'
                  ? '⚡ Physical Process · Energy Photoexcitation'
                  : '⚗️ Chemical Reaction · Bond Reorganization'}
              </span>
              {currentStage.condition === 'uv' && (
                <span className="stage-condition-badge uv">hν UV Light</span>
              )}
              {currentStage.condition === 'heat' && (
                <span className="stage-condition-badge heat">Δ Thermal Heat</span>
              )}
              {currentStage.solvent && (
                <span className="stage-condition-badge solvent">
                  <Droplets size={12} />
                  <span>Solvent: {currentStage.solvent}</span>
                </span>
              )}
            </div>
            <h2>{currentStage.name}</h2>
            <p
              dangerouslySetInnerHTML={{
                __html: formatFormulaHtml(currentStage.equationText),
              }}
            />
          </section>

          <section
            className={`stage ${moveMode ? 'is-move-mode' : ''}`}
            ref={stageRef}
            aria-label="Interactive 3D Reaction Stage"
          >
            <div
              id="free-viewport"
              ref={viewportRef}
              tabIndex={0}
              role="img"
              aria-label={`${currentStage.name} 3D Reaction Model`}
            />
            <div id="labels" ref={labelsRef} aria-hidden="true" />

            <div className="stage-tools">
              <button
                id="free-move-mode-toggle"
                type="button"
                className="stage-icon-btn"
                aria-pressed={moveMode}
                title={
                  moveMode
                    ? 'Exit Move Molecules mode (back to 3D orbit)'
                    : 'Move Molecules mode: drag molecule to move, Alt+drag to rotate'
                }
                aria-label="Toggle Move Molecules mode"
                onClick={() => setMoveMode((v) => !v)}
              >
                <Move size={16} />
              </button>
              <button
                id="free-atom-indices-toggle"
                type="button"
                className="stage-icon-btn"
                aria-pressed={showAtomIndices}
                title={
                  showAtomIndices
                    ? 'Hide atom numbering (C1, C2, C3...)'
                    : 'Show atom numbering (C1, C2, C3...)'
                }
                aria-label="Toggle atom numbering"
                onClick={() => setShowAtomIndices((v) => !v)}
              >
                <Hash size={16} />
              </button>
              <button
                id="free-arrows-toggle"
                type="button"
                className="stage-icon-btn"
                aria-pressed={showArrows}
                title={showArrows ? 'Hide 3D mechanism curved arrows' : 'Show 3D mechanism curved arrows'}
                aria-label="Toggle 3D mechanism electron-pushing arrows"
                onClick={() => setShowArrows((v) => !v)}
              >
                <TrendingUp size={16} />
              </button>
              <button
                id="free-vdw-shell-toggle"
                type="button"
                className="stage-icon-btn"
                aria-pressed={showVdwShell}
                title={showVdwShell ? 'Hide steric Van der Waals wireframe shell' : 'Show steric Van der Waals wireframe shell'}
                aria-label="Toggle steric Van der Waals wireframe shell"
                onClick={() => setShowVdwShell((v) => !v)}
              >
                <Shield size={16} />
              </button>
              <button
                type="button"
                className="stage-icon-btn"
                title="Reset camera view"
                aria-label="Reset camera view"
                onClick={triggerResetView}
              >
                <RotateCcw size={16} />
              </button>
            </div>

            {(() => {
              const rawStage = stages.find((s) => s.id === currentStage.stageId);
              const hasCustomOffsets = Boolean(
                (rawStage?.reactantOffsets && Object.keys(rawStage.reactantOffsets).length > 0) ||
                  (rawStage?.productOffsets && Object.keys(rawStage.productOffsets).length > 0) ||
                  (rawStage?.reactantRotations && Object.keys(rawStage.reactantRotations).length > 0) ||
                  (rawStage?.productRotations && Object.keys(rawStage.productRotations).length > 0)
              );
              if (!moveMode && !hasCustomOffsets) return null;
              return (
                <div className="stage-move-banner">
                  <Move size={13} />
                  <span>
                    {moveMode
                      ? 'Move Mode: Drag molecule to move · Alt + Drag to rotate'
                      : 'Custom molecule layout applied (Shift/Alt + drag to adjust)'}
                  </span>
                  {hasCustomOffsets && (
                    <button
                      type="button"
                      className="stage-reset-layout-btn"
                      onClick={() => resetStageMoleculeOffsets(currentStage.stageId)}
                    >
                      Reset Layout
                    </button>
                  )}
                </div>
              );
            })()}

            {focusedAtomId && (
              <button
                type="button"
                className="stage-focus-badge"
                onClick={() => {
                  focusedAtomIdRef.current = null;
                  setFocusedAtomId(null);
                }}
                title="Click to release focus"
                aria-label="Click to release atom focus"
              >
                <Target size={13} />
                <span>Focused on Atom {focusedAtomId}</span>
                <small>(Click to Release)</small>
              </button>
            )}

            <div className="stage-legend">
              {uniqueElements.map((el) => (
                <span key={el}>
                  <i
                    className="element-dot"
                    style={{
                      background: getElementColorHex(el),
                      border: el === 'H' ? '1.5px solid #94a3b8' : undefined,
                    }}
                  />
                  {el}
                </span>
              ))}
              <span className="radical-legend">
                <b>·</b> Unpaired Electron
              </span>
            </div>

            <div className="canvas-help-trigger stage-help-corner">
              <button
                type="button"
                className="canvas-help-icon-btn"
                title="3D Stage Controls"
                aria-label="3D Stage Controls"
              >
                <HelpCircle size={15} />
              </button>
              <div className="canvas-help-popover">
                <div className="help-popover-title">3D Stage Controls</div>
                <div className="help-popover-item">
                  <span className="help-key">Drag</span>
                  <span className="help-desc">Rotate 3D model</span>
                </div>
                <div className="help-popover-item">
                  <span className="help-key">Shift + Drag</span>
                  <span className="help-desc">Move molecule position</span>
                </div>
                <div className="help-popover-item">
                  <span className="help-key">Wheel</span>
                  <span className="help-desc">Zoom in / out</span>
                </div>
                <div className="help-popover-item">
                  <span className="help-key">Pan</span>
                  <span className="help-desc">Right-drag viewport</span>
                </div>
                <div className="help-popover-item">
                  <span className="help-key">Space</span>
                  <span className="help-desc">Play / Pause</span>
                </div>
              </div>
            </div>

            {/* Physical Process Cues: UV Light and Thermal Heat */}
            {(currentStage.condition === 'uv' || currentStage.processType === 'excitation') && (
              <div id="light-cue" className="active" aria-label="UV Light excitation">
                <span>hν</span>
                <small>UV Light</small>
              </div>
            )}
            {currentStage.condition === 'heat' && (
              <div id="light-cue" className="heat-cue active" aria-label="Thermal activation">
                <span>Δ</span>
                <small>Thermal Heat</small>
              </div>
            )}

            {/* Real-time Interactive Potential Energy Surface (PES) HUD */}
            <ReactionPESHUD
              progress={progress}
              onSeek={(p) => setProgress(p, true)}
              stageName={currentStage.name}
              eaKj={
                currentStage.processType === 'approach'
                  ? 12
                  : currentStage.processType === 'excitation'
                  ? 193
                  : 54 + ((stageIndex * 19) % 45)
              }
              deltaHKj={
                currentStage.processType === 'approach'
                  ? 0
                  : currentStage.processType === 'excitation'
                  ? 193
                  : -48 - ((stageIndex * 27) % 60)
              }
            />

            {selectedAtom && (
              <div id="atom-detail">
                <strong>
                  {selectedAtom.element} · Atom {selection}
                </strong>
                <br />
                <span>
                  Coordinates ({selectedAtom.position.map((n) => n.toFixed(3)).join(', ')}) Å
                </span>
                <br />
                <span>
                  {selectedAtom.radical > 0.5 ? 'Unpaired Electron (Radical)' : 'Closed-Shell Bonded State'}
                </span>
              </div>
            )}

            {loadError && (
              <div className="load-error" role="alert">
                {loadError}
              </div>
            )}
          </section>
        </main>

        {/* Right Summary Panel: Stage Analysis & Bond Changes (no Stage X/Y badge, no duplicate replay button) */}
        <aside className="panel-sidebar" aria-label="Stage 3D Summary">
          <div className="panel-header">
            <div className="panel-title-wrap">
              <span className="small-label">STAGE SUMMARY</span>
              <h3>Stage Analysis & Bond Changes</h3>
            </div>
          </div>

          <section className="explanation">
            <div className="deduction-card free-summary-card">
              {/* 1. Stage Reaction Equation */}
              <div className="free-summary-section">
                <span className="free-summary-label">Stage Reaction Equation</span>
                <div
                  className="free-equation-box"
                  dangerouslySetInnerHTML={{
                    __html: formatFormulaHtml(currentStage.equationText),
                  }}
                />
              </div>

              {/* 2. Mechanism Deduction: Broken & Formed Covalent Bonds */}
              <div className="free-deduction-interactive-card">
                <div className="free-deduction-header-row">
                  <span className="free-summary-label">Mechanism Deduction</span>
                  {isCurrentStageSolved && (
                    <span className="deduction-solved-pill">Verified ✓</span>
                  )}
                </div>

                {/* Broken Chemical Bonds selection */}
                <div className="free-deduction-field">
                  <div className="free-field-header-row">
                    <span className="free-field-title">Broken Bonds:</span>
                    <div className="bond-type-pill-group" role="group" aria-label="Broken bond type">
                      {BOND_TYPE_OPTIONS.map((bt) => {
                        const active = userBrokenBondTypes.includes(bt.id);
                        return (
                          <button
                            key={`broken-type-${bt.id}`}
                            type="button"
                            className={`bond-type-chip ${active ? `active ${bt.id}` : ''}`}
                            onClick={() => toggleBondTypeSelection('broken', bt.id)}
                            title={`Toggle ${bt.label} bond type for broken bonds`}
                          >
                            {bt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="bond-chip-selector">
                    {availableBondOptions.map((opt) => {
                      const isSelected =
                        userBrokenBonds.includes(opt) ||
                        (opt === 'None' && userBrokenBonds.length === 0);
                      return (
                        <button
                          key={`broken-${opt}`}
                          type="button"
                          className={`bond-pick-chip ${isSelected ? 'active broken' : ''}`}
                          onClick={() => toggleBondSelection('broken', opt)}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Formed Chemical Bonds selection */}
                <div className="free-deduction-field">
                  <div className="free-field-header-row">
                    <span className="free-field-title">Formed Bonds:</span>
                    <div className="bond-type-pill-group" role="group" aria-label="Formed bond type">
                      {BOND_TYPE_OPTIONS.map((bt) => {
                        const active = userFormedBondTypes.includes(bt.id);
                        return (
                          <button
                            key={`formed-type-${bt.id}`}
                            type="button"
                            className={`bond-type-chip ${active ? `active ${bt.id}` : ''}`}
                            onClick={() => toggleBondTypeSelection('formed', bt.id)}
                            title={`Toggle ${bt.label} bond type for formed bonds`}
                          >
                            {bt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="bond-chip-selector">
                    {availableBondOptions.map((opt) => {
                      const isSelected =
                        userFormedBonds.includes(opt) ||
                        (opt === 'None' && userFormedBonds.length === 0);
                      return (
                        <button
                          key={`formed-${opt}`}
                          type="button"
                          className={`bond-pick-chip ${isSelected ? 'active formed' : ''}`}
                          onClick={() => toggleBondSelection('formed', opt)}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Verify & Solution Action Buttons */}
                <div className="free-deduction-actions">
                  <button
                    type="button"
                    className="primary-button free-verify-btn"
                    onClick={handleVerifyDeduction}
                  >
                    Verify Deduction
                  </button>
                  <button
                    type="button"
                    className="toolbar-btn-outline free-reveal-btn"
                    onClick={handleShowAnswer}
                  >
                    Show Solution
                  </button>
                </div>

                {deductionFeedback && (
                  <div
                    className={`free-deduction-feedback ${
                      deductionFeedback.ok ? 'success' : 'error'
                    }`}
                  >
                    <span>{deductionFeedback.message}</span>
                  </div>
                )}
              </div>

              {/* 3. Reactants List */}
              <div className="free-summary-section">
                <span className="free-summary-label">
                  Reactants ({currentStage.reactantMols.length})
                </span>
                <div className="free-mol-mini-list">
                  {currentStage.reactantMols.map((m, idx) => (
                    <div key={`${m.id}-${idx}`} className="free-mol-mini-item">
                      <strong
                        dangerouslySetInnerHTML={{
                          __html: formatFormulaHtml(m.formula),
                        }}
                      />
                      <span>{m.name}</span>
                      <small>{m.geometry}</small>
                    </div>
                  ))}
                </div>
              </div>

              {/* 4. Products List */}
              <div className="free-summary-section">
                <span className="free-summary-label">
                  Products ({currentStage.productMols.length})
                </span>
                <div className="free-mol-mini-list">
                  {currentStage.productMols.map((m, idx) => (
                    <div key={`${m.id}-${idx}`} className="free-mol-mini-item">
                      <strong
                        dangerouslySetInnerHTML={{
                          __html: formatFormulaHtml(m.formula),
                        }}
                      />
                      <span>{m.name}</span>
                      <small>{m.geometry}</small>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </aside>
      </div>

      {/* Unified Full-Width Fixed Bottom Bar (Matches Step 1 & Step 2 height & layout) */}
      <footer className="fixed-bottom-bar stage-fixed-footer" aria-label="Stage Playback & Navigation">
        <div className="fixed-bottom-bar-inner stage-bottom-bar-inner">
          <div className="fixed-bottom-left">
            <button
              type="button"
              className="toolbar-btn-outline"
              onClick={() => setScreen('pipeline')}
            >
              <ArrowLeft size={17} />
              <span>Previous</span>
            </button>
          </div>

          <div className="stage-bottom-center">
            <div className="transport">
              <button
                type="button"
                className="icon-button transport-side"
                title="Previous Stage"
                aria-label="Previous Stage"
                disabled={stageIndex === 0}
                onClick={() => goStage(stageIndex - 1, true)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="primary-button stage-play-btn"
                onClick={play}
              >
                <span aria-hidden="true">{playIcon}</span>
                <span>{playText}</span>
              </button>
              <button
                type="button"
                className="icon-button transport-side"
                title="Next Stage"
                aria-label="Next Stage"
                disabled={stageIndex >= compiledStages.length - 1}
                onClick={() => goStage(stageIndex + 1, true)}
              >
                <ChevronRight size={18} />
              </button>
            </div>

            <div className="scrub-container">
              <div className="scrub-meta-row">
                <span id="animation-status" className="scrub-status-badge">
                  {phaseHintText}
                </span>
                <span className="scrub-pct-badge mono">{Math.round(progress * 100)}%</span>
              </div>
              <div className="scrub-slider-row">
                <input
                  type="range"
                  min="0"
                  max="1000"
                  value={Math.round(progress * 1000)}
                  aria-label="Stage Animation Progress"
                  onChange={(e) => setProgress(Number(e.target.value) / 1000, true)}
                />
              </div>
            </div>
          </div>

          <div className="fixed-bottom-right play-options">
            <div className="speed-label">
              <span>Speed</span>
              <CustomSelect
                size="sm"
                className="speed-custom-select"
                ariaLabel="Animation Speed"
                value={String(speed)}
                onChange={(val) => setSpeed(Number(val))}
                options={[
                  { value: '0.5', label: '0.5×' },
                  { value: '1', label: '1×' },
                  { value: '1.5', label: '1.5×' },
                  { value: '2', label: '2×' },
                ]}
              />
            </div>
            <button
              type="button"
              className="icon-button"
              title="Restart all stages from beginning"
              aria-label="Restart all stages"
              onClick={restart}
            >
              <RotateCcw size={16} />
            </button>
            <button
              type="button"
              className="primary-button stage-export-video-btn"
              title="Export full reaction animation as HD video"
              aria-label="Export full reaction animation as HD video"
              disabled={exporting || compiledStages.length === 0}
              onClick={handleExportVideo}
            >
              {exporting ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
              <span>{exporting ? 'Exporting…' : 'Export Video'}</span>
            </button>
          </div>
        </div>
      </footer>

      {/* HD Video Export Progress Overlay */}
      {exporting && exportProgress && (
        <div className="video-export-backdrop" role="dialog" aria-modal="true" aria-label="Exporting Animation">
          <div className="video-export-modal">
            <div className="video-export-header">
              <div className="video-export-title-group">
                <Film size={18} className="video-export-icon" />
                <div>
                  <h4>Exporting Full Animation</h4>
                  <span className="video-export-engine-pill">
                    {exportProgress.engine === 'webcodecs'
                      ? 'HD 720p MP4 · WebCodecs'
                      : 'HD 720p · MediaRecorder Fallback'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="video-export-close-btn"
                title="Cancel export"
                aria-label="Cancel export"
                onClick={handleCancelExport}
              >
                <X size={16} />
              </button>
            </div>

            <div className="video-export-body">
              <div className="video-export-status-row">
                <span className="video-export-stage-text">
                  {exportProgress.phase === 'finalizing'
                    ? 'Finalizing video container…'
                    : `Rendering Stage ${exportProgress.stageIndex + 1}/${exportProgress.totalStages}: ${exportProgress.stageName}`}
                </span>
                <span className="video-export-pct mono">{exportProgress.percent}%</span>
              </div>
              <div className="video-export-track">
                <div
                  className="video-export-fill"
                  style={{ width: `${Math.max(2, exportProgress.percent)}%` }}
                />
              </div>
              <p className="video-export-hint">
                Rendering offscreen with titles, equations, and reaction conditions. Your download will start automatically.
              </p>
            </div>

            <div className="video-export-footer">
              <button
                type="button"
                className="toolbar-btn-outline"
                onClick={handleCancelExport}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
