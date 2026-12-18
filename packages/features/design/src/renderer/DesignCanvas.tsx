import { forwardRef, lazy, Suspense, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type MutableRefObject, type ReactNode, type Ref } from 'react';
import type Konva from 'konva';
import { Ellipse, Group, Layer, Line, Path, Rect, Shape, Stage } from 'react-konva';
import type { Yoga } from 'yoga-layout/load';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { useToast } from '@setsuna-desktop/renderer-ui';
import type { DesignAnnotation, DesignAnnotationUpdate } from '../contracts/design-annotations.js';
import type { DesignAgent } from '../contracts/design-task.js';
import type { DesignDocument, DesignEdit, DesignNode, DesignText } from '../contracts/index.js';
import { clearDesignChangedBindings } from '../contracts/design-variables.js';
import type { DesignAgentFocus } from './agent/design-agent-focus.js';
import { useDesignFirstPaint } from './agent/layout/use-design-first-paint.js';
import type { DesignTrialPreview } from './agent/layout/design-edit-trial.js';
import { DesignAuditRulers } from './agent/DesignAuditRulers.js';
import type { DesignOverflowMeasurement } from './agent/design-overflow-measurements.js';
import { DesignBoardActions } from './review/DesignBoardActions.js';
import { DesignComments, type CommentHandle } from './review/DesignComments.js';
import type { DesignReview } from './review/design-review.js';
import { DesignAnnotations } from './annotations/DesignAnnotations.js';
import { designAnnotationPoint, designAnnotationVisualBounds, isDesignAnnotationTool } from './annotations/design-annotation-placement.js';
import { useDesignAnnotations } from './annotations/use-design-annotations.js';
import { designGridSpacingRange, type DesignCanvasPreferences } from './context/design-canvas-settings.js';
import type { DesignLayerMenuTarget } from './context/use-design-layer-actions.js';
import { DesignCanvasLayoutHandles } from './DesignCanvasLayoutHandles.js';
import { DesignCanvasLayers } from './DesignCanvasLayers.js';
import { useDesignCanvasShaders } from './shaders/use-design-canvas-shaders.js';
import { DesignCanvasSelection, designSelectionColor, DimensionTag, drawingPreview } from './DesignCanvasSelection.js';
import { DesignTools, type DesignToolPanels, type DesignToolSelectionActions } from './DesignTools.js';
import { DesignZoomControls } from './DesignZoomControls.js';
import { DesignPageMenu, type DesignPageNavigation } from './document/DesignPageMenu.js';
import type { DesignShortcuts } from './settings/design-shortcuts.js';
import { DesignAgentCursors, DesignAgentGlow, useDesignFocusOverlays } from './canvas/DesignAgentFocusOverlay.js';
import { DesignDrawingControls } from './canvas/DesignDrawingControls.js';
import { designPanelGap } from './canvas/design-panel-position.js';
import { DesignWebPreview, type DesignWebPreviewHandle } from './canvas/DesignWebPreview.js';
import { DesignWebToolbar, designWebToolbarGap, designWebToolbarHeight, type DesignWebLayerControls } from './canvas/DesignWebToolbar.js';
import { useDesignWebPreviews, type CaptureDesignWebImages, type DesignWebSession } from './canvas/use-design-web-previews.js';
import type { DesignWebPreviewHost } from './client.js';
import { projectDesignScriptLayers, type DesignScriptResults } from './canvas/design-script-layers.js';
import { drawingPathNode, isDrawingInkTool, isFreehandTool, sampleDesignInk, type DrawingInk, type DrawingPreview } from './canvas/design-drawing.js';
import { useDesignFreehand } from './canvas/use-design-freehand.js';
import { useDesignCanvasHitTest } from './canvas/use-design-canvas-hit-test.js';
import { useCanvasSize } from './canvas/use-canvas-size.js';
import { useDesignCanvasWheel } from './canvas/use-design-canvas-wheel.js';
import { designCanvasCullingPadding, useDesignCanvasRenderRange } from './canvas/use-design-canvas-render-range.js';
import { DesignRasterInvalidationContext, useDesignCanvasRenderer } from './canvas/use-design-canvas-renderer.js';
import { projectDesignComponents } from './components/design-components.js';
import type { DesignLibraryResources } from './components/design-library-resources.js';
import { dropDesignLayer, isFlowChild, planDesignLayerUpdate, previewDesignCanvasDrop, selectedBranches, transformDesignLayer, type LayerPlacement } from './design-canvas-edits.js';
import { boundsBetween, containsBounds, intersectBounds, toWorld, toWorldVector, unionBounds, unreflect, type Bounds, type Point } from './design-geometry.js';
import type { LoadDesignImage } from './design-images.js';
import { designDrawingPlacement } from './design-insertion.js';
import type { DesignFieldUpdates, InspectorCanvasPreview } from './inspector/design-inspector-edit.js';
import type { DesignComponentDrag, DesignLayerDrag } from './design-layer-drop.js';
import { designLayoutPreviewScope, resolveDesignScene, type DesignLayerBox, type DesignScene } from './design-layout.js';
import { hasEditableLayout, withLayoutHandleValue } from './design-layout-adjustment.js';
import { colorWithOpacity, type DesignPaintPreview } from './design-paint.js';
import { measureDesignText } from './design-text.js';
import { DesignCanvasGradient } from './styles/DesignCanvasGradient.js';
import { useDesignCanvasGradient } from './styles/use-design-canvas-gradient.js';
import { toCanvasScreen, toCanvasWorld, useDesignCanvasGestures, type BeginCanvasPick, type CanvasAction, type CanvasInteraction, type CanvasViewport, type DesignTool } from './use-design-canvas-gestures.js';
import { useDesignCanvasLayerDrag } from './use-design-canvas-layer-drag.js';
import { DesignPathOverlay } from './vectors/DesignPathOverlay.js';
import { designVectorShape } from './vectors/design-vector.js';
import { useDesignPathEdit } from './vectors/use-design-path-edit.js';
import { useDesignPen } from './vectors/use-design-pen.js';

export type { CanvasViewport } from './use-design-canvas-gestures.js';

type Size = Readonly<{ width: number; height: number }>;
const fitPadding = 32;
const minScale = 0.02;
const maxScale = 8;
const initialViewport: CanvasViewport = { x: 68, y: 68, scale: 1 };
const DesignBoardAudit = lazy(() => import('./agent/DesignBoardAudit.js'));
const marqueeFill = colorWithOpacity(designSelectionColor, 0.13);

export type DesignCanvasHandle = Readonly<{
  focus(): void;
  insertionArea(): Bounds;
  fitLayers(ids: readonly string[]): void;
  zoomTo(scale: number): void;
  panBy(delta: Point): void;
  captureWebImages: CaptureDesignWebImages;
  highlightLayer(id: string | undefined): void;
  previewPaint(revision: string, nodes: ReadonlyMap<string, DesignNode> | undefined): void;
  previewFields(owner: string, updates: DesignFieldUpdates | undefined): void;
}>;

type DesignCanvasProps = Readonly<{
  document: DesignDocument;
  projected: DesignDocument;
  resources?: DesignLibraryResources;
  scene: DesignScene;
  layoutEngine: Yoga;
  revision: string;
  layerDrag: MutableRefObject<DesignLayerDrag | undefined>;
  componentDrag: MutableRefObject<DesignComponentDrag | undefined>;
  onLayerDrop(id: string, edits: readonly DesignEdit[], revision: string): Promise<boolean>;
  onComponentDrop(id: string, point: Point, revision: string): Promise<void>;
  selectedIds: readonly string[];
  activeAgents?: readonly DesignAgent[];
  agentFocus?: DesignAgentFocus;
  trial?: DesignTrialPreview;
  sentAt?: number;
  externalFocus?: DesignAgentFocus;
  scriptResults: DesignScriptResults;
  webHost?: DesignWebPreviewHost;
  review: DesignReview;
  automaticWebAccess?: boolean;
  webSession?: DesignWebSession;
  webControlsFor(id: string): DesignWebLayerControls | undefined;
  croppingId?: string;
  layoutAdjustmentId?: string;
  pathEditingId?: string;
  straightPathId?: string;
  onExitAdjustment(): void;
  onInspectorPreview(preview: InspectorCanvasPreview | undefined): void;
  editingId: string | null;
  interaction: CanvasInteraction;
  fitRequest: readonly string[] | null;
  loadImage: LoadDesignImage;
  tool: DesignTool;
  drawing: Readonly<{
    enabled: boolean;
    ink?: DrawingInk;
    disabled: boolean;
    revision: string;
    onToggle(): void;
    onChangeInk(ink: DrawingInk): void;
    onCommit(stroke: DrawingPreview, revision: string): Promise<boolean>;
  }>;
  settings: DesignCanvasPreferences;
  shortcuts: DesignShortcuts;
  onContextMenu(target: DesignLayerMenuTarget): void;
  onToolChange(tool: DesignTool): void;
  audit: { start?: string; locate(id: string): string | undefined };
  toolPanels: DesignToolPanels;
  selectionActions?: DesignToolSelectionActions;
  libraryPreview?: boolean;
  toolbarRef?: Ref<HTMLDivElement>;
  toolbarActions: ReactNode;
  pageNavigation?: DesignPageNavigation;
  beginPick?: BeginCanvasPick;
  annotationSelection: Readonly<{ id?: string; preview?: DesignAnnotationUpdate; onSelect(id: string | undefined): void }>;
  onSelect(ids: readonly string[], source?: 'toggle'): void;
  onEditText(nodeId: string, node: DesignText): void;
  onAction(action: CanvasAction, expectedRevision: string): Promise<boolean>;
  renderTextInput(viewport: CanvasViewport): ReactNode;
  translate: RendererTranslate;
}>;

export const DesignCanvas = forwardRef<DesignCanvasHandle, DesignCanvasProps>(function DesignCanvas({
  document, projected, resources, scene, layoutEngine, revision, layerDrag, componentDrag, onLayerDrop, onComponentDrop,
  selectedIds, activeAgents, agentFocus, trial, sentAt, externalFocus, scriptResults, review, webHost, automaticWebAccess = true, webSession, webControlsFor, croppingId, layoutAdjustmentId, pathEditingId, straightPathId, onExitAdjustment,
  onInspectorPreview, editingId, interaction, fitRequest, loadImage, tool, drawing: drawingMode, onToolChange, audit, toolPanels, selectionActions, libraryPreview, toolbarRef, toolbarActions,
  settings, shortcuts, pageNavigation, onContextMenu, onSelect, beginPick, onEditText, onAction, annotationSelection, renderTextInput, translate: t,
}, ref) {
  const surface = useRef<HTMLDivElement>(null);
  const workArea = useRef<HTMLDivElement>(null);
  const dismissRefinement = useRef<(() => void) | null>(null);
  const stage = useRef<Konva.Stage>(null);
  const { bind: bindLayer, hitTest } = useDesignCanvasHitTest(stage);
  const webGuest = useRef<DesignWebPreviewHandle>(null);
  const size = useCanvasSize(surface);
  const expandedSize = useCanvasSize(workArea, webSession?.mode === 'expanded');
  const [webLocation, setWebLocation] = useState<Readonly<{ id: string; source: string; address: string }>>();
  const onWebNavigate = useCallback((id: string, source: string, address: string | undefined) => {
    setWebLocation((current) => address ? { id, source, address }
      : current?.id === id && current.source === source ? undefined : current);
  }, []);
  const [viewport, setViewport] = useState<CanvasViewport>(initialViewport);
  const [hoveredLayerId, setHoveredLayerId] = useState<string>();
  const [paintPreview, setPaintPreview] = useState<DesignPaintPreview>();
  const [fieldDrafts, setFieldDrafts] = useState<ReadonlyMap<string, DesignFieldUpdates>>(() => new Map());
  const [auditFocus, setAuditFocus] = useState<{ owner: string; revision: string; scene: DesignScene; rulers: readonly DesignOverflowMeasurement[] }>();
  if (auditFocus && (toolPanels.active !== 'audit' || auditFocus.revision !== revision || auditFocus.scene !== scene || selectedIds.length !== 1 || selectedIds[0] !== auditFocus.owner)) {
    setAuditFocus(undefined);
  }
  const canvasPanels = useMemo(() => {
    if (toolPanels.active !== 'audit') return toolPanels;
    return { ...toolPanels, content: <Suspense fallback={null}>
      <DesignBoardAudit projected={projected} scene={scene} revision={revision} start={audit.start} loadImage={loadImage}
        translate={t} onClear={() => setAuditFocus(undefined)} onLocate={(id, rulers) => {
          const owner = audit.locate(id);
          setAuditFocus(owner && rulers?.length ? { owner, revision, scene, rulers } : undefined);
        }} />
    </Suspense> };
  }, [audit, loadImage, projected, revision, scene, t, toolPanels]);
  const lastFit = useRef<typeof fitRequest>();
  const { scale } = viewport;
  const blocked = interaction !== 'edit';
  const navigationBlocked = interaction === 'disabled';
  const toast = useToast();
  const reviewContext = { ...review, document, scene };
  const comments = useRef<CommentHandle>(null);
  const annotations = useDesignAnnotations({
    document, scene,
    commit: (edit) => onAction({ kind: 'annotation', edit }, revision),
    onSelect: () => onSelect([]), onPlaceNote: () => onToolChange('select'),
    onConflict: () => toast.error(t('feature.design.conflict')),
    restoreDraftFocus: (id) => {
      const element = surface.current;
      const activeDraft = element?.ownerDocument.activeElement?.closest('[data-design-note-draft]');
      if (activeDraft?.getAttribute('data-design-note-draft') === id) element?.focus({ preventScroll: true });
    },
  });
  const controls = useDesignCanvasGestures({ hitTest, document, projected, scene, revision, tool, selectedIds, croppingId, layoutAdjustmentId,
    interaction, viewport, setViewport, onSelect, beginPick, onEditText, onAction, onPlaceAnnotation: annotations.place,
    isRefining: () => !!dismissRefinement.current,
    onComment: (id, point) => comments.current?.place(id, point), settings });
  const pen = useDesignPen({ enabled: tool === 'pen', disabled: blocked, document: projected, scene, revision, viewport,
    snapToPixelGrid: settings.snapToPixelGrid, onAction });
  const ink = drawingMode.ink;
  const drawingBlocked = drawingMode.disabled || Boolean(editingId);
  const freehand = useDesignFreehand({ tool: drawingMode.enabled && isFreehandTool(tool) ? tool : undefined,
    ink: ink?.preset ? { ...ink, preset: ink.preset } : undefined, disabled: drawingBlocked, document: projected, scene, viewport,
    revision: drawingMode.revision, onCommit: drawingMode.onCommit });
  const { anchors: penAnchors, parentId: penParentId, closed: penClosed } = pen.preview ?? {};
  const styledPen = useMemo(() => {
    if (!ink || tool !== 'pen' || !penAnchors || penAnchors.length < 2) return;
    const node = drawingPathNode(penAnchors, Boolean(penClosed), ink);
    const { parentId, placement } = designDrawingPlacement(projected, scene, penParentId ?? null, node);
    return { id: 'pen-preview', parentId, node: { ...node, ...placement } };
  }, [ink, penAnchors, penClosed, penParentId, projected, scene, tool]);
  const draftStroke = freehand.preview ?? styledPen;
  const drawingPreviews = useMemo(() => draftStroke ? [draftStroke] : undefined, [draftStroke]);
  const layerDragEvents = useDesignCanvasLayerDrag({ surface, drag: layerDrag, componentDrag, document, projected, scene, revision, viewport,
    disabled: blocked, isGestureActive: (): boolean => controls.isActive() || Boolean(pen.preview) || pathEdit.isDragging() || freehand.isDrawing(),
    onDrop: onLayerDrop, onComponentDrop });
  const focusedBoards = interaction === 'navigate' ? agentFocus : undefined;
  const navigationScene = trial?.scene ?? scene;
  const visibleIds = useMemo(() => (focusedBoards ? focusedBoards.flatMap(({ ids }) => ids) : selectedBranches(selectedIds, scene))
    .filter((id) => navigationScene[id]?.visible && navigationScene[id].visibleBounds), [focusedBoards, selectedIds, scene, navigationScene]);
  const preview = controls.preview;
  const dropPreview = preview?.layerDrop ?? layerDragEvents.preview;
  const hoverDrop = dropPreview?.phase === 'hover' ? dropPreview.drop : undefined;
  const dropId = dropPreview?.phase === 'saving' ? dropPreview.id : hoverDrop?.id;
  const dropEdits = dropPreview?.phase === 'saving' ? dropPreview.edits : undefined;
  const dropParentId = hoverDrop?.order?.parentId;
  const dropBeforeId = hoverDrop?.order?.beforeId;
  const layerDraft = useMemo(() => {
    if (!dropId) return;
    // Moving the pointer within one drop slot only moves the floating layer.
    const edits = dropParentId === undefined ? dropEdits
      : dropDesignLayer(document, scene, dropId, { parentId: dropParentId, beforeId: dropBeforeId ?? null });
    return edits && previewDesignCanvasDrop(document, scene, dropId, edits);
  }, [document, dropBeforeId, dropEdits, dropId, dropParentId, scene]);
  const dropFrameId = layerDraft && hoverDrop && dropParentId !== scene[hoverDrop.id].parentId ? dropParentId : undefined;
  const layoutId = selectedIds.length === 1 ? selectedIds[0] : undefined;
  const placement = layoutId ? preview?.placements?.[layoutId] : undefined;
  const resize = placement?.width !== undefined ? placement : undefined;
  const transformDraft = useMemo(() => {
    if (layerDraft || (!resize && !fieldDrafts.size)) return;
    const updates = new Map<string, DesignNode>();
    if (resize && layoutId) {
      const node = transformDesignLayer(document, scene, layoutId, resize, projected);
      if (node) updates.set(layoutId, node);
    }
    for (const drafts of fieldDrafts.values()) {
      for (const [id, apply] of drafts) {
        if (selectedIds.includes(id) && scene[id] && !scene[id].locked && document.nodes[id]) {
          updates.set(id, apply(updates.get(id) ?? document.nodes[id]));
        }
      }
    }
    const edits = [...updates].flatMap(([id, node]) => node === document.nodes[id] ? []
      : planDesignLayerUpdate(document, id, node, { projected, scene }));
    if (!edits.length) return;
    const nodes = { ...document.nodes };
    for (const edit of edits) nodes[edit.nodeId] = clearDesignChangedBindings(document.nodes[edit.nodeId], edit.node);
    return { document: { ...document, nodes }, ids: edits.map((edit) => edit.nodeId) };
  }, [document, fieldDrafts, layerDraft, layoutId, projected, resize, scene, selectedIds]);
  const draftDocument = layerDraft?.document ?? transformDraft?.document ?? document;
  const displayedDocument = useMemo(() => draftDocument === document ? projected : projectDesignComponents(draftDocument, resources),
    [document, draftDocument, projected, resources]);
  const liveLayout = preview?.layout && preview.layout.id === layoutAdjustmentId
    ? preview.layout : undefined;
  const previewSources = transformDraft?.ids ?? liveLayout?.id;
  const layoutScope = useMemo(() => {
    if (!layerDraft) return previewSources ? designLayoutPreviewScope(projected, scene, previewSources) : undefined;
    const scope = designLayoutPreviewScope(projected, scene, layerDraft.affectedIds);
    // The dragged branch can become a root itself or leave the root list during the preview.
    const roots = new Set([...scope.rootIds, layerDraft.sourceId]);
    return { ...scope, rootIds: layerDraft.document.rootIds.filter((id) => roots.has(id)) };
  }, [layerDraft, previewSources, projected, scene]);
  const layoutFrame = liveLayout && displayedDocument.nodes[liveLayout.id];
  const shownLayout = useMemo(() => liveLayout && hasEditableLayout(layoutFrame)
    ? withLayoutHandleValue(layoutFrame.layout, liveLayout.handle, liveLayout.value) : undefined, [layoutFrame, liveLayout]);
  const pendingLayout = useMemo(() => liveLayout && layoutScope ? {
    layerIds: layoutScope.layerIds, apply: (layout: Parameters<typeof withLayoutHandleValue>[0]) => withLayoutHandleValue(layout, liveLayout.handle, liveLayout.value),
  } : undefined, [layoutScope, liveLayout]);
  const displayedScene = useMemo(() => {
    if (!layoutScope) return scene;
    const computed = resolveDesignScene(layoutEngine, displayedDocument, measureDesignText, {
      rootIds: layoutScope.rootIds,
      layout: pendingLayout,
    });
    return { ...scene, ...computed };
  }, [displayedDocument, layoutEngine, layoutScope, pendingLayout, scene]);
  // Only drawing and navigation see a trial. Gestures, web capture and editable targets use the saved scene.
  const artwork = trial?.projected ?? displayedDocument;
  const artworkScene = trial?.scene ?? displayedScene;
  const scripts = trial?.scriptResults ?? scriptResults;
  const paintDocument = useMemo(() => projectDesignScriptLayers(artwork, scripts), [artwork, scripts]);
  const paintScene = useMemo(() => paintDocument === artwork ? artworkScene
    : resolveDesignScene(layoutEngine, paintDocument, measureDesignText, { rootIds: paintDocument.rootIds, layout: pendingLayout }),
  [artwork, artworkScene, layoutEngine, paintDocument, pendingLayout]);
  const pathEdit = useDesignPathEdit({ id: pathEditingId ?? straightPathId, direct: Boolean(straightPathId), disabled: blocked,
    document, projected: displayedDocument, scene: displayedScene, revision, viewport, settings, onAction });
  const drawing = preview?.drawing;
  const drawingParent = drawing?.parentId ? scene[drawing.parentId] : undefined;
  const drawingPath = drawing?.geometry ? designVectorShape({ geometry: drawing.geometry }, drawing.bounds.width, drawing.bounds.height).paths[0] : undefined;
  const activePaint = paintPreview?.revision === revision && [...paintPreview.nodes.keys()].every((id) => selectedIds.includes(id))
    ? paintPreview : undefined;
  const activeCrop = preview?.crop && preview.crop.id === croppingId ? preview.crop : undefined;
  const gradientEdit = useDesignCanvasGradient({ document, projected: displayedDocument, scene: displayedScene, revision,
    selectedId: layoutId, preview: activePaint,
    visible: !trial && tool === 'select' && !editingId && !croppingId && !layoutAdjustmentId && !pathEditingId
      && !controls.space && !controls.panning && !controls.isActive() && !pathEdit.isDragging() && !dropPreview,
    onSave: (id, node, base) => onAction({ kind: 'gradient', id, node }, base) });
  const showEndpoints = Boolean(straightPathId && !gradientEdit && !dropPreview && !controls.space && !controls.isActive());
  const outlinedPathId = pathEditingId ?? (showEndpoints ? straightPathId : undefined);
  const isNavigationTool = tool === 'select' || tool === 'hand';
  const showSelection = !outlinedPathId && isNavigationTool;
  const showSelectionOverlays = !editingId && !dropPreview && !preview?.marquee;
  const hoverOutlineId = !trial && hoveredLayerId && hoveredLayerId !== outlinedPathId && (!showSelection || !visibleIds.includes(hoveredLayerId))
    ? hoveredLayerId : undefined;
  const placements = resize ? undefined : preview?.placements;
  const movingSelection = Boolean(layoutId && preview?.layerDrop && dropId === layoutId);
  const freeDropPosition = movingSelection && hoverDrop && !isFlowChild(displayedDocument, displayedScene, hoverDrop.id)
    ? hoverDrop.edits.find((edit) => edit.kind === 'update')?.node : undefined;
  const segmentPreview = pathEdit.segment;
  const inspectorPreview = useMemo(() => {
    if (!layoutId || (!placement && !liveLayout && !activeCrop && !movingSelection && !segmentPreview)) return undefined;
    const box = displayedScene[layoutId];
    const point = freeDropPosition ?? placements?.[layoutId] ?? box;
    return { id: layoutId, revision, x: point.x, y: point.y, width: box.width, height: box.height,
      rotation: placement?.rotation ?? draftDocument.nodes[layoutId].rotation ?? 0, layout: shownLayout, crop: activeCrop?.value, segment: segmentPreview };
  }, [activeCrop, displayedScene, draftDocument, freeDropPosition, layoutId, liveLayout, movingSelection, placement, placements, revision, segmentPreview, shownLayout]);
  useLayoutEffect(() => { onInspectorPreview(inspectorPreview); }, [inspectorPreview, onInspectorPreview]);
  useLayoutEffect(() => {
    const element = surface.current;
    if (element && element.ownerDocument.activeElement === element.ownerDocument.body) element.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    if (!surface.current) return;
    surface.current.style.cursor = '';
    if (croppingId || layoutAdjustmentId || pathEditingId) surface.current.focus({ preventScroll: true });
  }, [croppingId, layoutAdjustmentId, pathEditingId]);
  const padding = designCanvasCullingPadding;
  const range: Bounds = { ...toCanvasWorld(viewport, { x: -padding, y: -padding }),
    width: (size.width + 2 * padding) / scale, height: (size.height + 2 * padding) / scale };
  const renderRange = useDesignCanvasRenderRange(range, scale);
  const focus = agentFocus && externalFocus ? [...agentFocus, ...externalFocus] : agentFocus ?? externalFocus;
  const { cursorTargets, outlineIds, glowIds } = useDesignFocusOverlays(artworkScene, range, showSelectionOverlays ? focus : undefined, review.refining);
  const screenRange = {
    ...toCanvasWorld(viewport, { x: 0, y: 0 }), width: size.width / scale, height: size.height / scale,
  };
  useDesignFirstPaint(stage, { sentAt, trial: !!trial, focus: agentFocus, artwork, scene: artworkScene, screen: screenRange });
  const paint = gradientEdit?.paintPreview ?? activePaint;
  const shaders = useDesignCanvasShaders(stage, paintDocument, paintScene, screenRange, paint);
  const web = useDesignWebPreviews(webHost, projected, scene, screenRange, layoutId, webSession);
  const inlineWebId = web.live?.mode === 'inline' ? web.live.id : undefined;
  const inspect = interaction === 'inspect';
  const canvasRender = useMemo(() => ({ range: renderRange, editingId, inspect, paintPreview: paint,
    cropPreview: activeCrop, floating: hoverDrop, pathPreview: pathEdit.preview, drawingPreviews, inlineWebId, loadImage, translate: t }),
  [activeCrop, drawingPreviews, editingId, hoverDrop, inlineWebId, inspect, loadImage, paint, pathEdit.preview, renderRange, t]);
  const rasterContent = useMemo(() => ({ paintDocument, paintScene, canvasRender, placements, shaders, webImages: web.images }),
    [canvasRender, paintDocument, paintScene, placements, shaders, web.images]);
  const { gpu, bindArtwork, noteWheel, invalidateRaster } = useDesignCanvasRenderer({
    mounted: renderRange, content: rasterContent, shaders, panning: controls.panning,
    allowSnapshot: !shaders && !editingId && !preview && !dropPreview && !paint && !drawingPreviews && !web.live });
  useDesignCanvasWheel(surface, (event, pointer) => {
    if (editingId || controls.isActive() || pen.isPlacingAnchor() || pathEdit.isDragging() || freehand.isDrawing()) return;
    setHoveredLayerId(undefined);
    noteWheel();
    setViewport((current) => {
      if (event.ctrlKey || event.metaKey) return zoomViewport(current, pointer, current.scale * Math.exp(-event.deltaY * 0.006));
      if (event.shiftKey) return { ...current, x: current.x - (event.deltaX || event.deltaY) };
      return { ...current, x: current.x - event.deltaX, y: current.y - event.deltaY };
    });
  });
  const webLayer = web.live && displayedDocument.nodes[web.live.id];
  function overlayBox(id: string) {
    return moveOverlayBox(displayedScene[id], displayedScene, placements?.[id], hoverDrop?.id === id ? hoverDrop.center : undefined);
  }
  const webRequest = web.request && web.live && webLayer?.kind === 'web' && webLayer.url
    ? { ...web.request, node: { ...webLayer, url: webLayer.url }, box: overlayBox(web.live.id) } : web.request;
  const webLayerIds = useMemo(() => webHost ? Object.keys(document.nodes).filter((id) => document.nodes[id].kind === 'web') : [],
    [document.nodes, webHost]);
  const expandedWebId = web.live?.mode === 'expanded' ? web.live.id : undefined;
  const webToolbarIds = trial ? [] : expandedWebId ? [expandedWebId] : webLayerIds;
  const canDragWeb = tool === 'select' && !controls.space && !controls.panning;
  const webToolbars = webToolbarIds.map((id) => {
    const node = document.nodes[id];
    if (node?.kind !== 'web' || !displayedScene[id]?.visible) return null;
    const box = overlayBox(id);
    const bounds = box.visibleBounds;
    if (!bounds || (!expandedWebId && size.width && size.height && !intersectBounds(screenRange, bounds))) return null;
    const actions = webControlsFor(id);
    if (!actions) return null;
    const active = web.live?.id === id;
    const address = active && webLocation?.id === id && webLocation.source === node.url ? webLocation.address : node.url;
    return <DesignWebToolbar key={id} actions={actions} raised={active || layoutId === id} disabled={blocked || box.locked}
      deviceId={node.deviceId} address={address}
      anchor={{ x: viewport.x + bounds.x * scale, y: viewport.y + bounds.y * scale, width: bounds.width * scale }}
      onRefresh={() => { if (!active || !webGuest.current?.reload()) web.refresh(id); }}
      onMove={canDragWeb ? (event) => {
        if (surface.current) controls.onPointerDown(event, { id, surface: surface.current });
      } : undefined} translate={t} />;
  });
  const defaultGridSpacing = designGridSpacingRange.initial;
  const preferredGridSpacing = settings.grid === 'hidden' ? defaultGridSpacing : settings.gridSpacing[settings.grid];
  // Apply the spacing preference after the zoom clamp so every choice remains distinct.
  const gridStep = Math.min(36, Math.max(18, defaultGridSpacing * scale)) * preferredGridSpacing / defaultGridSpacing;
  const insertionArea = useCallback(() => {
    const area = readWorkArea(workArea.current, size);
    return { ...toCanvasWorld(viewport, area), width: area.width / viewport.scale, height: area.height / viewport.scale };
  }, [size, viewport]);

  const fitLayers = useCallback((ids: readonly string[]) => {
    const area = readWorkArea(workArea.current, size);
    setViewport((current) => fittedViewport(sceneBounds(scene, ids), area, current));
  }, [scene, size]);

  // Keep transient previews local to the canvas and the affected inspector fields.
  useImperativeHandle(ref, () => ({
    focus: () => surface.current?.focus({ preventScroll: true }),
    insertionArea,
    fitLayers,
    zoomTo: (level) => {
      const center = areaCenter(readWorkArea(workArea.current, size));
      setViewport((current) => zoomViewport(current, center, level));
    },
    panBy: ({ x, y }) => setViewport((current) => ({ ...current, x: current.x + x, y: current.y + y })),
    captureWebImages: web.captureExportImages,
    highlightLayer: setHoveredLayerId,
    previewPaint(base, nodes) {
      setPaintPreview((active) => nodes ? { revision: base, nodes } : active?.revision === base ? undefined : active);
    },
    previewFields(owner, updates) {
      setFieldDrafts((current) => {
        if (!updates && !current.has(owner)) return current;
        const next = new Map(current);
        if (updates) next.set(owner, updates);
        else next.delete(owner);
        return next;
      });
    },
  }), [fitLayers, insertionArea, size, web.captureExportImages]);

  const visibleAnnotations = !libraryPreview && annotations.visible ? (trial ? artwork : document).annotations : undefined;
  const navigationRoots = trial?.projected.rootIds ?? document.rootIds;
  const canFit = Boolean(navigationRoots.length || visibleAnnotations?.length);
  const canFitSelection = Boolean(visibleIds.length || (visibleAnnotations && annotationSelection.id));
  const showProgress = interaction === 'navigate' && (Boolean(trial) || !document.rootIds.length);
  const progressTarget = showProgress ? focusedBoards?.[0] : undefined;
  const trialFit = useRef<{ revision: string; ids: string[]; fitIds?: readonly string[]; before: CanvasViewport; fitted: CanvasViewport }>();
  useLayoutEffect(() => {
    if (!size.width || !size.height) return;
    const previous = trialFit.current;
    if (trial) {
      const boards = focusedBoards?.flatMap(({ agent, boardId }) =>
        agent === focusedBoards[0].agent && boardId && trial.scene[boardId]?.visible ? [boardId] : []) ?? [];
      const ids = boards.length ? boards : visibleIds;
      // Honor each explicit fit once, including a child on a new board. Keep manual navigation
      // until another request or board change, and restore the original viewport on discard.
      const { fitIds } = trial;
      const sameBoard = previous && previous.ids.length === ids.length && ids.every((id, i) => id === previous.ids[i]);
      if (!ids.length || (sameBoard && (!fitIds || fitIds === previous.fitIds))) return;
      const fitted = fittedViewport(sceneBounds(trial.scene, fitIds ?? ids), readWorkArea(workArea.current, size), viewport);
      trialFit.current = { revision, ids, fitIds, before: previous?.before ?? viewport, fitted };
      setViewport(fitted);
      return;
    }
    if (previous) {
      trialFit.current = undefined;
      // Keep the view on a committed board. A conflicting revision may have entirely different roots.
      const retained = revision !== previous.revision && previous.ids.every(id => scene[id]?.visible);
      if (!retained && viewport === previous.fitted) setViewport(previous.before);
      if (retained && fitRequest === null) lastFit.current = fitRequest;
    }
    if (lastFit.current === fitRequest) return;
    if (!canFit) {
      // Preserve the user's viewport when placing the first stroke or annotation on an empty canvas.
      if (drawingMode.enabled || isDesignAnnotationTool(tool)) lastFit.current = fitRequest;
      return;
    }
    const ids = fitRequest ?? document.rootIds;
    if (!ids.every((id) => scene[id])) return;
    lastFit.current = fitRequest;
    const area = readWorkArea(workArea.current, size);
    const selected = sceneBounds(scene, ids, fitRequest ? undefined : visibleAnnotations);
    const bounds = selected && auditFocus ? unionBounds([selected, ...auditFocus.rulers.map(({ from, to }) => boundsBetween(from, to))]) : selected;
    setViewport((current) => fittedViewport(bounds, area, current));
  }, [auditFocus, canFit, document.rootIds, drawingMode.enabled, fitRequest, focusedBoards, revision, scene, size, tool, trial, viewport, visibleAnnotations, visibleIds]);

  function fit(selection: boolean) {
    const area = readWorkArea(workArea.current, size);
    const items = selection ? visibleAnnotations?.filter(({ id }) => id === annotationSelection.id) : visibleAnnotations;
    const bounds = sceneBounds(navigationScene, selection ? visibleIds : navigationRoots, items);
    setViewport((current) => fittedViewport(bounds, area, current));
  }

  function zoomAtCenter(target: (scale: number) => number) {
    const center = areaCenter(readWorkArea(workArea.current, size));
    setViewport((current) => zoomViewport(current, center, target(current.scale)));
  }

  function zoom(direction: 'in' | 'out') {
    zoomAtCenter((scale) => scale * (direction === 'in' ? 1.25 : 0.8));
  }

  function changeTool(next: DesignTool) {
    if (isDesignAnnotationTool(next)) annotations.setVisible(true);
    onToolChange(next);
    surface.current?.focus({ preventScroll: true });
  }

  function cancelGesture() {
    if (surface.current) surface.current.style.cursor = '';
    controls.cancel();
  }

  const showBoardActions = !libraryPreview && !blocked && isNavigationTool && !editingId
    && !pathEditingId && !croppingId && !layoutAdjustmentId && !webSession && !annotationSelection.id;
  const { board, overview, targets } = review.selection;
  // A completed save must not take focus back from a later canvas pick or tool.
  const pendingAdoption = useRef<string>();
  useLayoutEffect(() => () => { pendingAdoption.current = undefined; }, [selectedIds, tool]);
  const refineBounds = showBoardActions && review.canSend && targets && !trial && !gradientEdit && showSelectionOverlays
    && !resize && placement?.rotation === undefined && !pathEdit.isDragging()
    ? unionBounds(targets.flatMap((id) => overlayBox(id)?.visibleBounds ?? [])) : undefined;

  function pickBoard(id: string) {
    onSelect([id]);
    beginPick?.(true)?.([id]);
  }

  function showAlternatives() {
    const target = overview?.();
    if (!target) return;
    if (target.select) pickBoard(target.select);
    fitLayers(target.ids);
    surface.current?.focus({ preventScroll: true });
  }

  function browseBoard(id: string, refineTargets?: readonly string[]) {
    if (!board) return;
    const from = scene[board];
    const to = scene[id];
    const pair = sceneBounds(scene, [board, id]);
    // Leave the overview on the first step. During close inspection, keep zoom and local position.
    if (pair && containsBounds(insertionArea(), pair)) {
      fitLayers([id]);
    } else {
      setViewport((current) => ({ ...current, x: current.x + (from.absoluteX - to.absoluteX) * current.scale,
        y: current.y + (from.absoluteY - to.absoluteY) * current.scale }));
    }
    // The refinement request carries its own reference. Leave the chat composer's draft alone.
    if (refineTargets) onSelect(refineTargets);
    else pickBoard(id);
  }
  async function adoptBoard(adopted: boolean) {
    if (!board) return;
    pendingAdoption.current = board;
    if (!await review.adopt(board, adopted) || pendingAdoption.current !== board) return;
    // Keep the options accessible after adopting a board from one of its children.
    beginPick?.(true)?.([]);
    onSelect([board]);
    fitLayers([board]);
    surface.current?.focus({ preventScroll: true });
  }

  return <div className="design-editor__canvas" onKeyDown={(event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !dismissRefinement.current) return;
    // Panning or stepping through options moves focus out of the composer. Keep Escape local to this canvas.
    if (event.target !== surface.current && !(event.target instanceof Node && workArea.current?.contains(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
    dismissRefinement.current();
  }} style={{
    // Match the viewport gap of portalled panels inside the zoomed canvas.
    '--design-panel-gap': `calc(${designPanelGap}px * var(--app-page-scale-inverse, 1))`,
    '--design-web-toolbar-height': `${designWebToolbarHeight}px`,
    '--design-web-toolbar-gap': `${designWebToolbarGap}px`,
  } as CSSProperties}>
    <div className="design-canvas__controls-area">
      <div className="design-canvas__toolbars">
        {pageNavigation && <DesignPageMenu navigation={pageNavigation} disabled={blocked} />}
        {!libraryPreview && <DesignTools toolbarRef={toolbarRef} tool={tool} disabled={blocked} navigationDisabled={navigationBlocked} onChange={changeTool}
          toolPanels={canvasPanels}
          position={settings.toolbarPosition} shortcuts={shortcuts} selectionActions={selectionActions}
          annotations={{ visible: annotations.visible, toggle: () => {
            annotations.setVisible(!annotations.visible);
            if (annotations.visible && annotationSelection.id) annotationSelection.onSelect(undefined);
            if (annotations.visible && isDesignAnnotationTool(tool)) changeTool('select');
          } }}
          drawingMode={drawingMode.enabled} onToggleDrawing={() => {
            pen.cancel();
            freehand.cancel();
            drawingMode.onToggle();
            surface.current?.focus({ preventScroll: true });
          }} translate={t} />}
        {!libraryPreview && toolbarActions}
        <DesignZoomControls scale={scale} disabled={navigationBlocked} canZoomIn={scale < maxScale} canZoomOut={scale > minScale} shortcuts={shortcuts}
          canFit={canFit} canFitSelection={canFitSelection} onZoom={zoom} onFit={fit}
          onZoomTo={(level) => zoomAtCenter(() => level)} translate={t} />
      </div>
      {!libraryPreview && ink && isDrawingInkTool(tool) ? <DesignDrawingControls tool={tool} ink={ink} disabled={drawingBlocked} position={settings.toolbarPosition}
        onChange={drawingMode.onChangeInk} translate={t} /> : null}
    </div>
    <div className="design-editor__stage" ref={surface} role="region" tabIndex={0} aria-label={t('feature.design.canvas')}
      data-tool={controls.space ? 'hand' : tool} data-panning={controls.panning} data-cropping={Boolean(croppingId)}
      data-design-background={settings.background} data-design-grid={settings.grid}
      style={{
        '--design-grid-step': `${gridStep}px`,
        '--design-grid-x': `${viewport.x % gridStep}px`,
        '--design-grid-y': `${viewport.y % gridStep}px`,
      } as CSSProperties}
      onContextMenu={(event) => {
        const controlClick = tool === 'select' && event.ctrlKey && shortcuts.platform === 'darwin';
        if (controlClick || (ink && (event.metaKey || event.ctrlKey)) || freehand.isDrawing()) { event.preventDefault(); return; }
        if (blocked || controls.isActive()) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        const point = { x: event.clientX, y: event.clientY };
        const screen = toCanvasScreen(event.currentTarget, point);
        const hit = hitTest(screen);
        const id = hit?.id
          ?? (hit?.layout || hit?.rotate || hit?.anchor !== undefined ? visibleIds[0] : undefined);
        onContextMenu({ point, world: toCanvasWorld(viewport, screen), id: id && Object.hasOwn(document.nodes, id) ? id : null });
      }}
      onPointerDown={(event) => {
        setHoveredLayerId(undefined);
        if (pen.isPlacingAnchor() || pathEdit.isDragging() || freehand.isDrawing()) return;
        if (!controls.space && !controls.isActive()) {
          if (ink && !drawingBlocked && event.button === 0 && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            const point = toCanvasScreen(event.currentTarget, { x: event.clientX, y: event.clientY });
            const id = hitTest(point)?.id;
            const sample = id ? sampleDesignInk(displayedDocument.nodes[id]) : undefined;
            if (sample) drawingMode.onChangeInk(sample);
            return;
          }
          if (freehand.onPointerDown(event) || pen.onPointerDown(event)) return;
          if ((pathEditingId || showEndpoints) && pathEdit.onPointerDown(event)) return;
        }
        controls.onPointerDown(event);
      }}
      onPointerMove={(event) => {
        if (freehand.isDrawing()) return;
        if (!controls.space && !controls.isActive()) {
          pen.onPointerMove(event);
          if ((pathEditingId || showEndpoints) && pathEdit.onPointerMove(event)) return;
        }
        const hovered = controls.onPointerMove(event);
        setHoveredLayerId(croppingId || layoutAdjustmentId || outlinedPathId || gradientEdit ? undefined : hovered);
      }}
      onPointerLeave={(event) => { setHoveredLayerId(undefined); pen.onPointerLeave(); event.currentTarget.style.cursor = ''; }}
      onDragOver={layerDragEvents.onDragOver} onDragLeave={layerDragEvents.onDragLeave} onDrop={layerDragEvents.onDrop}
      onPaste={(event) => { if (controls.isActive() || pen.preview || pathEdit.isDragging() || freehand.isDrawing()) event.stopPropagation(); }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (controls.isAdjustingProperties()) cancelGesture();
        if (pathEdit.isDragging()) {
          pathEdit.cancel();
          event.currentTarget.style.cursor = '';
        }
        controls.setSpace(false);
      }}
      onKeyUp={(event) => { if (event.code === 'Space') controls.setSpace(false); }}
      onKeyDown={(event) => {
        if (freehand.isDrawing()) {
          if (event.key === 'Escape') freehand.cancel();
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (pen.onKeyDown(event)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (pen.isPlacingAnchor() || pathEdit.isDragging()) {
          if (event.key === 'Escape') {
            pathEdit.cancel();
            event.currentTarget.style.cursor = '';
          }
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (controls.isAdjustingProperties()) {
          if (event.key === 'Escape') {
            cancelGesture();
            event.preventDefault();
          }
          event.stopPropagation();
          return;
        }
        if (navigationBlocked) return;
        if (!blocked && (croppingId || layoutAdjustmentId || pathEditingId) && event.key === 'Escape') {
          onExitAdjustment();
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (!blocked && !event.metaKey && !event.ctrlKey && !event.altKey && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
          event.preventDefault();
          const area = readWorkArea(workArea.current, size);
          const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
          const id = visibleIds[0] ?? null;
          const anchor = id ? scene[id].paintBounds : undefined;
          const position = anchor ? {
            x: Math.max(area.x, Math.min(area.x + area.width, viewport.x + anchor.x * scale)),
            y: Math.max(area.y, Math.min(area.y + area.height, viewport.y + anchor.y * scale)),
          } : areaCenter(area);
          onContextMenu({ id, point: { x: left + position.x * width / (size.width || 1), y: top + position.y * height / (size.height || 1) } });
        } else if (event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey) {
          event.preventDefault();
          controls.setSpace(true);
        } else if (event.key === 'Escape') {
          cancelGesture();
        } else if (!event.defaultPrevented && !event.nativeEvent.isComposing) {
          const action = shortcuts.match(event.nativeEvent)?.id;
          if (action === 'zoomIn' || action === 'zoomOut') {
            event.preventDefault();
            zoom(action === 'zoomIn' ? 'in' : 'out');
          } else if (action === 'fit' || action === 'fitSelection') {
            event.preventDefault();
            fit(action === 'fitSelection' && canFitSelection);
          }
        }
      }}>
      <canvas ref={gpu} className="design-canvas__artwork" aria-hidden="true" />
      <Stage ref={stage} width={size.width} height={size.height}>
        <Layer ref={bindLayer}>
          <Group ref={bindArtwork} designViewport={viewport}>
            <DesignRasterInvalidationContext.Provider value={invalidateRaster}>
              <DesignCanvasLayers document={paintDocument} scene={paintScene} placements={placements} shaders={shaders} webImages={web.images}
                canvas={canvasRender} scale={scale} />
            </DesignRasterInvalidationContext.Provider>
          </Group>
          <Group x={viewport.x} y={viewport.y} scaleX={scale} scaleY={scale}>
            {settings.showPixelGrid && scale >= 4 ? <PixelGrid range={range} scale={scale} /> : null}
            {dropFrameId ? <DesignCanvasSelection projected={displayedDocument} scene={displayedScene}
              ids={outlineIds([dropFrameId])} scale={scale} handles={false} /> : null}
            {showSelectionOverlays ? <>
              {hoverOutlineId ? <DesignCanvasSelection projected={displayedDocument} scene={displayedScene}
                ids={outlineIds([hoverOutlineId])} placements={placements} scale={scale} handles={false} hover /> : null}
              {focusedBoards ? cursorTargets?.map(({ boardId, ids, agent }) => <DesignCanvasSelection key={JSON.stringify([agent?.threadId, boardId])}
                projected={artwork} scene={artworkScene} ids={outlineIds(ids)} scale={scale} handles={false} />)
                : !trial && showSelection ? <DesignCanvasSelection projected={displayedDocument} scene={displayedScene} ids={outlineIds(visibleIds)}
                placements={placements} scale={scale} dimensions={!refineBounds} handles={tool === 'select' && !web.live && !controls.space && !controls.panning
                  && !straightPathId && !blocked && !croppingId && !layoutAdjustmentId && !gradientEdit} /> : null}
            </> : null}
            {!trial && auditFocus && showSelectionOverlays && !preview && <DesignAuditRulers rulers={auditFocus.rulers} scale={scale} />}
            {!trial && layoutAdjustmentId && !dropPreview && !controls.space && !controls.panning && !preview?.marquee && !preview?.placements
              ? <DesignCanvasLayoutHandles id={layoutAdjustmentId} document={displayedDocument} scene={displayedScene} scale={scale}
                disabled={blocked} preview={liveLayout && shownLayout ? { ...liveLayout, layout: shownLayout } : undefined} /> : null}
            {preview?.marquee ? <Rect {...preview.marquee} listening={false} stroke={designSelectionColor} strokeWidth={1 / scale}
              fill={marqueeFill} /> : null}
            {drawing && !drawing.click ? <Group {...drawingPreview(drawing.bounds, drawingParent)} listening={false}>
              {drawingPath ? <Path data={drawingPath.data} lineCap={drawingPath.lineCap} lineJoin="round" stroke={designSelectionColor} strokeWidth={1 / scale} />
                : drawing.tool === 'ellipse' ? <Ellipse x={drawing.bounds.width / 2} y={drawing.bounds.height / 2}
                radiusX={drawing.bounds.width / 2} radiusY={drawing.bounds.height / 2} stroke={designSelectionColor}
                strokeWidth={1 / scale} /> : <Rect width={drawing.bounds.width}
                height={drawing.bounds.height} stroke={designSelectionColor} strokeWidth={1 / scale} />}
              <Group {...unreflect(drawing.bounds.width, drawing.bounds.height, {
                scaleX: drawingParent?.scaleX ?? 1, scaleY: drawingParent?.scaleY ?? 1,
              })}>
                <DimensionTag width={drawing.bounds.width} height={drawing.bounds.height} scale={scale} />
              </Group>
            </Group> : null}
            {pen.preview ? <DesignPathOverlay {...pen.preview} scale={scale} drawing
              showPath={!styledPen} pose={pen.preview.parentId === null ? undefined : scene[pen.preview.parentId]} /> : null}
            {pathEdit.overlay && !controls.panning && (pathEditingId || showEndpoints)
              ? <DesignPathOverlay {...pathEdit.overlay} endpoints={showEndpoints} scale={scale} /> : null}
            {(preview?.guides ?? pathEdit.guides)?.map((guide, index) => <Line key={`${guide.axis}:${index}`} listening={false}
              points={guide.points} stroke="#e05a9d" strokeWidth={1 / scale} dash={[4 / scale, 3 / scale]} />)}
          </Group>
        </Layer>
      </Stage>
      {cursorTargets?.map(({ agent, boardId, ids }) =>
        <DesignAgentGlow key={JSON.stringify([agent?.threadId, boardId])} ids={outlineIds(ids)} agent={agent} scene={artworkScene} viewport={viewport} />)}
      {glowIds?.map((id) => <DesignAgentGlow key={id} refining ids={[id]} scene={artworkScene} viewport={viewport} />)}
      {gradientEdit ? <DesignCanvasGradient key={gradientEdit.key} {...gradientEdit.guides}
        viewport={viewport} surface={surface} disabled={blocked} translate={t} /> : null}
      {!libraryPreview && <DesignAnnotations annotations={trial ? artwork.annotations : document.annotations} controls={annotations} scene={artworkScene} placements={placements}
        surface={surface} viewport={viewport} size={size} revision={revision} translate={t} onSelect={annotationSelection.onSelect}
        selectedId={annotationSelection.id} preview={annotationSelection.preview} drawing={preview?.annotation}
        interactive={!blocked && tool === 'select' && !controls.space && !controls.panning && !drawingMode.enabled && !web.live} />}
    </div>
    {webHost && webRequest && automaticWebAccess ?
      <DesignWebPreview ref={webGuest} key={web.live ? `live:${webRequest.id}:${webRequest.node.url}` : `snapshot:${webRequest.id}:${webRequest.key}`}
        networkAccess={automaticWebAccess} request={webRequest} session={web.live}
        viewport={viewport} size={size}
        expandedSize={{ width: expandedSize.width, height: Math.max(0, expandedSize.height - designWebToolbarHeight - designWebToolbarGap) }}
        host={webHost} reportFailure={web.reportFailure} onSnapshot={web.record} onNavigate={onWebNavigate} translate={t} /> : null}
    {webHost && web.exportCapture ? <DesignWebPreview key={`export:${web.exportCapture.request.id}:${web.exportCapture.request.key}`}
      networkAccess={web.exportCapture.networkAccess} request={web.exportCapture.request} viewport={viewport} size={size} expandedSize={expandedSize} host={webHost}
      reportFailure={false} onSnapshot={web.exportCapture.onSnapshot} onNavigate={onWebNavigate} translate={t} /> : null}
    {webToolbars}
    <div className="design-canvas__work-area" ref={workArea}>
      {activeAgents || cursorTargets?.length ? <DesignAgentCursors targets={cursorTargets} activeAgents={activeAgents}
        pending={showProgress && !progressTarget} progressTarget={progressTarget} document={artwork} scene={artworkScene}
        viewport={viewport} translate={t} /> : null}
      {showBoardActions && <DesignBoardActions context={reviewContext} projected={projected} loadImage={loadImage} translate={t}
        viewport={viewport} size={size} bounds={refineBounds} workArea={workArea} dismissRefinement={dismissRefinement}
        focusCanvas={() => surface.current?.focus({ preventScroll: true })}
        onBrowse={browseBoard} onAdopt={(adopted) => void adoptBoard(adopted)} onHoverLayer={setHoveredLayerId}
        onPick={(id) => { pickBoard(id); fitLayers([id]); surface.current?.focus({ preventScroll: true }); }} onOverview={showAlternatives} />}
    </div>
    {editingId ? renderTextInput(viewport) : null}
    {!libraryPreview && tool === 'comment' && <DesignComments ref={comments} context={reviewContext} viewport={viewport}
      disabled={blocked} translate={t} onClose={() => changeTool('select')} />}
  </div>;
});

function moveOverlayBox(box: DesignLayerBox, scene: DesignScene, placement: LayerPlacement | undefined, floating: Point | undefined) {
  if (!placement && !floating) return box;
  const parent = box.parentId ? scene[box.parentId] : undefined;
  const center = toWorld(box, { x: box.width / 2, y: box.height / 2 });
  const delta = floating ? { x: floating.x - center.x, y: floating.y - center.y }
    : toWorldVector(parent, { x: (placement?.x ?? box.x) - box.x, y: (placement?.y ?? box.y) - box.y });
  const shift = (bounds: Bounds) => ({ ...bounds, x: bounds.x + delta.x, y: bounds.y + delta.y });
  return { ...box, absoluteX: box.absoluteX + delta.x, absoluteY: box.absoluteY + delta.y,
    paintBounds: shift(box.paintBounds), visibleBounds: floating ? shift(box.paintBounds) : box.visibleBounds && shift(box.visibleBounds) };
}

function PixelGrid({ range, scale }: Readonly<{ range: Bounds; scale: number }>) {
  const x0 = Math.floor(range.x);
  const y0 = Math.floor(range.y);
  const x1 = Math.ceil(range.x + range.width);
  const y1 = Math.ceil(range.y + range.height);
  const columns = Math.ceil(range.width) + 1;
  const rows = Math.ceil(range.height) + 1;
  return <Shape listening={false} sceneFunc={(context) => {
    context.beginPath();
    for (let index = 0; index <= columns; index += 1) {
      const x = x0 + index;
      context.moveTo(x, y0);
      context.lineTo(x, y1);
    }
    for (let index = 0; index <= rows; index += 1) {
      const y = y0 + index;
      context.moveTo(x0, y);
      context.lineTo(x1, y);
    }
    context.setAttr('strokeStyle', 'rgba(117, 123, 154, 0.22)');
    context.setAttr('lineWidth', 1 / scale);
    context.stroke();
  }} />;
}

function zoomViewport(current: CanvasViewport, anchor: Point, targetScale: number): CanvasViewport {
  const scale = Math.min(maxScale, Math.max(minScale, targetScale));
  const ratio = scale / current.scale;
  return { scale, x: anchor.x - (anchor.x - current.x) * ratio, y: anchor.y - (anchor.y - current.y) * ratio };
}

function sceneBounds(scene: DesignScene, ids: readonly string[], annotations?: readonly DesignAnnotation[]): Bounds | undefined {
  const boxes = ids.filter((id) => scene[id]?.visible).map((id) => scene[id].paintBounds);
  for (const item of annotations ?? []) {
    const point = designAnnotationPoint(item.anchor, scene);
    if (!point) continue;
    const target = item.kind === 'note' && item.target ? designAnnotationPoint(item.target, scene) : undefined;
    boxes.push(designAnnotationVisualBounds(item, point, target));
  }
  return unionBounds(boxes);
}

function readWorkArea(element: HTMLDivElement | null, size: Size): Bounds {
  if (!element || element.clientWidth < 48 || element.clientHeight < 48) return { x: 0, y: 0, ...size };
  // Use the same palette insets as CSS, in the local pixels Konva uses.
  return { x: element.offsetLeft, y: element.offsetTop, width: element.clientWidth, height: element.clientHeight };
}

function areaCenter(area: Bounds): Point {
  return { x: area.x + area.width / 2, y: area.y + area.height / 2 };
}

function fittedViewport(bounds: Bounds | undefined, area: Bounds, fallback: CanvasViewport): CanvasViewport {
  if (!bounds || !area.width || !area.height) return fallback;
  const width = Math.max(bounds.width, 1);
  const height = Math.max(bounds.height, 1);
  const padding = Math.min(fitPadding, area.width / 8, area.height / 8);
  const scale = Math.max(minScale, Math.min(1.5, (area.width - 2 * padding) / width, (area.height - 2 * padding) / height));
  return { x: area.x + (area.width - width * scale) / 2 - bounds.x * scale,
    y: area.y + (area.height - height * scale) / 2 - bounds.y * scale, scale };
}
