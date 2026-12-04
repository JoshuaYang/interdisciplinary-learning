import React, { useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Atom,
  ChevronDown,
  ChevronUp,
  Droplets,
  Edit3,
  Flame,
  GripVertical,
  Link2,
  Move,
  Package,
  Plus,
  RotateCcw,
  Sun,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useFreeChemStore } from '../../store/useFreeChemStore';
import { useChemStore } from '../../store/useChemStore';
import type { FreeMoleculeItem } from '../../engine/freeReactionEngine';
import { ConfirmModal } from '../Common/ConfirmModal';

interface DraggableMolChipProps {
  item: FreeMoleculeItem;
  isSelected: boolean;
  onSelect: () => void;
}

const DraggableMolChip: React.FC<DraggableMolChipProps> = ({
  item,
  isSelected,
  onSelect,
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `free-pool-${item.id}`,
    data: { molId: item.id },
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', item.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      className={`mol-chip ${isSelected ? 'selected-for-place' : ''}`}
      style={{ opacity: isDragging ? 0.5 : 1 }}
      data-mol-id={item.id}
      onClick={onSelect}
    >
      <span
        className="mol-chip-formula"
        dangerouslySetInnerHTML={{ __html: item.formulaHtml }}
      />
      <span className="mol-chip-name">{item.mol.name}</span>
    </div>
  );
};

interface FreeDropZoneProps {
  stageId: string;
  role: 'reactants' | 'products';
  titleText: string;
  particles: string[];
  moleculesMap: Map<string, FreeMoleculeItem>;
}

const FreeDropZone: React.FC<FreeDropZoneProps> = ({
  stageId,
  role,
  titleText,
  particles,
  moleculesMap,
}) => {
  const selectedPoolMolId = useFreeChemStore((s) => s.selectedPoolMolId);
  const addMolToStageZone = useFreeChemStore((s) => s.addMolToStageZone);
  const removeMolFromStageZone = useFreeChemStore((s) => s.removeMolFromStageZone);
  const [nativeDragOver, setNativeDragOver] = useState(false);

  const { isOver, setNodeRef } = useDroppable({
    id: `free-zone:${stageId}:${role}`,
    data: { stageId, role },
  });

  const activeOver = isOver || nativeDragOver;

  return (
    <div
      ref={setNodeRef}
      className={`pipeline-dropzone ${activeOver ? 'dragover' : ''}`}
      data-stage-id={stageId}
      data-role={role}
      onDragOver={(e) => {
        e.preventDefault();
        setNativeDragOver(true);
      }}
      onDragLeave={() => setNativeDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setNativeDragOver(false);
        const molId = e.dataTransfer?.getData('text/plain');
        if (molId && moleculesMap.has(molId)) {
          addMolToStageZone(stageId, role, molId);
        }
      }}
      onClick={() => {
        if (selectedPoolMolId && moleculesMap.has(selectedPoolMolId)) {
          addMolToStageZone(stageId, role, selectedPoolMolId);
        }
      }}
    >
      <div className="dropzone-header">
        <span className="dropzone-title">{titleText}</span>
        <span className="dropzone-count">
          {particles.length
            ? `${particles.length} substance${particles.length > 1 ? 's' : ''}`
            : 'Empty'}
        </span>
      </div>

      <div className="dropzone-particles">
        <AnimatePresence mode="popLayout">
          {particles.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="dropzone-empty-prompt"
            >
              <span className="dropzone-empty-icon">＋</span>
              <span>Drag from the substance pool above or click to place</span>
            </motion.div>
          ) : (
            particles.map((molId, itemIdx) => {
              const item = moleculesMap.get(molId);
              return (
                <motion.div
                  key={`${molId}-${itemIdx}`}
                  layout
                  initial={{ scale: 0.82, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.7, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                  className="dropzone-particle-item"
                >
                  <span
                    className="particle-formula"
                    dangerouslySetInnerHTML={{
                      __html: item ? item.formulaHtml : molId,
                    }}
                  />
                  <span className="particle-name">{item ? item.mol.name : ''}</span>
                  <button
                    type="button"
                    className="particle-remove-btn"
                    title="Remove this substance"
                    aria-label="Remove this substance"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeMolFromStageZone(stageId, role, itemIdx);
                    }}
                  >
                    <X size={14} />
                  </button>
                </motion.div>
              );
            })
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export const FreePipelineScreen: React.FC = () => {
  const molecules = useFreeChemStore((s) => s.molecules);
  const stages = useFreeChemStore((s) => s.stages);
  const activeStageTab = useFreeChemStore((s) => s.activeStageTab);
  const selectedPoolMolId = useFreeChemStore((s) => s.selectedPoolMolId);

  const setActiveStageTab = useFreeChemStore((s) => s.setActiveStageTab);
  const setSelectedPoolMolId = useFreeChemStore((s) => s.setSelectedPoolMolId);
  const addStage = useFreeChemStore((s) => s.addStage);
  const removeStage = useFreeChemStore((s) => s.removeStage);
  const renameStage = useFreeChemStore((s) => s.renameStage);
  const setStageProcessType = useFreeChemStore((s) => s.setStageProcessType);
  const setStageCondition = useFreeChemStore((s) => s.setStageCondition);
  const setStageSolvent = useFreeChemStore((s) => s.setStageSolvent);
  const setStageAtomMapping = useFreeChemStore((s) => s.setStageAtomMapping);
  const compiledStages = useFreeChemStore((s) => s.compiledStages);
  const reorderStage = useFreeChemStore((s) => s.reorderStage);
  const addMolToStageZone = useFreeChemStore((s) => s.addMolToStageZone);
  const clearCurrentStageZones = useFreeChemStore((s) => s.clearCurrentStageZones);
  const setScreen = useFreeChemStore((s) => s.setScreen);
  const enterStage = useFreeChemStore((s) => s.enterStage);
  const showToast = useChemStore((s) => s.showToast);

  const [activeDragMolId, setActiveDragMolId] = useState<string | null>(null);
  const [draggingStageIdx, setDraggingStageIdx] = useState<number | null>(null);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [stageToDelete, setStageToDelete] = useState<{ id: string; name: string } | null>(null);

  const moleculesMap = new Map<string, FreeMoleculeItem>(
    molecules.map((m) => [m.id, m])
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    const molId = event.active.data.current?.molId as string | undefined;
    if (molId) setActiveDragMolId(molId);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragMolId(null);
    const molId = event.active.data.current?.molId as string | undefined;
    const overData = event.over?.data.current as
      | { stageId: string; role: 'reactants' | 'products' }
      | undefined;

    if (molId && overData) {
      addMolToStageZone(overData.stageId, overData.role, molId);
    }
  };

  const handleClearCurrentStageWithConfirm = () => {
    setConfirmClearOpen(true);
  };

  const currentStage = stages[activeStageTab] || stages[0];
  const activeDragItem = activeDragMolId ? moleculesMap.get(activeDragMolId) : null;

  return (
    <section
      id="free-pipeline-screen"
      className="pipeline-screen has-fixed-bottom-bar"
      aria-label="Reaction Stage Orchestration"
    >
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="pipeline-container">
          <div className="pipeline-header">
            <div>
              <span className="small-label">STEP 2 / 3 · STAGE ORCHESTRATION</span>
              <h2>Orchestrate Reaction Stages</h2>
              <p className="pipeline-subtitle">
                Add, rename, or remove reaction stages freely, and assign reactants and products for each stage.
              </p>
            </div>
            <div className="pipeline-header-actions">
              <button
                type="button"
                className="toolbar-icon-btn danger-icon-btn"
                title="Clear current stage reactants & products"
                aria-label="Clear current stage"
                onClick={handleClearCurrentStageWithConfirm}
              >
                <RotateCcw size={17} />
              </button>
            </div>
          </div>

          {/* Top Available Substance Pool */}
          <div className="molecule-pool-card">
            <div className="pool-title">
              <span>
                <Package
                  size={18}
                  style={{ display: 'inline', verticalAlign: '-3px', marginRight: 7 }}
                />
                Available Chemical Substance Pool
              </span>
            </div>
            <div className="molecule-chips">
              {molecules.length === 0 ? (
                <div className="pool-empty-hint">
                  No chemical substances yet. Please return to Step 1 to build or upload molecules.
                </div>
              ) : (
                molecules.map((item) => (
                  <DraggableMolChip
                    key={item.id}
                    item={item}
                    isSelected={selectedPoolMolId === item.id}
                    onSelect={() => {
                      if (selectedPoolMolId === item.id) {
                        setSelectedPoolMolId(null);
                      } else {
                        setSelectedPoolMolId(item.id);
                        showToast(
                          `Selected ${item.mol.name} (${item.mol.formula}). Click "Reactants" or "Products" below to place it.`
                        );
                      }
                    }}
                  />
                ))
              )}
            </div>
          </div>

          {/* Integrated Stage Assembly Studio Card */}
          {currentStage && (
            <div className="pipeline-active-stage">
              <div className="pipeline-track-card">
                {/* Stage Tabs Bar (Integrated at top of card) */}
                <div className="stage-bar-header">
                  <div
                    className="stage-pills-track"
                    role="tablist"
                    aria-label="Reaction Stages"
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes('text/stage-index')) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setDropSlot(null);
                      }
                    }}
                    onDrop={(e) => {
                      const raw = e.dataTransfer.getData('text/stage-index');
                      if (raw !== '') {
                        e.preventDefault();
                        const fromIdx = Number(raw);
                        if (
                          !isNaN(fromIdx) &&
                          dropSlot !== null &&
                          dropSlot !== fromIdx &&
                          dropSlot !== fromIdx + 1
                        ) {
                          const targetIndex = dropSlot < fromIdx ? dropSlot : dropSlot - 1;
                          reorderStage(fromIdx, targetIndex);
                        }
                      }
                      setDraggingStageIdx(null);
                      setDropSlot(null);
                    }}
                  >
                    {stages.map((st, idx) => {
                      const isActive = idx === activeStageTab;
                      const isDraggingThis = draggingStageIdx === idx;
                      const showDropIndicatorBefore =
                        draggingStageIdx !== null &&
                        dropSlot === idx &&
                        dropSlot !== draggingStageIdx &&
                        dropSlot !== draggingStageIdx + 1;

                      return (
                        <React.Fragment key={st.id}>
                          {showDropIndicatorBefore && (
                            <div className="stage-drop-indicator" aria-hidden="true">
                              <div className="indicator-line">
                                <span className="indicator-dot top" />
                                <span className="indicator-label">Insert</span>
                                <span className="indicator-dot bottom" />
                              </div>
                            </div>
                          )}
                          <div
                            className={`stage-pill-wrapper ${isActive ? 'active' : ''} ${
                              isDraggingThis ? 'dragging' : ''
                            }`}
                            draggable={stages.length > 1}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/stage-index', String(idx));
                              e.dataTransfer.effectAllowed = 'move';
                              setDraggingStageIdx(idx);
                            }}
                            onDragEnd={() => {
                              setDraggingStageIdx(null);
                              setDropSlot(null);
                            }}
                            onDragOver={(e) => {
                              if (e.dataTransfer.types.includes('text/stage-index')) {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                const rect = e.currentTarget.getBoundingClientRect();
                                const isLeft = e.clientX < rect.left + rect.width / 2;
                                const slot = isLeft ? idx : idx + 1;
                                if (dropSlot !== slot) {
                                  setDropSlot(slot);
                                }
                              }
                            }}
                          >
                            <button
                              type="button"
                              role="tab"
                              aria-selected={isActive}
                              className={`stage-pill-tab ${isActive ? 'active' : ''}`}
                              onClick={() => setActiveStageTab(idx)}
                              title={stages.length > 1 ? 'Click to view stage, or drag to reorder sequence' : undefined}
                            >
                              {stages.length > 1 && (
                                <span className="stage-drag-handle" title="Drag to reorder stages">
                                  <GripVertical size={13} />
                                </span>
                              )}
                              <span className="tab-badge">{idx + 1}</span>
                              <span className="tab-name">{st.name || `Stage ${idx + 1}`}</span>
                            </button>
                          </div>
                        </React.Fragment>
                      );
                    })}
                    {/* Trailing drop indicator if dropping after the last item */}
                    {draggingStageIdx !== null &&
                      dropSlot === stages.length &&
                      dropSlot !== draggingStageIdx &&
                      dropSlot !== draggingStageIdx + 1 && (
                        <div className="stage-drop-indicator" aria-hidden="true">
                          <div className="indicator-line">
                            <span className="indicator-dot top" />
                            <span className="indicator-label">Insert</span>
                            <span className="indicator-dot bottom" />
                          </div>
                        </div>
                      )}
                  </div>
                  <button
                    type="button"
                    className="stage-add-pill-btn"
                    onClick={() => addStage()}
                    title="Add a new reaction stage"
                  >
                    <Plus size={16} />
                    <span>Add Stage</span>
                  </button>
                </div>

                <div className="track-header free-track-header">
                  <div className="stage-name-editor">
                    <Edit3 size={16} className="stage-name-icon" />
                    <label htmlFor="free-stage-name-input" className="stage-name-label">
                      Stage Name:
                    </label>
                    <input
                      id="free-stage-name-input"
                      type="text"
                      className="stage-name-input"
                      value={currentStage.name}
                      placeholder="Enter stage name…"
                      onChange={(e) => renameStage(currentStage.id, e.target.value)}
                    />
                  </div>
                  <div className="stage-header-actions">
                    {stages.length > 1 && (
                      <button
                        type="button"
                        className="stage-delete-btn"
                        title="Delete stage"
                        aria-label="Delete stage"
                        onClick={() =>
                          setStageToDelete({
                            id: currentStage.id,
                            name: currentStage.name || 'this reaction stage',
                          })
                        }
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Stage Nature & Physical Condition Configuration Bar */}
                <div className="stage-meta-config-bar">
                  <div className="config-group">
                    <span className="config-group-label">Process Nature:</span>
                    <div className="process-type-chips">
                      <button
                        type="button"
                        className={`type-chip-btn ${
                          !currentStage.processType || currentStage.processType === 'reaction'
                            ? 'active reaction'
                            : ''
                        }`}
                        onClick={() => setStageProcessType(currentStage.id, 'reaction')}
                        title="Chemical Reaction: Involves covalent bond breaking and/or formation"
                      >
                        <Atom size={13} />
                        <span>Chemical Reaction</span>
                      </button>
                      <button
                        type="button"
                        className={`type-chip-btn ${
                          currentStage.processType === 'approach' ? 'active approach' : ''
                        }`}
                        onClick={() => setStageProcessType(currentStage.id, 'approach')}
                        title="Physical Process: Particles translate & align for collision without covalent bond cleavage"
                      >
                        <Move size={13} />
                        <span>Spatial Approach</span>
                      </button>
                      <button
                        type="button"
                        className={`type-chip-btn ${
                          currentStage.processType === 'excitation' ? 'active excitation' : ''
                        }`}
                        onClick={() => setStageProcessType(currentStage.id, 'excitation')}
                        title="Physical Process: Molecules absorb photon energy (hν) or heat (Δ) into excited state"
                      >
                        <Zap size={13} />
                        <span>Energy Excitation</span>
                      </button>
                    </div>
                  </div>

                  <div className="config-group">
                    <span className="config-group-label">Physical Condition:</span>
                    <div className="condition-chips">
                      <button
                        type="button"
                        className={`cond-chip-btn ${
                          !currentStage.condition || currentStage.condition === 'none' ? 'active' : ''
                        }`}
                        onClick={() => setStageCondition(currentStage.id, 'none')}
                        title="Standard condition (ambient room temperature)"
                      >
                        <span>Standard</span>
                      </button>
                      <button
                        type="button"
                        className={`cond-chip-btn ${currentStage.condition === 'uv' ? 'active uv' : ''}`}
                        onClick={() => setStageCondition(currentStage.id, 'uv')}
                        title="hν UV light photoexcitation"
                      >
                        <Sun size={13} />
                        <span>hν (UV Light)</span>
                      </button>
                      <button
                        type="button"
                        className={`cond-chip-btn ${currentStage.condition === 'heat' ? 'active heat' : ''}`}
                        onClick={() => setStageCondition(currentStage.id, 'heat')}
                        title="Δ Thermal activation"
                      >
                        <Flame size={13} />
                        <span>Δ (Heat)</span>
                      </button>
                    </div>
                  </div>

                  <div className="config-group solvent-config-group">
                    <span className="config-group-label">
                      <Droplets size={13} />
                      <span>Solvent / Medium:</span>
                    </span>
                    <div className="solvent-chips-row">
                      {[
                        { value: '', label: 'None' },
                        { value: 'THF', label: 'THF' },
                        { value: 'Et2O', label: 'Et₂O' },
                        { value: 'DCM', label: 'CH₂Cl₂' },
                        { value: 'Toluene', label: 'Toluene' },
                        { value: 'EtOH', label: 'EtOH' },
                        { value: 'H2O', label: 'H₂O' },
                      ].map((opt) => {
                        const isActive = (currentStage.solvent || '') === opt.value;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            className={`cond-chip-btn ${isActive ? 'active solvent' : ''}`}
                            onClick={() => setStageSolvent(currentStage.id, opt.value)}
                            title={
                              opt.value
                                ? `Set reaction solvent / medium to ${opt.value}`
                                : 'No solvent specified'
                            }
                          >
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                      <input
                        type="text"
                        className="solvent-custom-input"
                        value={currentStage.solvent || ''}
                        placeholder="Custom (e.g. Dry THF, CCl4)…"
                        aria-label="Custom solvent or reaction medium"
                        onChange={(e) => setStageSolvent(currentStage.id, e.target.value)}
                      />
                    </div>
                  </div>
                </div>

                {/* Integrated Reaction Chamber Tunnel */}
                <div className="track-flow">
                  <FreeDropZone
                    stageId={currentStage.id}
                    role="reactants"
                    titleText={
                      currentStage.processType === 'approach'
                        ? 'Approaching Species'
                        : currentStage.processType === 'excitation'
                        ? 'Absorbing Molecule(s)'
                        : 'Reactants (Before Reaction)'
                    }
                    particles={currentStage.reactants}
                    moleculesMap={moleculesMap}
                  />
                  <div className="track-arrow-zone">
                    <span className={`track-conduit-pill ${currentStage.processType || 'reaction'}`}>
                      {currentStage.processType === 'approach'
                        ? 'Spatial Approach'
                        : currentStage.processType === 'excitation'
                        ? `Activation (${currentStage.condition === 'heat' ? 'Δ' : 'hν'})`
                        : `Reaction ${
                            currentStage.condition === 'uv'
                              ? '(hν)'
                              : currentStage.condition === 'heat'
                              ? '(Δ)'
                              : ''
                          }`}
                    </span>
                    <div className="track-arrow-circle" aria-hidden="true">
                      {currentStage.processType === 'approach' ? (
                        <Move size={18} />
                      ) : currentStage.processType === 'excitation' ? (
                        <Zap size={18} />
                      ) : (
                        <ArrowRight size={20} />
                      )}
                    </div>
                    {currentStage.solvent && (
                      <span className="track-solvent-pill" title={`Reaction solvent: ${currentStage.solvent}`}>
                        <Droplets size={11} />
                        <span>{currentStage.solvent}</span>
                      </span>
                    )}
                    {currentStage.processType && currentStage.processType !== 'reaction' && (
                      <span className="physical-no-bond-hint">No Bond Cleavage</span>
                    )}
                  </div>
                  <FreeDropZone
                    stageId={currentStage.id}
                    role="products"
                    titleText={
                      currentStage.processType === 'approach'
                        ? 'Target Substrate / Particles'
                        : currentStage.processType === 'excitation'
                        ? 'Excited State System'
                        : 'Products (After Reaction)'
                    }
                    particles={currentStage.products}
                    moleculesMap={moleculesMap}
                  />
                </div>

                {/* Collapsible Advanced Atom Mapping Panel (MCS Auto + Manual Override) */}
                {(!currentStage.processType || currentStage.processType === 'reaction') &&
                  (() => {
                    const compiledCur = compiledStages.find((c) => c.stageId === currentStage.id);
                    const rNodes = compiledCur?.reactantHeavyNodes || [];
                    const pNodes = compiledCur?.productHeavyNodes || [];
                    const resolved = compiledCur?.resolvedAtomMapping || {};
                    if (!rNodes.length || !pNodes.length) return null;
                    const hasManual = Boolean(
                      currentStage.atomMapping && Object.keys(currentStage.atomMapping).length > 0
                    );

                    const handleChangeMap = (rGlobalId: string, newPGlobalId: string) => {
                      const nextMap: Record<string, string> = {
                        ...(currentStage.atomMapping || {}),
                      };
                      // Prevent duplicate target assignment
                      for (const [k, v] of Object.entries(nextMap)) {
                        if (v === newPGlobalId && k !== rGlobalId) {
                          delete nextMap[k];
                        }
                      }
                      if (newPGlobalId) {
                        nextMap[rGlobalId] = newPGlobalId;
                      } else {
                        delete nextMap[rGlobalId];
                      }
                      setStageAtomMapping(currentStage.id, nextMap);
                    };

                    return (
                      <div className="atom-mapping-accordion">
                        <button
                          type="button"
                          className="atom-mapping-toggle-btn"
                          onClick={() => setMappingOpen((v) => !v)}
                        >
                          <div className="atom-mapping-toggle-left">
                            <Link2 size={14} />
                            <span>Atom Mapping (C1, C2, Br1…)</span>
                            <span className={`mapping-mode-pill ${hasManual ? 'custom' : 'auto'}`}>
                              {hasManual ? 'Custom Override' : 'Auto · MCS Topology'}
                            </span>
                          </div>
                          {mappingOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </button>

                        {mappingOpen && (
                          <div className="atom-mapping-body">
                            <div className="atom-mapping-toolbar">
                              <span className="atom-mapping-desc">
                                Automatically preserves ring &amp; chain scaffolds. Override any heavy atom below if needed for rearrangements.
                              </span>
                              {hasManual && (
                                <button
                                  type="button"
                                  className="atom-mapping-reset-btn"
                                  onClick={() => setStageAtomMapping(currentStage.id, undefined)}
                                >
                                  <RotateCcw size={12} />
                                  <span>Reset to Auto (MCS)</span>
                                </button>
                              )}
                            </div>
                            <div className="atom-mapping-grid">
                              {rNodes.map((rn) => {
                                const sameElProducts = pNodes.filter((pn) => pn.element === rn.element);
                                const mappedPId =
                                  currentStage.atomMapping?.[rn.globalId] || resolved[rn.globalId] || '';
                                const isLocked = Boolean(currentStage.atomMapping?.[rn.globalId]);
                                return (
                                  <div
                                    key={rn.globalId}
                                    className={`atom-mapping-row ${isLocked ? 'locked' : ''}`}
                                  >
                                    <span className="atom-map-badge reactant">
                                      <strong>{rn.displayLabel}</strong>
                                      <small>{rn.molFormula}</small>
                                    </span>
                                    <ArrowRight size={13} className="atom-map-arrow" />
                                    <select
                                      className="atom-map-select"
                                      value={mappedPId}
                                      aria-label={`Map reactant ${rn.displayLabel} to product atom`}
                                      onChange={(e) => handleChangeMap(rn.globalId, e.target.value)}
                                    >
                                      <option value="">Auto</option>
                                      {sameElProducts.map((pn) => (
                                        <option key={pn.globalId} value={pn.globalId}>
                                          {pn.displayLabel} ({pn.molFormula} · {pn.hCount}H)
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
              </div>
            </div>
          )}
        </div>

        {/* Full-Width Fixed Bottom Step Bar */}
        <div className="fixed-bottom-bar">
          <div className="fixed-bottom-bar-inner">
            <div className="fixed-bottom-left">
              <button
                type="button"
                className="toolbar-btn-outline"
                onClick={() => setScreen('gate')}
              >
                <ArrowLeft size={17} />
                <span>Previous</span>
              </button>
            </div>
            <div className="fixed-bottom-right">
              <button
                id="free-enter-stage-btn"
                type="button"
                className="primary-button enter-stage-btn"
                onClick={enterStage}
              >
                <span>Next</span>
                <ArrowRight size={18} />
              </button>
            </div>
          </div>
        </div>

        {/* Disable dropAnimation so the dragged chip does NOT fly back to the pool on release */}
        <DragOverlay dropAnimation={null}>
          {activeDragItem ? (
            <div
              className="mol-chip selected-for-place"
              style={{ boxShadow: '0 12px 28px rgba(15, 23, 42, 0.2)' }}
            >
              <span
                className="mol-chip-formula"
                dangerouslySetInnerHTML={{ __html: activeDragItem.formulaHtml }}
              />
              <span className="mol-chip-name">{activeDragItem.mol.name}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <ConfirmModal
        open={confirmClearOpen}
        onOpenChange={setConfirmClearOpen}
        title="Clear Current Stage?"
        description="Are you sure you want to clear all placed reactants and products in this stage? This cannot be undone."
        confirmLabel="Clear Stage"
        danger={true}
        onConfirm={clearCurrentStageZones}
      />
      <ConfirmModal
        open={Boolean(stageToDelete)}
        onOpenChange={(open) => !open && setStageToDelete(null)}
        title="Delete Reaction Stage?"
        description={`Are you sure you want to delete "${stageToDelete?.name || ''}"? This action cannot be undone.`}
        confirmLabel="Delete Stage"
        danger={true}
        onConfirm={() => {
          if (stageToDelete) {
            removeStage(stageToDelete.id);
            setStageToDelete(null);
          }
        }}
      />
    </section>
  );
};
