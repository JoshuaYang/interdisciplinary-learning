import * as THREE from 'three';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  sampleFreeStage,
  type CompiledFreeStage,
  type FreeSampledFrame,
} from './freeReactionEngine';
import {
  RADICAL_COLOR,
  getElementColor,
  getElementColorHex,
  getElementRadius,
  getElementSpriteTexture,
} from './cpkPalette';
import { CurvedMechanismArrows, type ArrowSpec } from '../components/Common/CurvedArrowFX';
import { BondCleavageFX, type ActiveBondCleavage } from '../components/Common/BondCleavageFX';

export interface VideoExportOptions {
  stages: CompiledFreeStage[];
  speed?: number;
  width?: number;
  height?: number;
  fps?: number;
  rotation?: { x: number; y: number };
  zoom?: number;
  showArrows?: boolean;
  showVdwShell?: boolean;
  showAtomIndices?: boolean;
  signal?: AbortSignal;
  onProgress?: (info: VideoExportProgress) => void;
}

export interface VideoExportProgress {
  percent: number;
  stageIndex: number;
  totalStages: number;
  stageName: string;
  engine: 'webcodecs' | 'mediarecorder';
  phase: 'rendering' | 'finalizing';
}

export interface VideoExportResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  engine: 'webcodecs' | 'mediarecorder';
  durationSec: number;
}

const LEAD_IN_SEC = 0.35;
const HOLD_OUT_SEC = 0.85;

/**
 * Render a chemical formula string with automatic numeric subscripts onto a 2D canvas.
 */
function drawFormulaText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  fontWeight: string,
  color: string,
  align: 'left' | 'center' = 'left'
): number {
  const tokens: { str: string; sub: boolean }[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    // Digits immediately following a letter or closing paren are subscripts (e.g. CH4, Br2, (CH3)2)
    const prev = i > 0 ? text[i - 1] : '';
    const isDigit = ch >= '0' && ch <= '9';
    const prevIsFormulaChar =
      (prev >= 'A' && prev <= 'Z') ||
      (prev >= 'a' && prev <= 'z') ||
      prev === ')' ||
      (prev >= '0' && prev <= '9' && tokens.length > 0 && tokens[tokens.length - 1].sub);

    if (isDigit && prevIsFormulaChar) {
      let num = ch;
      while (i + 1 < text.length && text[i + 1] >= '0' && text[i + 1] <= '9') {
        i++;
        num += text[i];
      }
      tokens.push({ str: num, sub: true });
    } else {
      if (tokens.length > 0 && !tokens[tokens.length - 1].sub) {
        tokens[tokens.length - 1].str += ch;
      } else {
        tokens.push({ str: ch, sub: false });
      }
    }
    i++;
  }

  const normalFont = `${fontWeight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  const subFont = `${fontWeight} ${Math.round(fontSize * 0.72)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

  // Measure total width first
  let totalWidth = 0;
  const widths: number[] = [];
  for (const t of tokens) {
    ctx.font = t.sub ? subFont : normalFont;
    const w = ctx.measureText(t.str).width;
    widths.push(w);
    totalWidth += w;
  }

  let cursorX = align === 'center' ? x - totalWidth / 2 : x;
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx];
    ctx.font = t.sub ? subFont : normalFont;
    const yOffset = t.sub ? fontSize * 0.24 : 0;
    ctx.fillText(t.str, cursorX, y + yOffset);
    cursorX += widths[idx];
  }

  return totalWidth;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function getPhaseHint(stage: CompiledFreeStage, progress: number): string {
  if (stage.processType === 'approach') {
    if (progress < 0.35) return 'Particles approaching collision trajectory...';
    if (progress < 0.95) return 'Spatial alignment & pre-reaction orientation...';
    return 'Spatial approach complete';
  }
  if (stage.processType === 'excitation') {
    if (progress < 0.35) return 'Absorbing activation energy...';
    if (progress < 0.95) return 'Molecular excitation & vibrational activation...';
    return 'Excited state reached';
  }
  if (progress < 0.28) return 'Reactants approaching collision zone...';
  if (progress < 0.52) return 'Covalent bond cleavage in progress...';
  if (progress < 0.76) return 'Fragments recombining & new bonds forming...';
  if (progress < 1) return 'Products separating...';
  return 'Stage complete';
}

interface StageSceneRig {
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  root: THREE.Group;
  updateAndRender: (
    renderer: THREE.WebGLRenderer,
    sampled: FreeSampledFrame,
    progress: number,
    simTimeSec: number
  ) => void;
  worldToScreen: (pos: [number, number, number]) => { x: number; y: number };
  dispose: () => void;
}

function createStageSceneRig(
  stage: CompiledFreeStage,
  width: number,
  height: number,
  rotation: { x: number; y: number },
  zoom: number,
  showArrows: boolean,
  showVdwShell: boolean,
  showAtomIndices: boolean
): StageSceneRig {
  const scene = new THREE.Scene();
  const aspect = width / height;
  const halfHeight = Math.max(3.2, 5.9 / aspect) / zoom;
  const camera = new THREE.OrthographicCamera(
    -halfHeight * aspect,
    halfHeight * aspect,
    halfHeight,
    -halfHeight,
    0.1,
    100
  );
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

  const sphereGeo = new THREE.SphereGeometry(1, 36, 24);
  const cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 16);

  const meshes = new Map<
    string,
    {
      mesh: THREE.Mesh;
      label: THREE.Sprite;
      dot: THREE.Mesh;
      vdwShell: THREE.Mesh;
      element: string;
    }
  >();
  const bonds = new Map<string, THREE.Mesh[][]>();

  const mechArrows = new CurvedMechanismArrows();
  root.add(mechArrows.group);

  for (const [id, a] of Object.entries(stage.atoms)) {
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

    const idxNum =
      showAtomIndices && a.element !== 'H' && a.displayLabel
        ? a.displayLabel.replace(/^[A-Za-z]+/, '')
        : undefined;

    const label = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: getElementSpriteTexture(a.element, 0, idxNum),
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

    root.add(mesh, label, dot, vdwShell);
    meshes.set(id, { mesh, label, dot, vdwShell, element: a.element });
  }

  const cleavageFX = new BondCleavageFX();
  root.add(cleavageFX.group);

  for (const [k, b] of Object.entries(stage.bonds)) {
    const maxOrd = Math.max(1, b.startOrder || 0, b.endOrder || 0, b.order || 1);
    const strands: THREE.Mesh[][] = [];
    for (let s = 0; s < maxOrd; s++) {
      const pair = b.atoms.map(
        (id) =>
          new THREE.Mesh(
            cylinderGeo,
            new THREE.MeshStandardMaterial({
              color: new THREE.Color(getElementColor(stage.atoms[id].element)),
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

  const worldToScreen = (position: [number, number, number]) => {
    const v = new THREE.Vector3(...position);
    root.localToWorld(v);
    v.project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * width,
      y: (-0.5 * v.y + 0.5) * height,
    };
  };

  const axis = new THREE.Vector3(0, 1, 0);

  const updateAndRender = (
    renderer: THREE.WebGLRenderer,
    state: FreeSampledFrame,
    prog: number,
    simTimeSec: number
  ) => {
    root.rotation.set(rotation.x, rotation.y, 0);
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
      obj.mesh.position.fromArray(a.position);
      const meshMat = obj.mesh.material as THREE.MeshStandardMaterial;
      meshMat.opacity = a.opacity;
      meshMat.depthWrite = a.opacity > 0.7;
      obj.mesh.castShadow = a.opacity > 0.7;

      obj.vdwShell.position.copy(obj.mesh.position);
      const isVdwVisible = showVdwShell && a.opacity > 0.05;
      obj.vdwShell.visible = isVdwVisible;
      if (isVdwVisible) {
        (obj.vdwShell.material as THREE.MeshBasicMaterial).opacity = a.opacity * 0.22;
      }

      obj.label.position.copy(obj.mesh.position).addScaledVector(front, radius + 0.02);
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
        const pulse = 0.075 * (1 + 0.32 * Math.sin(simTimeSec * 9.0));
        obj.dot.scale.setScalar(pulse);
      }
    }

    let activeCleavage: ActiveBondCleavage | null = null;
    let minTsDelta = Infinity;

    for (const [k, strands] of bonds) {
      const b = state.bonds[k];
      if (!b || b.weight < 0.01 || b.opacity < 0.02) {
        strands.forEach((pair) => pair.forEach((m) => (m.visible = false)));
        continue;
      }
      const a = new THREE.Vector3(...state.atoms[b.atoms[0]].position);
      const z = new THREE.Vector3(...state.atoms[b.atoms[1]].position);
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

    cleavageFX.update(activeCleavage, simTimeSec * 1.8);

    const arrowOpacity = Math.sin(Math.min(prog, 1) * Math.PI);
    const arrowSpecs: ArrowSpec[] = [];
    if (arrowOpacity > 0.02) {
      const atomList = Object.entries(state.atoms);
      const radicals = atomList.filter(([_, a]) => a.opacity > 0.5 && a.radical > 0.05);
      let arrowIdx = 0;

      for (const [k, b] of Object.entries(state.bonds)) {
        const sw = b.strandWeights && b.strandWeights.length ? b.strandWeights : [b.weight];
        const hasActiveStrand = sw.some((w) => w > 0.02 && w < 0.95);
        if (
          hasActiveStrand &&
          state.atoms[b.atoms[0]] &&
          state.atoms[b.atoms[1]]
        ) {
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
            {
              id: `free_cleave_1_${k}`,
              start: mid,
              end: p1,
              curveHeight: 0.36,
              color: 0x38bdf8,
              pulsePhase: 0.35,
            },
            {
              id: `free_cleave_2_${k}`,
              start: mid,
              end: p2,
              curveHeight: 0.36,
              color: 0x38bdf8,
              pulsePhase: 0.7,
            }
          );
          arrowIdx++;
          if (arrowIdx >= 3) break;
        }
      }
    }

    mechArrows.update(arrowSpecs, simTimeSec * 1.8, showArrows, arrowOpacity);

    root.updateMatrixWorld(true);
    renderer.render(scene, camera);
  };

  const dispose = () => {
    mechArrows.dispose();
    cleavageFX.dispose();
    sphereGeo.dispose();
    cylinderGeo.dispose();
    meshes.forEach((m) => {
      (m.mesh.material as THREE.Material).dispose();
      m.label.material.dispose();
      (m.dot.material as THREE.Material).dispose();
      (m.vdwShell.material as THREE.Material).dispose();
    });
    bonds.forEach((strands) => {
      strands.forEach((pair) => pair.forEach((m) => (m.material as THREE.Material).dispose()));
    });
  };

  return { scene, camera, root, updateAndRender, worldToScreen, dispose };
}

/**
 * Draw the complete composited frame: background + WebGL 3D scene + molecule labels + HUD overlays.
 */
function composeFrame(
  ctx: CanvasRenderingContext2D,
  webglCanvas: HTMLCanvasElement,
  rig: StageSceneRig,
  stage: CompiledFreeStage,
  sampled: FreeSampledFrame,
  stageIndex: number,
  totalStages: number,
  stageProgress: number,
  overallProgress: number,
  width: number,
  height: number
) {
  // 1. Clean laboratory gradient background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, '#f8fafc');
  bgGrad.addColorStop(0.55, '#ffffff');
  bgGrad.addColorStop(1, '#eef2f6');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient radial spotlight behind molecules
  const radGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.52,
    40,
    width * 0.5,
    height * 0.52,
    width * 0.45
  );
  radGrad.addColorStop(0, 'rgba(56, 189, 248, 0.06)');
  radGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Composite WebGL 3D rendering
  ctx.drawImage(webglCanvas, 0, 0, width, height);

  // 3. Molecule 3D projected labels
  const labelList = stageProgress < 0.52 ? stage.reactantLabels : stage.productLabels;
  for (const inst of labelList) {
    const validIds = inst.atomIds.filter((id) => sampled.atoms[id]);
    if (!validIds.length) continue;
    const positions = validIds.map((id) => rig.worldToScreen(sampled.atoms[id].position));
    const cx = positions.reduce((s, p) => s + p.x, 0) / positions.length;
    const bottom = Math.max(...positions.map((p) => p.y));
    const maxRadius = Math.max(...validIds.map((id) => getElementRadius(sampled.atoms[id].element)));
    const offset = (maxRadius * height) / (rig.camera.top - rig.camera.bottom) + 18;

    const labelX = Math.max(96, Math.min(width - 96, cx));
    const labelY = Math.min(height - 96, Math.max(130, bottom + offset));

    ctx.save();
    ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const formulaEstW = ctx.measureText(inst.formula).width + 14;
    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const nameW = ctx.measureText(inst.name).width;
    const boxW = Math.max(formulaEstW, nameW, 56) + 22;
    const boxH = 38;

    drawRoundedRect(ctx, labelX - boxW / 2, labelY - 16, boxW, boxH, 10);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();

    drawFormulaText(ctx, inst.formula, labelX, labelY, 15, '700', '#0f172a', 'center');

    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(inst.name, labelX, labelY + 15);
    ctx.restore();
  }

  // 4. Top Overlay Header Card (Stage Title + Equation + Process Nature + Conditions)
  ctx.save();
  const headerPadX = 28;
  const headerPadY = 20;

  // Step counter pill
  const stepTag = `STAGE ${String(stageIndex + 1).padStart(2, '0')} / ${String(totalStages).padStart(2, '0')}`;
  ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace';
  const stepTagW = ctx.measureText(stepTag).width + 20;
  drawRoundedRect(ctx, headerPadX, headerPadY, stepTagW, 26, 13);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(stepTag, headerPadX + 10, headerPadY + 13);

  let badgeX = headerPadX + stepTagW + 10;

  // Process nature pill
  const natureLabel =
    stage.processType === 'approach'
      ? 'Physical Process · Spatial Approach'
      : stage.processType === 'excitation'
      ? 'Physical Process · Energy Excitation'
      : 'Chemical Reaction · Bond Reorganization';
  const natureBg =
    stage.processType === 'approach'
      ? 'rgba(14, 165, 233, 0.14)'
      : stage.processType === 'excitation'
      ? 'rgba(245, 158, 11, 0.16)'
      : 'rgba(16, 185, 129, 0.14)';
  const natureFg =
    stage.processType === 'approach'
      ? '#0369a1'
      : stage.processType === 'excitation'
      ? '#b45309'
      : '#047857';

  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const natureW = ctx.measureText(natureLabel).width + 20;
  drawRoundedRect(ctx, badgeX, headerPadY, natureW, 26, 13);
  ctx.fillStyle = natureBg;
  ctx.fill();
  ctx.fillStyle = natureFg;
  ctx.fillText(natureLabel, badgeX + 10, headerPadY + 13);
  badgeX += natureW + 10;

  // Physical Condition Pill (UV / Heat)
  if (stage.condition === 'uv' || stage.condition === 'heat') {
    const condLabel = stage.condition === 'uv' ? 'hν  UV Light' : 'Δ  Thermal Heat';
    const condBg = stage.condition === 'uv' ? 'rgba(245, 158, 11, 0.18)' : 'rgba(239, 68, 68, 0.15)';
    const condFg = stage.condition === 'uv' ? '#b45309' : '#b91c1c';
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const condW = ctx.measureText(condLabel).width + 20;
    drawRoundedRect(ctx, badgeX, headerPadY, condW, 26, 13);
    ctx.fillStyle = condBg;
    ctx.fill();
    ctx.fillStyle = condFg;
    ctx.fillText(condLabel, badgeX + 10, headerPadY + 13);
    badgeX += condW + 10;
  }

  // Solvent / Medium Pill
  if (stage.solvent) {
    const solvLabel = `Solvent: ${stage.solvent}`;
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const solvW = ctx.measureText(solvLabel).width + 20;
    drawRoundedRect(ctx, badgeX, headerPadY, solvW, 26, 13);
    ctx.fillStyle = 'rgba(124, 58, 237, 0.14)';
    ctx.fill();
    ctx.fillStyle = '#6d28d9';
    ctx.fillText(solvLabel, badgeX + 10, headerPadY + 13);
  }

  // Stage Title
  ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(stage.name, headerPadX, headerPadY + 58);

  // Reaction Equation with subscripts
  drawFormulaText(
    ctx,
    stage.equationText,
    headerPadX,
    headerPadY + 86,
    18,
    '600',
    '#334155',
    'left'
  );

  // 5. Top-Right Element Legend
  const uniqueElements = [...new Set(Object.values(stage.atoms).map((a) => a.element))];
  let legendX = width - headerPadX;
  const legendY = headerPadY + 14;
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.textBaseline = 'middle';

  // Radical legend on far right
  const radText = 'Unpaired e⁻';
  const radTextW = ctx.measureText(radText).width;
  legendX -= radTextW;
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'left';
  ctx.fillText(radText, legendX, legendY);
  legendX -= 12;
  ctx.beginPath();
  ctx.arc(legendX, legendY, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#dc2626';
  ctx.fill();
  legendX -= 18;

  for (let i = uniqueElements.length - 1; i >= 0; i--) {
    const el = uniqueElements[i];
    const elW = ctx.measureText(el).width;
    legendX -= elW;
    ctx.fillStyle = '#334155';
    ctx.fillText(el, legendX, legendY);
    legendX -= 12;
    ctx.beginPath();
    ctx.arc(legendX, legendY, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = getElementColorHex(el);
    ctx.fill();
    if (el === 'H') {
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    legendX -= 16;
  }

  // 6. Bottom Status & Progress Bar
  const barY = height - 48;
  const barW = width - headerPadX * 2;
  const barH = 6;

  // Phase hint text
  ctx.font = '500 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(getPhaseHint(stage, stageProgress), headerPadX, barY - 10);

  // Stage percentage on right
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(stageProgress * 100)}%`, width - headerPadX, barY - 10);

  // Progress track
  drawRoundedRect(ctx, headerPadX, barY, barW, barH, 3);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.fill();

  // Overall progress fill
  const fillW = Math.max(6, barW * Math.min(1, Math.max(0, overallProgress)));
  drawRoundedRect(ctx, headerPadX, barY, fillW, barH, 3);
  ctx.fillStyle = '#2563eb';
  ctx.fill();

  // Stage boundary ticks on the progress bar
  if (totalStages > 1) {
    for (let s = 1; s < totalStages; s++) {
      const tickX = headerPadX + (barW * s) / totalStages;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(tickX - 1, barY, 2, barH);
    }
  }

  ctx.restore();
}

/**
 * Probe WebCodecs VideoEncoder support for H.264 MP4.
 */
async function findSupportedAvcConfig(
  width: number,
  height: number,
  fps: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  const codecs = ['avc1.42001f', 'avc1.4d0028', 'avc1.640028', 'avc1.42E01E'];
  for (const codec of codecs) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 4_500_000,
      framerate: fps,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) {
        return config;
      }
    } catch {
      // Try next profile
    }
  }
  return null;
}

/**
 * Primary Engine (Plan B): Deterministic frame-by-frame WebCodecs + mp4-muxer export.
 */
async function exportWithWebCodecs(
  options: Required<
    Pick<VideoExportOptions, 'stages' | 'speed' | 'width' | 'height' | 'fps' | 'rotation' | 'zoom' | 'showArrows' | 'showVdwShell' | 'showAtomIndices'>
  >,
  encoderConfig: VideoEncoderConfig,
  webglRenderer: THREE.WebGLRenderer,
  compositeCanvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  signal?: AbortSignal,
  onProgress?: (info: VideoExportProgress) => void
): Promise<VideoExportResult> {
  const { stages, speed, width, height, fps, rotation, zoom, showArrows, showVdwShell, showAtomIndices } = options;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(encoderConfig);

  // Precompute frame counts per stage
  const stagePlans = stages.map((st) => {
    const activeSec = (st.duration || 2.8) / speed;
    const totalSec = LEAD_IN_SEC + activeSec + HOLD_OUT_SEC;
    const totalFrames = Math.max(1, Math.round(totalSec * fps));
    return { stage: st, activeSec, totalSec, totalFrames };
  });

  const grandTotalFrames = stagePlans.reduce((sum, p) => sum + p.totalFrames, 0);
  const frameDurationUs = Math.round(1_000_000 / fps);
  let globalFrameIndex = 0;

  try {
    for (let sIdx = 0; sIdx < stagePlans.length; sIdx++) {
      const plan = stagePlans[sIdx];
      const rig = createStageSceneRig(
        plan.stage,
        width,
        height,
        rotation,
        zoom,
        showArrows,
        showVdwShell,
        showAtomIndices
      );

      try {
        for (let f = 0; f < plan.totalFrames; f++) {
          if (signal?.aborted) {
            throw new DOMException('Export cancelled by user', 'AbortError');
          }
          if (encodeError) {
            throw encodeError;
          }

          const localSec = f / fps;
          let stageProg = 0;
          if (localSec <= LEAD_IN_SEC) {
            stageProg = 0;
          } else if (localSec < LEAD_IN_SEC + plan.activeSec) {
            stageProg = (localSec - LEAD_IN_SEC) / plan.activeSec;
          } else {
            stageProg = 1;
          }

          const simTimeSec = globalFrameIndex / fps;
          const sampled = sampleFreeStage(plan.stage, stageProg);
          rig.updateAndRender(webglRenderer, sampled, stageProg, simTimeSec);

          const overallProg = (globalFrameIndex + 1) / grandTotalFrames;
          composeFrame(
            ctx,
            webglRenderer.domElement,
            rig,
            plan.stage,
            sampled,
            sIdx,
            stagePlans.length,
            stageProg,
            overallProg,
            width,
            height
          );

          const videoFrame = new VideoFrame(compositeCanvas, {
            timestamp: globalFrameIndex * frameDurationUs,
            duration: frameDurationUs,
          });

          const isKeyFrame = f === 0 || globalFrameIndex % (fps * 2) === 0;
          encoder.encode(videoFrame, { keyFrame: isKeyFrame });
          videoFrame.close();

          globalFrameIndex++;

          // Backpressure & UI yield every few frames
          if (encoder.encodeQueueSize > 8 || globalFrameIndex % 4 === 0) {
            onProgress?.({
              percent: Math.min(99, Math.round((globalFrameIndex / grandTotalFrames) * 100)),
              stageIndex: sIdx,
              totalStages: stagePlans.length,
              stageName: plan.stage.name,
              engine: 'webcodecs',
              phase: 'rendering',
            });
            while (encoder.encodeQueueSize > 8) {
              await new Promise((r) => setTimeout(r, 8));
              if (signal?.aborted) {
                throw new DOMException('Export cancelled by user', 'AbortError');
              }
            }
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      } finally {
        rig.dispose();
      }
    }

    onProgress?.({
      percent: 99,
      stageIndex: stages.length - 1,
      totalStages: stages.length,
      stageName: stages[stages.length - 1].name,
      engine: 'webcodecs',
      phase: 'finalizing',
    });

    await encoder.flush();
    encoder.close();
    muxer.finalize();

    if (encodeError) {
      throw encodeError;
    }

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    return {
      blob,
      filename: `reaction-animation-${Date.now()}.mp4`,
      mimeType: 'video/mp4',
      engine: 'webcodecs',
      durationSec: grandTotalFrames / fps,
    };
  } catch (err) {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * Fallback Engine (Plan A): Offscreen 2D Composite Canvas + MediaRecorder.
 */
async function exportWithMediaRecorder(
  options: Required<
    Pick<VideoExportOptions, 'stages' | 'speed' | 'width' | 'height' | 'fps' | 'rotation' | 'zoom' | 'showArrows' | 'showVdwShell' | 'showAtomIndices'>
  >,
  webglRenderer: THREE.WebGLRenderer,
  compositeCanvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  signal?: AbortSignal,
  onProgress?: (info: VideoExportProgress) => void
): Promise<VideoExportResult> {
  const { stages, speed, width, height, fps, rotation, zoom, showArrows, showVdwShell, showAtomIndices } = options;

  if (typeof MediaRecorder === 'undefined' || !compositeCanvas.captureStream) {
    throw new Error('This browser does not support video recording APIs.');
  }

  const mimeCandidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];

  const chosen =
    mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime)) || {
      mime: 'video/webm',
      ext: 'webm',
    };

  const stream = compositeCanvas.captureStream(fps);
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: chosen.mime,
    videoBitsPerSecond: 4_500_000,
  });

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  const stopPromise = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (ev: any) =>
      reject(new Error(ev?.error?.message || 'MediaRecorder error'));
  });

  const stagePlans = stages.map((st) => {
    const activeSec = (st.duration || 2.8) / speed;
    const totalSec = LEAD_IN_SEC + activeSec + HOLD_OUT_SEC;
    return { stage: st, activeSec, totalSec };
  });
  const grandTotalSec = stagePlans.reduce((sum, p) => sum + p.totalSec, 0);

  recorder.start(250);
  let elapsedBeforeStage = 0;

  try {
    for (let sIdx = 0; sIdx < stagePlans.length; sIdx++) {
      const plan = stagePlans[sIdx];
      const rig = createStageSceneRig(
        plan.stage,
        width,
        height,
        rotation,
        zoom,
        showArrows,
        showVdwShell,
        showAtomIndices
      );

      try {
        const startPerf = performance.now();
        await new Promise<void>((resolve, reject) => {
          const tick = () => {
            if (signal?.aborted) {
              reject(new DOMException('Export cancelled by user', 'AbortError'));
              return;
            }
            const localSec = (performance.now() - startPerf) / 1000;
            const clampedLocal = Math.min(localSec, plan.totalSec);

            let stageProg = 0;
            if (clampedLocal <= LEAD_IN_SEC) {
              stageProg = 0;
            } else if (clampedLocal < LEAD_IN_SEC + plan.activeSec) {
              stageProg = (clampedLocal - LEAD_IN_SEC) / plan.activeSec;
            } else {
              stageProg = 1;
            }

            const totalElapsed = elapsedBeforeStage + clampedLocal;
            const sampled = sampleFreeStage(plan.stage, stageProg);
            rig.updateAndRender(webglRenderer, sampled, stageProg, totalElapsed);

            composeFrame(
              ctx,
              webglRenderer.domElement,
              rig,
              plan.stage,
              sampled,
              sIdx,
              stagePlans.length,
              stageProg,
              Math.min(1, totalElapsed / grandTotalSec),
              width,
              height
            );

            onProgress?.({
              percent: Math.min(99, Math.round((totalElapsed / grandTotalSec) * 100)),
              stageIndex: sIdx,
              totalStages: stagePlans.length,
              stageName: plan.stage.name,
              engine: 'mediarecorder',
              phase: 'rendering',
            });

            if (localSec >= plan.totalSec) {
              resolve();
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        });
      } finally {
        rig.dispose();
      }
      elapsedBeforeStage += plan.totalSec;
    }

    onProgress?.({
      percent: 99,
      stageIndex: stages.length - 1,
      totalStages: stages.length,
      stageName: stages[stages.length - 1].name,
      engine: 'mediarecorder',
      phase: 'finalizing',
    });

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await stopPromise;
    stream.getTracks().forEach((t) => t.stop());

    const blob = new Blob(chunks, { type: chosen.mime });
    return {
      blob,
      filename: `reaction-animation-${Date.now()}.${chosen.ext}`,
      mimeType: chosen.mime,
      engine: 'mediarecorder',
      durationSec: grandTotalSec,
    };
  } catch (err) {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * Main Entry: Export all compiled Free Mode stages into a downloadable HD video file.
 * Uses WebCodecs + mp4-muxer (deterministic 60/30fps MP4) with automatic MediaRecorder fallback.
 */
export async function exportFreeStagesVideo(
  options: VideoExportOptions
): Promise<VideoExportResult> {
  if (!options.stages.length) {
    throw new Error('No stages available to export.');
  }

  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const fps = options.fps ?? 30;
  const speed = options.speed ?? 1;
  const rotation = options.rotation ?? { x: 0.14, y: 0.16 };
  const zoom = options.zoom ?? 1;
  const showArrows = options.showArrows ?? true;
  const showVdwShell = options.showVdwShell ?? false;
  const showAtomIndices = options.showAtomIndices ?? false;

  const normalized = {
    stages: options.stages,
    speed,
    width,
    height,
    fps,
    rotation,
    zoom,
    showArrows,
    showVdwShell,
    showAtomIndices,
  };

  // Dedicated offscreen WebGLRenderer (preserveDrawingBuffer: true for safe 2D drawImage)
  const webglRenderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  webglRenderer.setPixelRatio(1);
  webglRenderer.setSize(width, height, false);
  webglRenderer.outputColorSpace = THREE.SRGBColorSpace;
  webglRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  webglRenderer.toneMappingExposure = 0.95;
  webglRenderer.shadowMap.enabled = true;
  webglRenderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const compositeCanvas = document.createElement('canvas');
  compositeCanvas.width = width;
  compositeCanvas.height = height;
  const ctx = compositeCanvas.getContext('2d');
  if (!ctx) {
    webglRenderer.dispose();
    throw new Error('Failed to initialize 2D compositing context.');
  }

  try {
    const avcConfig = await findSupportedAvcConfig(width, height, fps);
    if (avcConfig) {
      try {
        return await exportWithWebCodecs(
          normalized,
          avcConfig,
          webglRenderer,
          compositeCanvas,
          ctx,
          options.signal,
          options.onProgress
        );
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err;
        // WebCodecs failed at runtime (e.g. hardware encoder unavailable) -> fall back seamlessly
        console.warn('WebCodecs export failed, falling back to MediaRecorder:', err);
      }
    }

    return await exportWithMediaRecorder(
      normalized,
      webglRenderer,
      compositeCanvas,
      ctx,
      options.signal,
      options.onProgress
    );
  } finally {
    webglRenderer.dispose();
  }
}

/**
 * Trigger browser file download for a generated video Blob.
 */
export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
