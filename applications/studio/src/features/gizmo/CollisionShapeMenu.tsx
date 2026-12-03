import { useEffect, useRef } from 'react';
import { vec3 } from 'gl-matrix';
import { ColliderNode, MathUtils, Node, Raycaster, TriggerNode } from 'cleo';
import { useContextMenu, type MenuEntry } from '@cleo/app-kit/ui';
import { viewRectOf } from '@cleo/app-kit/engine/viewRect';
import { useCleoEngine } from '../EngineContext';
import { usePlayback } from '../PlaybackContext';
import type { ShapeDescription } from '../engineContextTypes';
import { isWithinTemplateInstance } from '../../utils/templates';
import { shapeFrame, type OwnerPose } from './collisionGizmoMath';
import {
  COLLISION_SHAPE_DELETE, COLLISION_SHAPE_FRAME, COLLISION_SHAPE_MENU, remapCollisionShapeSelection, setCollisionShapeSelection,
  type CollisionChannel, type CollisionShapeMenuRequest, type CollisionShapeRef,
} from './collisionSelection';
import {
  PRIMITIVE_SHAPE_TYPES, convertShape, duplicateShape, removeShapeAt, shapeTypeLabel,
} from '../nodeInspector/physicsEditors/shapeListOps';

/**
 * A collision shape's menu in the viewport: double-click a shape of the selected Collider (or 3D Trigger), or
 * right-click its dot (CollisionGizmo), and it is selected and its menu opens at the pointer: replace it with another
 * primitive, duplicate, frame or delete it, as its inspector row does.
 *
 * Its own component, mounted for as long as the scene or template tab is, not CollisionGizmo's part: a double-click's
 * FIRST click picks whatever the viewport picks there (the landscape under a fence post, a model the shape wraps),
 * and the selection it makes can unmount the gizmo before the double-click arrives. What the double-click means is
 * the node selected when it BEGAN.
 */

const ownerPose = (node: Node): OwnerPose => ({ position: node.worldPosition, quaternion: node.worldQuaternion, scale: node.worldScale });

/** The shapes `node` authors on `channel`: a Collider's are the body's, a 3D Trigger's the trigger's. */
function shapesOf(node: Node | null | undefined, channel: CollisionChannel): ShapeDescription[] | undefined {
  if (channel === 'body') return node instanceof ColliderNode ? node.shapes as ShapeDescription[] : undefined;
  return node instanceof TriggerNode && !node.is2D ? node.shapes as ShapeDescription[] : undefined;
}

interface Props {
  selectedNodeId: string | null;
  viewportRef: React.RefObject<HTMLDivElement>;
}

export default function CollisionShapeMenu({ selectedNodeId, viewportRef }: Props) {
  const { instance, editorScene, eventEmitter, editorMode } = useCleoEngine();
  const { isPlayMode } = usePlayback();
  const menu = useContextMenu('Collision shape');

  // Read by the listeners, which are bound once.
  const live = useRef({ instance, editorScene, editorMode, isPlayMode, selectedNodeId });
  live.current = { instance, editorScene, editorMode, isPlayMode, selectedNodeId };

  const listOf = (channel: CollisionChannel, id: string) => shapesOf(live.current.editorScene?.getNodeById(id), channel);

  /** A node whose shapes can be edited here: a Collider or 3D Trigger, not a placed template's part in Scene mode. */
  const editable = (id: string | null): id is string => {
    const { editorScene: scene, editorMode: mode, isPlayMode: playing } = live.current;
    const node = id && scene && id !== scene.root?.id ? scene.getNodeById(id) : null;
    if (!node || playing || (!shapesOf(node, 'body') && !shapesOf(node, 'trigger'))) return false;
    return !(mode === 'scene' && isWithinTemplateInstance(node));
  };

  /** A whole new shape list for `nodeId`'s `channel`, as the inspector's row actions write one: one undo step. */
  const commitShapes = (nodeId: string, channel: CollisionChannel, next: ShapeDescription[]) => {
    const target = live.current.editorScene?.getNodeById(nodeId);
    if (!target || !shapesOf(target, channel)) return;
    (target as ColliderNode | TriggerNode).shapes = next as any;
    eventEmitter.emit('PHYSICS_CHANGED');
    eventEmitter.emit('SCENE_CHANGED', { kind: 'physics', node: target });
  };

  /** What can be done to one shape from the viewport: the inspector row's actions, read when chosen. */
  const entriesFor = (ref: CollisionShapeRef): MenuEntry[] => {
    const shape = listOf(ref.channel, ref.nodeId)?.[ref.index];
    if (!shape) return [];
    const edit = (change: (list: ShapeDescription[]) => ShapeDescription[]) => () => {
      const list = listOf(ref.channel, ref.nodeId);
      if (list?.[ref.index]) commitShapes(ref.nodeId, ref.channel, change(list));
    };
    return [
      {
        kind: 'submenu', label: 'Replace with', title: 'The same space as another shape: offset and rotation kept',
        items: PRIMITIVE_SHAPE_TYPES.filter(type => type !== shape.type).map<MenuEntry>(type => ({
          kind: 'item', label: shapeTypeLabel(type),
          onSelect: edit(list => list.map((s, i) => (i === ref.index ? convertShape(s, type) : s))),
        })),
      },
      {
        kind: 'item', label: 'Duplicate', onSelect: () => {
          edit(list => duplicateShape(list, ref.index))();
          setCollisionShapeSelection(eventEmitter, { ...ref, index: ref.index + 1 });
        },
      },
      { kind: 'item', label: 'Frame', onSelect: () => eventEmitter.emit(COLLISION_SHAPE_FRAME, ref) },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', danger: true, onSelect: () => deleteShape(ref) },
    ];
  };

  /** Remove one shape, and move the shape selection past it. */
  const deleteShape = (ref: CollisionShapeRef) => {
    const list = listOf(ref.channel, ref.nodeId);
    if (!list?.[ref.index]) return;
    commitShapes(ref.nodeId, ref.channel, removeShapeAt(list, ref.index));
    remapCollisionShapeSelection(eventEmitter, ref.nodeId, ref.channel, k => (k === ref.index ? null : k > ref.index ? k - 1 : k));
  };

  /** Select shape `ref` (and its node, when another one was picked meanwhile) and open its menu at the pointer. */
  const openFor = (at: { clientX: number; clientY: number }, ref: CollisionShapeRef) => {
    if (live.current.selectedNodeId !== ref.nodeId) eventEmitter.emit('SELECT_NODE', ref.nodeId);
    // After the node: a node selection clears a shape's.
    setCollisionShapeSelection(eventEmitter, ref);
    menu.open({ clientX: at.clientX, clientY: at.clientY, preventDefault: () => {} }, entriesFor(ref));
  };

  /**
   * The shape of `nodeId` under the pointer (the selected node's: its wireframe shows whatever the eye menu says,
   * editorHelpers): the nearest one the ray meets from
   * outside (one inside another: the inner one, met first). A shape round the camera itself (the hull of the house
   * it stands in) only when the ray meets nothing else. Null when the pointer misses them all.
   */
  const shapeUnder = (nodeId: string, clientX: number, clientY: number): CollisionShapeRef | null => {
    const { instance: inst, editorScene: scene } = live.current;
    const target = scene?.getNodeById(nodeId);
    const cam = inst?.scene?.activeCamera?.camera;
    const rect = viewRectOf(inst, viewportRef.current);
    if (!target || !cam || !rect) return null;
    const ray = Raycaster.screenToRay(clientX - rect.left, clientY - rect.top, rect.width, rect.height, cam);
    const owner = ownerPose(target);
    let outside: { ref: CollisionShapeRef; t: number } | null = null;
    let around: { ref: CollisionShapeRef; t: number } | null = null;
    for (const channel of ['body', 'trigger'] as const) {
      (shapesOf(target, channel) ?? []).forEach((shape, index) => {
        const frame = shapeFrame(owner, shape);
        // A plane is flat: give it a sliver of depth so it can be hit at all.
        const half = frame.half.map(h => Math.max(h, 0.02));
        const t = MathUtils.rayOrientedBoxIntersection(ray.origin, ray.direction, frame.centre, frame.axes, half);
        if (t === null) return;
        const d = vec3.subtract(vec3.create(), ray.origin, frame.centre);
        const inside = frame.axes.every((axis, a) => Math.abs(vec3.dot(d, axis)) <= half[a]);
        const hit = { ref: { nodeId, channel, index }, t };
        if (inside) { if (!around || t < around.t) around = hit; }
        else if (!outside || t < outside.t) outside = hit;
      });
    }
    const best = (outside ?? around) as { ref: CollisionShapeRef } | null;
    return best ? best.ref : null;
  };

  const openForRef = useRef(openFor); openForRef.current = openFor;
  const shapeUnderRef = useRef(shapeUnder); shapeUnderRef.current = shapeUnder;
  const editableRef = useRef(editable); editableRef.current = editable;

  // The node selected when a double-click began, and the double-click itself.
  const pressRef = useRef<string | null>(null);
  useEffect(() => {
    // On the window, asking the viewport on each event: this mounts with the tab, which can be before its viewport
    // element exists, and the element can be replaced under it.
    const inViewport = (event: Event) => {
      const viewport = viewportRef.current;
      return !!viewport && event.target instanceof globalThis.Node && viewport.contains(event.target);
    };
    const onDown = (event: MouseEvent) => {
      if (event.button !== 0 || !inViewport(event)) return;
      // The browser's own count: the second press of a double-click (detail 2) keeps the node the first one found,
      // however long the first click's pick kept the page busy (a timer of our own read that as a new press).
      if (event.detail > 1) return;
      const id = live.current.selectedNodeId;
      pressRef.current = editableRef.current(id) ? id : null;
    };
    const onDouble = (event: MouseEvent) => {
      const nodeId = pressRef.current;
      if (!nodeId || !inViewport(event) || !editableRef.current(nodeId)) return;
      const hit = shapeUnderRef.current(nodeId, event.clientX, event.clientY);
      if (hit) openForRef.current(event, hit);
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('dblclick', onDouble);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('dblclick', onDouble);
    };
  }, [viewportRef]);

  // A dot's right-click (CollisionGizmo).
  useEffect(() => {
    const onRequest = (request: CollisionShapeMenuRequest) => {
      if (editableRef.current(request.ref.nodeId)) openForRef.current(request, request.ref);
    };
    eventEmitter.on(COLLISION_SHAPE_MENU, onRequest);
    return () => { eventEmitter.off(COLLISION_SHAPE_MENU, onRequest); };
  }, [eventEmitter]);

  // The Delete key in the viewport while a shape is picked (viewport/useViewportKeys).
  const deleteShapeRef = useRef(deleteShape);
  deleteShapeRef.current = deleteShape;
  useEffect(() => {
    const onDelete = (ref: CollisionShapeRef) => {
      if (editableRef.current(ref.nodeId)) deleteShapeRef.current(ref);
    };
    eventEmitter.on(COLLISION_SHAPE_DELETE, onDelete);
    return () => { eventEmitter.off(COLLISION_SHAPE_DELETE, onDelete); };
  }, [eventEmitter]);

  // Play has no shapes to edit.
  useEffect(() => { if (isPlayMode) menu.close(); }, [isPlayMode]); // eslint-disable-line react-hooks/exhaustive-deps

  return menu.element;
}
