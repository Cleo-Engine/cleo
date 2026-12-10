import { useEffect, useRef, useState } from 'react';
import { quat, vec3 } from 'gl-matrix';
import { Node, type CleoEngine, type Scene } from 'cleo';
import TransformGizmoView, { type GizmoBus } from '@cleo/app-kit/gizmo/TransformGizmo';
import type { TransformPatch } from '@cleo/app-kit/gizmo/gizmoDrag';
import { solvedPoseLocals } from '../bakeMotion';
import type { MotionPose } from '../motionDoc';
import { modelPose, type MotionRig } from '../motionRig';
import { rotateBone } from '../poseDrag';
import { handlePoint, type PuppetHandle } from '../puppet';
import { solvePuppet, type DragEnd, type PuppetOptions } from './PuppetLayer';
import type { MotionStage } from './motionStage';

// The gizmo on the selected handle, as the viewport's Move / Rotate switch has it:
//
//   Move     arrows on the world's axes at the handle: a drag pulls the joint along one axis (or across one
//            plane), the figure following as a handle drag has it (puppet.ts), every bone keeping its length
//   Rotate   rings on the handle's bone, in its own axes: a twist the handles cannot give (a forearm turned
//            palm up, a head tilted)
//
// Both are the app-kit transform gizmo (Studio's own) on an invisible proxy node parked on the joint, as Studio's
// BoneGizmo does. A gizmo drag poses the frame under the playhead the way a handle drag does (one undo step, a
// key made there if there is none).

const PROXY = 'Motion stage · bone gizmo';

export type PoseGizmoMode = 'position' | 'rotation';

interface Props {
  instance: CleoEngine | null;
  scene: Scene | null;
  bus: GizmoBus & { on(event: string, fn: (...a: any[]) => void): unknown; off(event: string, fn: (...a: any[]) => void): unknown };
  viewportRef: React.RefObject<HTMLDivElement>;
  stage: React.MutableRefObject<MotionStage | null>;
  rig: MotionRig | null;
  /** The figure at the playhead. */
  pose: MotionPose | null;
  /** The selected handle the gizmo sits on, or null: no gizmo. */
  handle: PuppetHandle | null;
  mode: PoseGizmoMode;
  /** How a Move drag solves (the handles' own options). */
  options: PuppetOptions;
  onBegin: () => MotionPose | null;
  onPreview: (pose: MotionPose) => void;
  onCommit: (pose: MotionPose) => void;
  /** A Rotate drag ends. */
  onEnd: (cancelled: boolean) => void;
  /** A Move drag ends: as a handle drag's (a hips move may ask about the feet). */
  onMoveEnd: (end: DragEnd) => void;
}

export function PoseGizmos(props: Props) {
  const { instance, scene, bus, viewportRef, stage, rig, pose, handle, mode } = props;
  const live = useRef(props);
  live.current = props;
  const drag = useRef<{ start: MotionPose; pose: MotionPose; handle: PuppetHandle; mode: PoseGizmoMode; target: vec3 | null } | null>(null);
  const gizmoDragging = useRef(false);

  const [proxyId, setProxyId] = useState<string | null>(null);
  const proxy = useRef<Node | null>(null);
  useEffect(() => {
    if (!scene) return;
    const n = new Node(PROXY);
    scene.addNode(n);
    proxy.current = n;
    setProxyId(n.id);
    return () => { scene.removeNode(n); proxy.current = null; setProxyId(null); };
  }, [scene]);
  /** Put the proxy on the selected handle, as the figure shows it: the arrows on the world's axes, the rings on the bone's. */
  const park = () => {
    const { rig: r, pose: p, handle: h, mode: m } = live.current;
    const n = proxy.current, s = stage.current;
    if (!n || !s || !r || !p || !h || gizmoDragging.current) return;
    const model = modelPose(r.bones, solvedPoseLocals(r, p));
    if (m === 'position') {
      n.setPosition(s.worldOf(handlePoint(r, model, h)));
      n.setQuaternion(quat.create());
    } else {
      n.setPosition(s.worldOf(model.pos[h.bone]));
      n.setQuaternion(quat.normalize(quat.create(), model.rot[h.bone]));
    }
  };
  useEffect(park, [rig, pose, handle, mode, stage, proxyId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Only the gizmo's own drags (they name the proxy) are this component's.
    const start = (info?: { nodeId?: string }) => { if (info?.nodeId && info.nodeId === proxy.current?.id) gizmoDragging.current = true; };
    const end = () => {
      if (!gizmoDragging.current) return;
      gizmoDragging.current = false;
      const was = drag.current;
      drag.current = null;
      if (was?.mode === 'position') {
        if (was.target) live.current.onMoveEnd({ cancelled: false, handle: was.handle, start: was.start, target: was.target });
        else live.current.onEnd(false);
      } else if (was) live.current.onEnd(false);
      park();
    };
    bus.on('GIZMO_DRAG_START', start);
    bus.on('GIZMO_DRAG_END', end);
    return () => { bus.off('GIZMO_DRAG_START', start); bus.off('GIZMO_DRAG_END', end); };
  }, [bus]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDrag = (_id: string, patch: TransformPatch) => {
    const { rig: r, handle: h, mode: m } = live.current;
    const s = stage.current;
    if (!r || !h || !s || patch.kind !== m) return;
    if (!drag.current) {
      const begun = live.current.onBegin();
      if (!begun) return;
      drag.current = { start: begun, pose: begun, handle: h, mode: m, target: null };
    }
    const d = drag.current;
    let next: MotionPose;
    if (patch.kind === 'position') {
      // The proxy is top-level: its local position is the world's.
      proxy.current?.setPosition(patch.local);
      d.target = vec3.clone(s.modelOf(patch.local));
      next = solvePuppet(r, d.start, d.handle, d.target, live.current.options, false);
    } else if (patch.kind === 'rotation') {
      // The proxy is top-level and the character root only scales: its rotation is the bone's model rotation.
      proxy.current?.setQuaternion(patch.localQuat);
      next = rotateBone(r, d.pose, d.handle.bone, patch.localQuat);
    } else return;
    d.pose = next;
    live.current.onPreview(next);
    live.current.onCommit(next);
  };

  return (
    <TransformGizmoView instance={instance} scene={scene} bus={bus}
                        selectedNodeId={handle && pose ? proxyId : null}
                        mode={mode} space={mode === 'position' ? 'world' : 'local'} onTransformChange={onDrag} viewportRef={viewportRef} />
  );
}
