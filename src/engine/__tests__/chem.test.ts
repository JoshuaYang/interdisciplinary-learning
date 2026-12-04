import { describe, it, expect } from 'vitest';
import * as core from '../core';
import * as files from '../configFiles';
import * as deduction from '../deduction';
import * as freeEngine from '../freeReactionEngine';
import { PERIODIC_TABLE } from '../cpkPalette';
import { CHEM_DEFAULT_FILES } from '../defaultBundle';
import { createZipBlob } from '../zipExporter';
import { buildGuidedStudentDoc } from '../../store/useChemStore';
import { useFreeChemStore } from '../../store/useFreeChemStore';

const fullBundle = () => structuredClone(CHEM_DEFAULT_FILES);
const assembleDefault = () => files.assemble(fullBundle());

describe('Chem Engine & Deduction Suite', () => {
  it('validates and compiles the assembled default curriculum config', () => {
    const config = assembleDefault();
    const res = core.validate(config);
    expect(res.errors).toEqual([]);
    expect(res.states?.length).toBe(8);
  });

  it('rejects Br2 or HBr if geometry is tetrahedral instead of diatomic', () => {
    const bundle = fullBundle();
    const br2 = structuredClone(bundle.students.find((s) => s.formula === 'Br2')!);
    br2.geometry = 'tetrahedral';
    expect(() => files.structure(br2, bundle.catalog.Br2)).toThrow(/geometry/i);
  });

  it('accepts diatomic (and legacy linear) for Br2 and HBr, and trigonalPlanar for CH3·', () => {
    const bundle = fullBundle();
    const br2 = structuredClone(bundle.students.find((s) => s.formula === 'Br2')!);
    expect(br2.geometry).toBe('diatomic');
    const molBr2 = files.structure(br2, bundle.catalog.Br2);
    expect(molBr2.atoms.length).toBe(2);

    // Also verify legacy 'linear' compatibility for Br2
    const br2Legacy = structuredClone(br2);
    br2Legacy.geometry = 'linear';
    expect(files.structure(br2Legacy, bundle.catalog.Br2).atoms.length).toBe(2);

    const hbr = structuredClone(bundle.students.find((s) => s.formula === 'HBr')!);
    expect(hbr.geometry).toBe('diatomic');
    const molHbr = files.structure(hbr, bundle.catalog.HBr);
    expect(molHbr.atoms.length).toBe(2);

    const ch3 = structuredClone(bundle.students.find((s) => s.formula === 'CH3·')!);
    expect(ch3.geometry).toBe('trigonalPlanar');
    const molCh3 = files.structure(ch3, bundle.catalog.CH3);
    expect(molCh3.atoms.length).toBe(4);
  });

  it('measures bond lengths and bond angles accurately', () => {
    const config = assembleDefault();
    const ch4 = config.molecules.CH4;
    const cId = ch4.atoms.find((a) => a.element === 'C')!.id;
    const hAtoms = ch4.atoms.filter((a) => a.element === 'H');
    const chLen = core.measure(ch4, [cId, hAtoms[0].id]);
    expect(Math.abs(chLen - 1.09)).toBeLessThan(0.02);

    const hchAngle = core.measure(ch4, [hAtoms[0].id, cId, hAtoms[1].id]);
    expect(Math.abs(hchAngle - 109.47)).toBeLessThan(0.5);
  });

  it('interpolates 3D state smoothly between steps via sample()', () => {
    const config = assembleDefault();
    const res = core.validate(config);
    const states = res.states!;
    const frame0 = core.sample(config, states, 1, 0);
    const frameMid = core.sample(config, states, 1, 0.5);
    const frameEnd = core.sample(config, states, 1, 1);

    const atomKey = Object.keys(frame0.atoms)[0];
    expect(frame0.atoms[atomKey]).toBeDefined();
    expect(frameMid.atoms[atomKey]).toBeDefined();
    expect(frameEnd.atoms[atomKey]).toBeDefined();
  });

  it('verifies all 4 stages of the reaction pipeline including 3 termination reactions', () => {
    const validData = {
      initiation: { reactants: ['Br2'], products: ['Br', 'Br'] },
      propagation1: { reactants: ['CH4', 'Br'], products: ['CH3', 'HBr'] },
      propagation2: { reactants: ['CH3', 'Br2'], products: ['CH3Br', 'Br'] },
      termination: {
        reactions: [
          { reactants: ['CH3', 'Br'], products: ['CH3Br'] },
          { reactants: ['Br', 'Br'], products: ['Br2'] },
          { reactants: ['CH3', 'CH3'], products: ['CH3CH3'] },
        ],
      },
    };
    const res = deduction.verifyPipeline(validData);
    expect(res.ok).toBe(true);
  });

  it('detects duplicate coupling equations or wrong products in termination stage', () => {
    const dupData = {
      initiation: { reactants: ['Br2'], products: ['Br', 'Br'] },
      propagation1: { reactants: ['CH4', 'Br'], products: ['CH3', 'HBr'] },
      propagation2: { reactants: ['CH3', 'Br2'], products: ['CH3Br', 'Br'] },
      termination: {
        reactions: [
          { reactants: ['Br', 'Br'], products: ['Br2'] },
          { reactants: ['Br', 'Br'], products: ['Br2'] },
          { reactants: ['CH3', 'CH3'], products: ['CH3CH3'] },
        ],
      },
    };
    const res = deduction.verifyPipeline(dupData);
    expect(res.ok).toBe(false);
    expect(res.errorStage).toBe('termination');
    expect(res.hint).toMatch(/Duplicate/i);
  });

  it('verifies step deduction questions accurately', () => {
    expect(deduction.verify(0, {}).ok).toBe(true);
    expect(
      deduction.verify(1, {
        phase: 'Initiation',
        equation: 'Br₂ → 2 Br·',
        breakBond: 'Br—Br',
        formBond: 'None',
      }).ok
    ).toBe(true);
    expect(
      deduction.verify(1, {
        phase: 'Propagation ①',
        equation: 'Br₂ → 2 Br·',
        breakBond: 'Br—Br',
        formBond: 'None',
      }).ok
    ).toBe(false);
  });

  it('provides all 118 elements in PERIODIC_TABLE and builds universal 3D molecules & animations', () => {
    expect(PERIODIC_TABLE.length).toBe(118);

    // Build multi-center ethane (CH3CH3) from topology nodes + bonds
    const ethaneDoc = {
      name: 'Ethane',
      formula: 'CH3CH3',
      geometry: 'tetrahedral',
      hybridization: 'sp3',
      bondLengths: { 'C-C': 1.54, 'C-H': 1.09 },
      bondAngles: { 'H-C-H': 109.5, 'H-C-C': 109.5 },
      nodes: [
        { id: 'c1', element: 'C', radical: 0 },
        { id: 'c2', element: 'C', radical: 0 },
        { id: 'h1', element: 'H', radical: 0 },
        { id: 'h2', element: 'H', radical: 0 },
        { id: 'h3', element: 'H', radical: 0 },
        { id: 'h4', element: 'H', radical: 0 },
        { id: 'h5', element: 'H', radical: 0 },
        { id: 'h6', element: 'H', radical: 0 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'c2', order: 1, length: 1.54 },
        { id: 'b2', from: 'c1', to: 'h1', order: 1, length: 1.09 },
        { id: 'b3', from: 'c1', to: 'h2', order: 1, length: 1.09 },
        { id: 'b4', from: 'c1', to: 'h3', order: 1, length: 1.09 },
        { id: 'b5', from: 'c2', to: 'h4', order: 1, length: 1.09 },
        { id: 'b6', from: 'c2', to: 'h5', order: 1, length: 1.09 },
        { id: 'b7', from: 'c2', to: 'h6', order: 1, length: 1.09 },
      ],
    };
    // Test Ethylene C2H4 with C-C-H angle set to 119 deg
    const ethyleneDoc119 = {
      name: 'Ethylene',
      formula: 'C2H4',
      geometry: 'Atomic (Single Atom)',
      hybridization: 'none',
      bondLengths: { 'C-C': 1.54, 'C-H': 1.09 },
      bondAngles: { 'C-C-H': 121, 'H-C-H': 120 },
      nodes: [
        { id: 'c1', element: 'C' },
        { id: 'c2', element: 'C' },
        { id: 'h1', element: 'H' },
        { id: 'h2', element: 'H' },
        { id: 'h3', element: 'H' },
        { id: 'h4', element: 'H' },
      ],
      bonds: [
        { id: 'b_cc', from: 'c1', to: 'c2', order: 2, length: 1.54 },
        { id: 'b_ch1', from: 'c1', to: 'h1', order: 1, length: 1.09 },
        { id: 'b_ch2', from: 'c1', to: 'h2', order: 1, length: 1.09 },
        { id: 'b_ch3', from: 'c2', to: 'h3', order: 1, length: 1.09 },
        { id: 'b_ch4', from: 'c2', to: 'h4', order: 1, length: 1.09 },
      ],
    };
    const c2h4Mol = freeEngine.buildUniversalMolecule(ethyleneDoc119);
    expect(c2h4Mol.atoms.length).toBe(6);
    // Measure C-C-H angles (exact analytical placement = 121.00 deg)
    const ang1 = core.measure(c2h4Mol, ['c2', 'c1', 'h1']);
    const ang2 = core.measure(c2h4Mol, ['c2', 'c1', 'h2']);
    expect(Math.abs(ang1 - 121)).toBeLessThan(0.05);
    expect(Math.abs(ang2 - 121)).toBeLessThan(0.05);

    // Test extreme angle 170 deg on Ethylene
    const c2h4Mol170 = freeEngine.buildUniversalMolecule({
      ...ethyleneDoc119,
      bondAngles: { 'C-C-H': 170, 'H-C-H': 20 },
    });
    expect(Math.abs(core.measure(c2h4Mol170, ['c2', 'c1', 'h1']) - 170)).toBeLessThan(0.05);
    expect(Math.abs(core.measure(c2h4Mol170, ['h1', 'c1', 'h2']) - 20)).toBeLessThan(0.05);
    // Check all atoms are planar (Z coordinate absolute value close to 0)
    for (const a of c2h4Mol.atoms) {
      expect(Math.abs(a.position[2])).toBeLessThan(0.05);
    }
    // Check that H1 and H2 are separated and symmetric, NOT collapsed
    const h1 = c2h4Mol.atoms.find((a) => a.id === 'h1')!;
    const h2 = c2h4Mol.atoms.find((a) => a.id === 'h2')!;
    const hDist = Math.hypot(
      h1.position[0] - h2.position[0],
      h1.position[1] - h2.position[1],
      h1.position[2] - h2.position[2]
    );
    expect(hDist).toBeGreaterThan(1.5); // Should be around 1.88 A, never 0!

    const ethaneMol = freeEngine.buildUniversalMolecule(ethaneDoc);
    expect(ethaneMol.atoms.length).toBe(8);
    expect(ethaneMol.bonds.length).toBe(7);
    const ccLen = core.measure(ethaneMol, ['c1', 'c2']);
    expect(Math.abs(ccLen - 1.54)).toBeLessThan(0.01);

    // Build CH3· radical and compile a stage: 2 CH3· -> CH3CH3
    const ch3Doc = {
      name: 'Methyl Radical',
      formula: 'CH3·',
      geometry: 'trigonalPlanar',
      hybridization: 'sp2',
      bondLengths: { 'C-H': 1.08 },
      bondAngles: { 'H-C-H': 120 },
      nodes: [
        { id: 'c1', element: 'C', radical: 1 },
        { id: 'h1', element: 'H', radical: 0 },
        { id: 'h2', element: 'H', radical: 0 },
        { id: 'h3', element: 'H', radical: 0 },
      ],
      bonds: [
        { id: 'b1', from: 'c1', to: 'h1', order: 1, length: 1.08 },
        { id: 'b2', from: 'c1', to: 'h2', order: 1, length: 1.08 },
        { id: 'b3', from: 'c1', to: 'h3', order: 1, length: 1.08 },
      ],
    };
    const ch3Mol = freeEngine.buildUniversalMolecule(ch3Doc);
    const compiled = freeEngine.compileFreeStages(
      [
        { id: 'm_ch3', doc: ch3Doc, mol: ch3Mol, formulaHtml: 'CH<sub>3</sub>·' },
        { id: 'm_c2h6', doc: ethaneDoc, mol: ethaneMol, formulaHtml: 'CH<sub>3</sub>CH<sub>3</sub>' },
      ],
      [
        {
          id: 'st_1',
          name: 'Methyl Radical Coupling to Ethane',
          reactants: ['m_ch3', 'm_ch3'],
          products: ['m_c2h6'],
        },
      ]
    );
    expect(compiled.length).toBe(1);
    expect(compiled[0].formedBondLabels).toContain('C—C');

    const f0 = freeEngine.sampleFreeStage(compiled[0], 0);
    const fMid = freeEngine.sampleFreeStage(compiled[0], 0.5);
    const fEnd = freeEngine.sampleFreeStage(compiled[0], 1);
    expect(Object.keys(f0.atoms).length).toBe(8);
    expect(Object.keys(fMid.atoms).length).toBe(8);
    expect(Object.keys(fEnd.atoms).length).toBe(8);
  });

  it('packs multiple JSON files into a valid ZIP archive blob', async () => {
    const blob = createZipBlob([
      { fileName: '01-CH4.json', content: '{"formula":"CH4"}' },
      { fileName: '02-Br2.json', content: '{"formula":"Br2"}' },
    ]);
    expect(blob.type).toBe('application/zip');
    expect(blob.size).toBeGreaterThan(100);
    const buf = new DataView(await blob.arrayBuffer());
    expect(buf.getUint32(0, true)).toBe(0x04034b50); // PK\x03\x04 local file header
  });

  it('guarantees all 6 guided curriculum molecules pass validation when saved from builderDoc', () => {
    const bundle = fullBundle();
    // Simulate what the builder modal exports for each of the 6 slots
    const builderOutputs: Record<string, any> = {
      CH4: {
        name: 'Methane',
        formula: 'CH4',
        geometry: 'regularTetrahedral',
        hybridization: 'sp3',
        bondLengths: { 'C-H': 1.087, 'H-C': 1.087 },
        bondAngles: { 'H-C-H': 109.471 },
        description: 'Methane',
        nodes: [
          { id: 'c', element: 'C', radical: 0 },
          { id: 'h1', element: 'H', radical: 0 },
          { id: 'h2', element: 'H', radical: 0 },
          { id: 'h3', element: 'H', radical: 0 },
          { id: 'h4', element: 'H', radical: 0 },
        ],
        bonds: [
          { id: 'b1', from: 'c', to: 'h1', order: 1 },
          { id: 'b2', from: 'c', to: 'h2', order: 1 },
          { id: 'b3', from: 'c', to: 'h3', order: 1 },
          { id: 'b4', from: 'c', to: 'h4', order: 1 },
        ],
      },
      CH3: {
        name: 'Methyl Radical',
        formula: 'CH3·',
        geometry: 'trigonalPlanar',
        hybridization: 'sp2',
        bondLengths: { 'C-H': 1.079, 'H-C': 1.079 },
        bondAngles: { 'H-C-H': 120 },
        description: 'Methyl Radical',
        nodes: [
          { id: 'c', element: 'C', radical: 1 },
          { id: 'h1', element: 'H', radical: 0 },
          { id: 'h2', element: 'H', radical: 0 },
          { id: 'h3', element: 'H', radical: 0 },
        ],
        bonds: [
          { id: 'b1', from: 'c', to: 'h1', order: 1 },
          { id: 'b2', from: 'c', to: 'h2', order: 1 },
          { id: 'b3', from: 'c', to: 'h3', order: 1 },
        ],
      },
      CH3Br: {
        name: 'Bromomethane',
        formula: 'CH3Br',
        geometry: 'tetrahedral',
        hybridization: 'sp3',
        bondLengths: { 'C-H': 1.09, 'C-Br': 1.939 },
        bondAngles: { 'H-C-H': 111.37, 'Br-C-H': 107.5, 'H-C-Br': 107.5 },
        description: 'Bromomethane',
        nodes: [
          { id: 'c', element: 'C', radical: 0 },
          { id: 'h1', element: 'H', radical: 0 },
          { id: 'h2', element: 'H', radical: 0 },
          { id: 'h3', element: 'H', radical: 0 },
          { id: 'br', element: 'Br', radical: 0 },
        ],
        bonds: [
          { id: 'b1', from: 'c', to: 'h1', order: 1 },
          { id: 'b2', from: 'c', to: 'h2', order: 1 },
          { id: 'b3', from: 'c', to: 'h3', order: 1 },
          { id: 'b4', from: 'c', to: 'br', order: 1 },
        ],
      },
      Br2: {
        name: 'Bromine',
        formula: 'Br2',
        geometry: 'diatomic',
        hybridization: 'none',
        bondLengths: { 'Br-Br': 2.281 },
        bondAngles: {},
        description: 'Bromine',
        nodes: [
          { id: 'br1', element: 'Br', radical: 0 },
          { id: 'br2', element: 'Br', radical: 0 },
        ],
        bonds: [{ id: 'b1', from: 'br1', to: 'br2', order: 1 }],
      },
      HBr: {
        name: 'Hydrogen Bromide',
        formula: 'HBr',
        geometry: 'diatomic',
        hybridization: 'none',
        bondLengths: { 'H-Br': 1.414, 'Br-H': 1.414 },
        bondAngles: {},
        description: 'Hydrogen Bromide',
        nodes: [
          { id: 'h', element: 'H', radical: 0 },
          { id: 'br', element: 'Br', radical: 0 },
        ],
        bonds: [{ id: 'b1', from: 'h', to: 'br', order: 1 }],
      },
      Br: {
        name: 'Bromine Radical',
        formula: 'Br·',
        geometry: 'atomic',
        hybridization: 'none',
        bondLengths: {},
        bondAngles: {},
        description: 'Bromine Radical',
        nodes: [{ id: 'br', element: 'Br', radical: 1 }],
        bonds: [],
      },
    };

    for (const [id, builderDoc] of Object.entries(builderOutputs)) {
      const guidedDoc = buildGuidedStudentDoc(builderDoc);
      const template = bundle.catalog[id];
      expect(template).toBeDefined();
      const mol = files.structure(guidedDoc, template);
      expect(mol).toBeDefined();
      expect(mol.atoms.length).toBe(builderDoc.nodes.length);
    }

    // Verify files.assemble succeeds with converted builder docs and with raw preset docs
    const studentDocsFromBuilder = Object.values(builderOutputs).map((d) => buildGuidedStudentDoc(d));
    const assembledFromBuilder = files.assemble({
      project: bundle.project,
      catalog: bundle.catalog,
      steps: bundle.steps,
      students: studentDocsFromBuilder,
    });
    expect(assembledFromBuilder.molecules.CH4).toBeDefined();

    const studentDocsFromPreset = bundle.students.map((d: any) => buildGuidedStudentDoc(d));
    const assembledFromPreset = files.assemble({
      project: bundle.project,
      catalog: bundle.catalog,
      steps: bundle.steps,
      students: studentDocsFromPreset,
    });
    expect(assembledFromPreset.molecules.CH4).toBeDefined();
  });

  it('correctly creates, saves, and appends new molecules in Free-Form Builder mode', () => {
    const newDoc = {
      name: 'Water',
      formula: 'H2O',
      geometry: 'bent',
      hybridization: 'sp3',
      bondLengths: { 'O-H': 0.96 },
      bondAngles: { 'H-O-H': 104.5 },
      nodes: [
        { id: 'o1', element: 'O', radical: 0, x: 250, y: 160 },
        { id: 'h1', element: 'H', radical: 0, x: 180, y: 220 },
        { id: 'h2', element: 'H', radical: 0, x: 320, y: 220 },
      ],
      bonds: [
        { id: 'b1', from: 'o1', to: 'h1', order: 1, length: 0.96 },
        { id: 'b2', from: 'o1', to: 'h2', order: 1, length: 0.96 },
      ],
    };

    const waterMol = freeEngine.buildUniversalMolecule(newDoc);
    expect(waterMol.atoms.length).toBe(3);
    expect(waterMol.bonds.length).toBe(2);
    expect(waterMol.formula).toBe('H2O');
  });

  it('verifies step 7 termination pathways and supports flexible valid answers', () => {
    // Step 7 has 3 valid pathways + all 3 pathways
    const resAll = deduction.verify(7, {
      phase: 'Termination',
      equation: 'Radical Coupling (All 3 Pathways)',
      breakBond: 'None',
      formBond: 'Br—Br, C—C, C—Br',
    });
    expect(resAll.ok).toBe(true);

    const resPathway1 = deduction.verify(7, {
      phase: 'Termination',
      equation: '2 Br· → Br₂ (Pathway 1: Bromine Coupling)',
      breakBond: 'None',
      formBond: 'Br—Br',
    });
    expect(resPathway1.ok).toBe(true);

    const resPathway2 = deduction.verify(7, {
      phase: 'Termination',
      equation: '2 CH₃· → CH₃—CH₃ (Pathway 2: Ethane Coupling)',
      breakBond: 'None',
      formBond: 'C—C',
    });
    expect(resPathway2.ok).toBe(true);

    const resPathway3 = deduction.verify(7, {
      phase: 'Termination',
      equation: 'CH₃· + Br· → CH₃Br (Pathway 3: Bromomethane Coupling)',
      breakBond: 'None',
      formBond: 'C—Br',
    });
    expect(resPathway3.ok).toBe(true);
  });

  it('correctly reorders reaction stages in Free Mode and updates active index', () => {
    // Prepare 3 test stages
    useFreeChemStore.setState({
      stages: [
        { id: 'st_1', name: 'Stage 1: Initiation', reactants: ['m_br2'], products: ['m_br'] },
        { id: 'st_2', name: 'Stage 2: Propagation', reactants: ['m_ch4'], products: ['m_ch3'] },
        { id: 'st_3', name: 'Stage 3: Termination', reactants: ['m_br', 'm_br'], products: ['m_br2'] },
      ],
      activeStageTab: 0,
    });

    // Move Stage 1 to position 2 (after Propagation)
    useFreeChemStore.getState().moveStage(0, 1);
    const updated1 = useFreeChemStore.getState();
    expect(updated1.stages[0].id).toBe('st_2');
    expect(updated1.stages[1].id).toBe('st_1');
    expect(updated1.stages[2].id).toBe('st_3');
    expect(updated1.activeStageTab).toBe(1);

    // Reorder st_3 (index 2) to index 0 (drag-and-drop to front)
    useFreeChemStore.getState().reorderStage(2, 0);
    const updated2 = useFreeChemStore.getState();
    expect(updated2.stages[0].id).toBe('st_3');
    expect(updated2.stages[1].id).toBe('st_2');
    expect(updated2.stages[2].id).toBe('st_1');
    expect(updated2.activeStageTab).toBe(2);
  });

  it('compiles physical process stages (approach and excitation) with zero bond cleavage', () => {
    const ch4Doc = {
      name: 'Methane',
      formula: 'CH4',
      geometry: 'regularTetrahedral',
      nodes: [
        { id: 'c', element: 'C', radical: 0 },
        { id: 'h1', element: 'H', radical: 0 },
        { id: 'h2', element: 'H', radical: 0 },
      ],
      bonds: [
        { id: 'b1', from: 'c', to: 'h1', order: 1 },
        { id: 'b2', from: 'c', to: 'h2', order: 1 },
      ],
    };
    const brDoc = {
      name: 'Bromine Radical',
      formula: 'Br·',
      geometry: 'atomic',
      nodes: [{ id: 'br', element: 'Br', radical: 1 }],
      bonds: [],
    };
    const ch4Mol = freeEngine.buildUniversalMolecule(ch4Doc);
    const brMol = freeEngine.buildUniversalMolecule(brDoc);

    const mols: freeEngine.FreeMoleculeItem[] = [
      { id: 'm_ch4', doc: ch4Doc, mol: ch4Mol, formulaHtml: 'CH<sub>4</sub>' },
      { id: 'm_br', doc: brDoc, mol: brMol, formulaHtml: 'Br·' },
    ];

    const stages: freeEngine.FreeStageDef[] = [
      {
        id: 'st_approach',
        name: 'Radical Approaches Methane',
        processType: 'approach',
        condition: 'none',
        reactants: ['m_br'],
        products: ['m_ch4'],
      },
      {
        id: 'st_uv',
        name: 'Bromine Photoexcitation',
        processType: 'excitation',
        condition: 'uv',
        reactants: ['m_ch4'],
        products: [],
      },
    ];

    const compiled = freeEngine.compileFreeStages(mols, stages);
    expect(compiled.length).toBe(2);

    // Verify Approach stage
    const s1 = compiled[0];
    expect(s1.processType).toBe('approach');
    expect(s1.brokenBondLabels).toEqual([]);
    expect(s1.formedBondLabels).toEqual([]);
    expect(s1.equationText).toContain('Spatial Approach');
    expect(Object.keys(s1.bonds).length).toBe(2); // C-H bonds stay intact!

    // Sample approach stage at progress 0 and 1
    const frame0 = freeEngine.sampleFreeStage(s1, 0);
    const frame1 = freeEngine.sampleFreeStage(s1, 1);
    expect(frame0.atoms.a_1).toBeDefined();
    expect(frame1.atoms.a_1).toBeDefined();

    // Verify Excitation stage
    const s2 = compiled[1];
    expect(s2.processType).toBe('excitation');
    expect(s2.condition).toBe('uv');
    expect(s2.brokenBondLabels).toEqual([]);
    expect(s2.formedBondLabels).toEqual([]);
    expect(s2.equationText).toContain('Photoexcitation');
  });

  it('preserves cyclohexene ring scaffold via MCS mapping and cleaves only the C=C pi-bond (2 -> 1)', () => {
    // Reactant 1: Cyclohexene (C1=C2 double bond, C3..C6 are CH2)
    const cyclohexeneDoc = {
      name: 'Cyclohexene',
      formula: 'C6H10',
      nodes: [
        { id: 'c1', element: 'C', radical: 0 },
        { id: 'c2', element: 'C', radical: 0 },
        { id: 'c3', element: 'C', radical: 0 },
        { id: 'c4', element: 'C', radical: 0 },
        { id: 'c5', element: 'C', radical: 0 },
        { id: 'c6', element: 'C', radical: 0 },
        { id: 'h1', element: 'H', radical: 0 },
        { id: 'h2', element: 'H', radical: 0 },
        { id: 'h3a', element: 'H', radical: 0 },
        { id: 'h3b', element: 'H', radical: 0 },
        { id: 'h4a', element: 'H', radical: 0 },
        { id: 'h4b', element: 'H', radical: 0 },
        { id: 'h5a', element: 'H', radical: 0 },
        { id: 'h5b', element: 'H', radical: 0 },
        { id: 'h6a', element: 'H', radical: 0 },
        { id: 'h6b', element: 'H', radical: 0 },
      ],
      bonds: [
        { id: 'b12', from: 'c1', to: 'c2', order: 2 },
        { id: 'b23', from: 'c2', to: 'c3', order: 1 },
        { id: 'b34', from: 'c3', to: 'c4', order: 1 },
        { id: 'b45', from: 'c4', to: 'c5', order: 1 },
        { id: 'b56', from: 'c5', to: 'c6', order: 1 },
        { id: 'b61', from: 'c6', to: 'c1', order: 1 },
        { id: 'bh1', from: 'c1', to: 'h1', order: 1 },
        { id: 'bh2', from: 'c2', to: 'h2', order: 1 },
        { id: 'bh3a', from: 'c3', to: 'h3a', order: 1 },
        { id: 'bh3b', from: 'c3', to: 'h3b', order: 1 },
        { id: 'bh4a', from: 'c4', to: 'h4a', order: 1 },
        { id: 'bh4b', from: 'c4', to: 'h4b', order: 1 },
        { id: 'bh5a', from: 'c5', to: 'h5a', order: 1 },
        { id: 'bh5b', from: 'c5', to: 'h5b', order: 1 },
        { id: 'bh6a', from: 'c6', to: 'h6a', order: 1 },
        { id: 'bh6b', from: 'c6', to: 'h6b', order: 1 },
      ],
    };

    // Product 1: Bromonium Ion with INTENTIONALLY SCRAMBLED carbon ordering (p3..p6 first, bridged carbons p1, p2 last!)
    const bromoniumDoc = {
      name: 'Bromonium Ion',
      formula: 'C6H10Br+',
      nodes: [
        { id: 'p4', element: 'C', radical: 0 },
        { id: 'p5', element: 'C', radical: 0 },
        { id: 'p6', element: 'C', radical: 0 },
        { id: 'p3', element: 'C', radical: 0 },
        { id: 'p2', element: 'C', radical: 0 },
        { id: 'p1', element: 'C', radical: 0 },
        { id: 'br_bridge', element: 'Br', radical: 0 },
        { id: 'ph1', element: 'H', radical: 0 },
        { id: 'ph2', element: 'H', radical: 0 },
        { id: 'ph3a', element: 'H', radical: 0 },
        { id: 'ph3b', element: 'H', radical: 0 },
        { id: 'ph4a', element: 'H', radical: 0 },
        { id: 'ph4b', element: 'H', radical: 0 },
        { id: 'ph5a', element: 'H', radical: 0 },
        { id: 'ph5b', element: 'H', radical: 0 },
        { id: 'ph6a', element: 'H', radical: 0 },
        { id: 'ph6b', element: 'H', radical: 0 },
      ],
      bonds: [
        { id: 'pb12', from: 'p1', to: 'p2', order: 1 },
        { id: 'pb23', from: 'p2', to: 'p3', order: 1 },
        { id: 'pb34', from: 'p3', to: 'p4', order: 1 },
        { id: 'pb45', from: 'p4', to: 'p5', order: 1 },
        { id: 'pb56', from: 'p5', to: 'p6', order: 1 },
        { id: 'pb61', from: 'p6', to: 'p1', order: 1 },
        { id: 'pb_br1', from: 'p1', to: 'br_bridge', order: 1 },
        { id: 'pb_br2', from: 'p2', to: 'br_bridge', order: 1 },
        { id: 'pbh1', from: 'p1', to: 'ph1', order: 1 },
        { id: 'pbh2', from: 'p2', to: 'ph2', order: 1 },
        { id: 'pbh3a', from: 'p3', to: 'ph3a', order: 1 },
        { id: 'pbh3b', from: 'p3', to: 'ph3b', order: 1 },
        { id: 'pbh4a', from: 'p4', to: 'ph4a', order: 1 },
        { id: 'pbh4b', from: 'p4', to: 'ph4b', order: 1 },
        { id: 'pbh5a', from: 'p5', to: 'ph5a', order: 1 },
        { id: 'pbh5b', from: 'p5', to: 'ph5b', order: 1 },
        { id: 'pbh6a', from: 'p6', to: 'ph6a', order: 1 },
        { id: 'pbh6b', from: 'p6', to: 'ph6b', order: 1 },
      ],
    };

    const br2Doc = {
      name: 'Bromine',
      formula: 'Br2',
      nodes: [
        { id: 'br1', element: 'Br', radical: 0 },
        { id: 'br2', element: 'Br', radical: 0 },
      ],
      bonds: [{ id: 'bb', from: 'br1', to: 'br2', order: 1 }],
    };

    const brMinusDoc = {
      name: 'Bromide Ion',
      formula: 'Br-',
      nodes: [{ id: 'br', element: 'Br', radical: 0, charge: -1 }],
      bonds: [],
    };

    const mRing = freeEngine.buildUniversalMolecule(cyclohexeneDoc);
    const mBr2 = freeEngine.buildUniversalMolecule(br2Doc);
    const mBromonium = freeEngine.buildUniversalMolecule(bromoniumDoc);
    const mBrMinus = freeEngine.buildUniversalMolecule(brMinusDoc);

    const compiled = freeEngine.compileFreeStages(
      [
        { id: 'm_ring', doc: cyclohexeneDoc, mol: mRing, formulaHtml: 'C<sub>6</sub>H<sub>10</sub>' },
        { id: 'm_br2', doc: br2Doc, mol: mBr2, formulaHtml: 'Br<sub>2</sub>' },
        { id: 'm_brom', doc: bromoniumDoc, mol: mBromonium, formulaHtml: 'C<sub>6</sub>H<sub>10</sub>Br+' },
        { id: 'm_brm', doc: brMinusDoc, mol: mBrMinus, formulaHtml: 'Br-' },
      ],
      [
        {
          id: 'st_bromonium',
          name: 'Bromonium Ion Formation',
          reactants: ['m_ring', 'm_br2'],
          products: ['m_brom', 'm_brm'],
        },
      ]
    );

    const stage = compiled[0];
    // Zero ring C-C sigma bonds should break! Only Br-Br and the C=C pi-bond should break.
    expect(stage.brokenBondLabels.sort()).toEqual(['Br—Br', 'C=C (π)']);
    expect(stage.formedBondLabels.sort()).toEqual(['Br—C', 'Br—C']);

    // Verify C=C bond has startOrder 2 -> endOrder 1 and strandWeights splits sigma (1) vs pi (cleaving)
    const piBond = Object.values(stage.bonds).find((b) => b.startOrder === 2 && b.endOrder === 1);
    expect(piBond).toBeDefined();

    const tsFrame = freeEngine.sampleFreeStage(stage, 0.4);
    const sampledPi = tsFrame.bonds[piBond!.key];
    expect(sampledPi.strandWeights.length).toBe(2);
    expect(sampledPi.strandWeights[0]).toBe(1); // sigma strand stays intact!
    expect(sampledPi.strandWeights[1]).toBeGreaterThan(0);
    expect(sampledPi.strandWeights[1]).toBeLessThan(1); // pi strand is actively cleaving!
  });
});
