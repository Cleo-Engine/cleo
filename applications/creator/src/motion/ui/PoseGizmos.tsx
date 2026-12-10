import { useEffect, useRef, useState } from 'react';
import { quat } from 'gl-matrix';
import { Node, type CleoEngine, type Scene } from 'cleo';
import TransformGizmoView, { type GizmoBus } from '@cleo/app-kit/gizmo/TransformGizmo';
import type { TransformPatch } from '@cleo/app-kit/gizmo/gizmoDrag';
import { solvedPoseLocals } from '../bakeMotion';
import type { MotionPose } from '../motionDoc';
import { modelPose, type MotionRig } from '../motionRig';
import { rotateBone } from '../poseDrag';
import type { MotionStage } from './motionStage';

// The rotate rings on the selected handle's bone -- for a twist the handles cannot give: a forearm turned
// palm up, a head tilted. They are the app-kit transform gizmo (Studio's own) on an invisible proxy node
// parked on the joint, as Studio's BoneGizmo does. A ring drag poses the frame under the playhead the way a
// handle drag does (one undo step, a key made there if there is none).

const PROXY = 'Motion stage · bone gizmo';

interface Props {
  instance: CleoEngine | null;
  scene: Scene | null;
  bus: GizmoBus & { on(event: string, fn: (...a: any[]) => void): unknown; off(event: string, fn: (...a: any[]) => void): unknown };
  viewportRef: React.RefObject<HTMLDivElement>;
  stage: React.MutableRefObject<MotionStage | null>;
  rig: MotionRig | null;
  /** The figure at the playhead. */
  pose: MotionPose | null;
  /** The bone the rings turn (the selected handle's), or null: no rings. */
  bone: number | null;
  onBegin: () => MotionPose | null;
  onPreview: (pose: MotionPose) => void;
  onCommit: (pose: MotionPose) => void;
  onEnd: (cancelled: boolean) => void;
}

export function PoseGizmos(props: Props) {
  const { instance, scene, bus, viewportRef, stage, rig, pose, bone } = props;
  const live = useRef(props);
  live.current = props;
  const ring = useRef<{ pose: MotionPose } | null>(null);
  const ringDragging = useRef(false);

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
  /** Put the proxy on the selected joint, as the figure shows it. */
  const park = () => {
    const { rig: r, pose: p, bone: i } = live.current;
    const n = proxy.current, s = stage.current;
    if (!n || !s || !r || !p || i === null || ringDragging.current) return;
    const model = modelPose(r.bones, solvedPoseLocals(r, p));
    n.setPosition(s.worldOf(model.pos[i]));
    n.setQuaternion(quat.normalize(quat.create(), model.rot[i]));
  };
  useEffect(park, [rig, pose, bone, stage, proxyId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Only the rings' own drags (they name the proxy) are this component's.
    const start = (info?: { nodeId?: string }) => { if (info?.nodeId && info.nodeId === proxy.current?.id) ringDragging.current = true; };
    const end = () => {
      if (!ringDragging.current) return;
      ringDragging.current = false;
      const was = ring.current;
      ring.current = null;
      if (was) live.current.onEnd(false);
      park();
    };
    bus.on('GIZMO_DRAG_START', start);
    bus.on('GIZMO_DRAG_END', end);
    return () => { bus.off('GIZMO_DRAG_START', start); bus.off('GIZMO_DRAG_END', end); };
  }, [bus]); // eslint-disable-line react-hooks/exhaustive-deps

  const onRing = (_id: string, patch: TransformPatch) => {
    const { rig: r, bone: i } = live.current;
    if (!r || i === null || patch.kind !== 'rotation') return;
    if (!ring.current) {
      const start = live.current.onBegin();
      if (!start) return;
      ring.current = { pose: start };
    }
    // The proxy is top-level and the character root only scales: its rotation is the bone's model rotation.
    proxy.current?.setQuaternion(patch.localQuat);
    const next = rotateBone(r, ring.current.pose, i, patch.localQuat);
    ring.current.pose = next;
    live.current.onPreview(next);
    live.current.onCommit(next);
  };

  return (
    <TransformGizmoView instance={instance} scene={scene} bus={bus}
                        selectedNodeId={bone !== null && pose ? proxyId : null}
                        mode='rotation' space='local' onTransformChange={onRing} viewportRef={viewportRef} />
  );
}
