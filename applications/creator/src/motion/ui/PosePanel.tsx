import { useMemo } from 'react';
import { Button, Collapsable, Select, Slider, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../app/workspace';
import { gripFrom, limbTipFrame, mirrorPose, solvedPoseLocals } from '../bakeMotion';
import { LIMB_CHAINS, LIMB_LABELS, LIMB_MIRROR, LIMBS, type IkGoal, type Limb, type MotionPose, type PoseBone, type Vec3 } from '../motionDoc';
import { modelPose } from '../motionRig';
import { withBone } from '../poseDrag';
import { handleBones, resetHandle, togglePin, type PuppetHandle } from '../puppet';
import { keyBefore, frameTolerance } from '../playheadEdit';
import { useMotion } from './motionContext';

// The Pose tab: the figure at the playhead. Up front, what a person posing a figure wants -- the handle
// picked in the viewport (pin it, reset it, copy it to the other side) and the whole frame (mirror it, copy
// the key before, back to rest, keep it in the library). Under Advanced, the exact numbers and the solver's
// switches: rotations in degrees, the hips' travel, a pin's hold, elbow and knee aim, two-handed grips,
// stretch, chain depth, the natural limits, what a hips drag does with the feet, the fingers' handles.

export function PosePanel() {
  const {
    rig, handles, handleId, framePose, frameKey, editFrame, doc, time, stage, setStage, saveFrameToLibrary,
    missingSlots, setMapping, mapping, clearMapping, character,
  } = useMotion();
  const handle = handles.find(h => h.id === handleId) ?? null;
  const tol = frameTolerance(doc);
  const prevKey = keyBefore(doc, time, tol);
  const prevPose = prevKey ? doc.poses.find(p => p.id === prevKey.poseId) ?? null : null;
  if (!rig || !framePose) return <PanelBody><span className='text-ui-sm text-muted'>Loading the skeleton…</span></PanelBody>;

  const where = frameKey
    ? `Key at ${frameKey.time.toFixed(2)} s`
    : `${time.toFixed(2)} s, between keys: posing here makes a key`;
  const linked = framePose.assetId ? doc.poses.find(p => p.id === framePose.id)?.name : null;

  return (
    <PanelBody>
      <div className='pb-2 text-ui-xs text-dim tabular-nums'>{where}</div>
      {linked && (
        <div className='mb-2 rounded bg-accent/10 px-2 py-1 text-ui-xs text-muted'>
          From the library pose “{linked}”. Posing it here gives this frame its own copy; Library ▸ Update from this frame changes the library pose.
        </div>
      )}
      {missingSlots.length > 0 && (
        <div className='mb-2 rounded border border-warning/40 bg-warning/10 px-2 py-1.5 text-ui-xs text-fg'>
          <div className='pb-1'>Some of this figure’s limbs were not found, so its hands and feet cannot be planted or mirrored yet.</div>
          <Button size='sm' active={mapping} onClick={() => setMapping(!mapping)}>{mapping ? 'Stop' : 'Show me the figure…'}</Button>
        </div>
      )}

      <Collapsable title='Joint' persistKey='cleo_creator_motion_joint'>
        {handle ? <JointCard handle={handle} prevPose={prevPose} /> : (
          <span className='text-ui-sm text-muted'>Click a joint in the viewport to pick it. Drag one to pose the figure.</span>
        )}
      </Collapsable>

      <Collapsable title='Frame' persistKey='cleo_creator_motion_frame'>
        <div className='flex flex-wrap gap-1'>
          <Button size='sm' title='Left and right swapped: a left-foot-forward step becomes the right-foot one'
                  onClick={() => editFrame('Mirror the pose', p => ({ ...mirrorPose(rig, p, p.name), id: p.id }))}>Mirror pose</Button>
          <Button size='sm' disabled={!prevPose} title='The pose of the key before this frame'
                  onClick={() => prevPose && editFrame('Copy the previous key', p => ({ ...structuredClone(prevPose), id: p.id, name: p.name, assetId: undefined }))}>Copy previous key</Button>
          <Button size='sm' title='Every joint back at rest, every pin let go'
                  onClick={() => editFrame('Reset to rest', p => ({ id: p.id, name: p.name, bones: {} }))}>Reset to rest</Button>
          <Button size='sm' title='Keep the figure at this frame as a pose in the library, for every motion on this character'
                  onClick={saveFrameToLibrary}>Save to library…</Button>
        </div>
      </Collapsable>

      <Collapsable title='Advanced' persistKey='cleo_creator_motion_pose_advanced' defaultOpen={false}>
        {handle && <ExactRotation handle={handle} />}
        <IkDetails />
        <div className='pt-2 text-ui-xs text-dim'>Dragging</div>
        <Toggle label='Natural limits' checked={stage.limits} onChange={v => setStage({ ...stage, limits: v })} />
        <Toggle label='Stretch bones' checked={!stage.keepLengths} onChange={v => setStage({ ...stage, keepLengths: !v })} />
        <div className='flex items-center gap-2 pt-1'>
          <span className='flex-1 text-ui-sm text-muted'>Chain</span>
          <Select className='w-28' value={String(stage.chain)} onChange={e => setStage({ ...stage, chain: Number(e.target.value) })}>
            <option value='0'>The figure’s own</option>
            {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n} bone{n === 1 ? '' : 's'}</option>)}
          </Select>
        </div>
        <div className='flex items-center gap-2 pt-1'>
          <span className='flex-1 text-ui-sm text-muted'>Hips drag</span>
          <Select className='w-36' value={stage.hipsFeet} onChange={e => setStage({ ...stage, hipsFeet: e.target.value as typeof stage.hipsFeet })}>
            <option value='ask'>Ask each time</option>
            <option value='planted'>Feet stay planted</option>
            <option value='body'>Feet move with it</option>
          </Select>
        </div>
        <Toggle label='Finger handles' checked={stage.details} onChange={v => setStage({ ...stage, details: v })} />
        {character && (
          <div className='flex flex-wrap gap-1 pt-2'>
            <Button size='sm' active={mapping} onClick={() => setMapping(!mapping)}>{mapping ? 'Stop showing' : 'Show me the figure…'}</Button>
            {character.slots && <Button size='sm' variant='ghost' onClick={clearMapping}>Forget what I showed</Button>}
          </div>
        )}
      </Collapsable>
    </PanelBody>
  );
}

/** The picked handle: pin it, reset it, give the other side the same. */
function JointCard({ handle, prevPose }: { handle: PuppetHandle; prevPose: MotionPose | null }) {
  const { rig, framePose, editFrame } = useMotion();
  if (!rig || !framePose) return null;
  const limb = handle.limb;
  const pinned = !!(limb && framePose.ik?.[limb]);
  const pinnable = handle.kind === 'tip' && !!limb;
  /** This handle's bones copied, mirrored, onto the other side's. */
  const toOtherSide = (p: MotionPose): MotionPose => {
    const mirrored = mirrorPose(rig, p, p.name);
    let next = p;
    for (const i of handleBones(rig, handle)) {
      const j = rig.mirror[i];
      if (j === i) continue;
      const name = rig.bones[j].name;
      next = withBone(next, name, { ...(mirrored.bones[name] ?? {}) } as PoseBone);
    }
    if (limb && p.ik?.[limb] && mirrored.ik?.[LIMB_MIRROR[limb]]) {
      next = { ...next, ik: { ...(next.ik ?? {}), [LIMB_MIRROR[limb]]: mirrored.ik[LIMB_MIRROR[limb]] } };
    }
    return next;
  };
  const sided = rig.mirror[handle.bone] !== handle.bone;
  return (<>
    <div className='pb-1 text-ui-sm text-fg'>{handle.label}</div>
    <div className='flex flex-wrap gap-1'>
      {pinnable && (
        <Button size='sm' active={pinned} title={pinned ? 'Let it go: it moves with the body again (P)' : 'Pin it where it is: it stays put while the body moves, here and between keys (P)'}
                onClick={() => editFrame(pinned ? 'Unpin' : 'Pin', p => togglePin(rig, p, limb!))}>{pinned ? 'Pinned' : 'Pin'}</Button>
      )}
      <Button size='sm' title={prevPose ? 'Back to how the key before has it (double-click the handle does this too)' : 'Back to rest (double-click the handle does this too)'}
              onClick={() => editFrame('Reset the joint', p => resetHandle(rig, p, handle, prevPose))}>Reset</Button>
      {sided && (
        <Button size='sm' title='The other side posed the same, mirrored' onClick={() => editFrame('Copy to the other side', toOtherSide)}>Copy to other side</Button>
      )}
    </div>
  </>);
}

/** Advanced: the handle's bone as numbers -- its turn from rest in degrees, and for the hips their travel. */
function ExactRotation({ handle }: { handle: PuppetHandle }) {
  const { rig, framePose, editFrame } = useMotion();
  if (!rig || !framePose) return null;
  const name = rig.bones[handle.bone].name;
  const entry = framePose.bones[name] ?? {};
  const rot = entry.rot ?? [0, 0, 0];
  const isHips = handle.bone === rig.hips;
  const move = entry.move ?? [0, 0, 0];
  const range = rig.height * 0.5;
  const set = (next: PoseBone, key: string) => editFrame('Rotation', p => withBone(p, name, { ...p.bones[name], ...next }), key);
  return (<>
    <div className='pt-1 text-ui-xs text-dim'>{name.replace(/^.*[:|]/, '')}</div>
    {(['X', 'Y', 'Z'] as const).map((axis, i) => (
      <Slider key={axis} label={`${axis} (°)`} min={-180} max={180} step={0.5} readout value={rot[i]}
              onChange={v => { const r: Vec3 = [...rot]; r[i] = v; set({ rot: r }, `rot:${name}:${axis}`); }} />
    ))}
    {isHips && (['X', 'Y', 'Z'] as const).map((axis, i) => (
      <Slider key={`m${axis}`} label={`Move ${axis} (m)`} min={-range} max={range} step={0.005} readout value={move[i]}
              onChange={v => { const m: Vec3 = [...move]; m[i] = v; set({ move: m }, `move:${name}:${axis}`); }} />
    ))}
  </>);
}

/** Advanced: each pinned hand or foot's goal -- where, how turned, which way its elbow or knee points, a grip. */
function IkDetails() {
  const { rig, framePose, editFrame } = useMotion();
  const pinned = useMemo(() => LIMBS.filter(l => framePose?.ik?.[l]), [framePose]);
  if (!rig || !framePose || !pinned.length) return null;
  const setIk = (pose: MotionPose, limb: Limb, goal: IkGoal | null): MotionPose => {
    const ik = { ...(pose.ik ?? {}) };
    if (goal) ik[limb] = goal; else delete ik[limb];
    if (!goal) for (const l of LIMBS) if (ik[l]?.grip?.follow === limb) { const { grip: _, ...rest } = ik[l]!; ik[l] = rest; }
    const { ik: _, ...rest } = pose;
    return { ...rest, ...(Object.keys(ik).length ? { ik } : {}) };
  };
  return (<>
    {pinned.map(limb => {
      const goal = framePose.ik![limb]!;
      const other = LIMB_MIRROR[limb];
      const isHand = limb === 'handL' || limb === 'handR';
      const edit = (label: string, key: string, f: (g: IkGoal, p: MotionPose) => MotionPose) =>
        editFrame(label, p => { const g = p.ik?.[limb]; return g ? f(g, p) : p; }, key);
      const holdRot = (on: boolean) => edit('Hold rotation', `hold:${limb}`, (g, p) => {
        const { rot: _, ...rest } = g;
        return setIk(p, limb, on ? { ...rest, rot: limbTipFrame(rig, p, limb)?.rot ?? [0, 0, 0] } : rest);
      });
      const aim = (on: boolean) => edit(isHand ? 'Point the elbow' : 'Point the knee', `pole:${limb}`, (g, p) => {
        const { pole: _, ...rest } = g;
        if (!on) return setIk(p, limb, rest);
        const [r, m, t] = LIMB_CHAINS[limb].map(slot => rig.bySlot.get(slot));
        if (r === undefined || m === undefined || t === undefined) return p;
        const pos = modelPose(rig.bones, solvedPoseLocals(rig, p)).pos;
        const out = [0, 1, 2].map(i => pos[m][i] - (pos[r][i] + pos[t][i]) / 2);
        const len = Math.hypot(out[0], out[1], out[2]) || 1;
        const r3 = (v: number) => Math.round(v * 1000) / 1000;
        return setIk(p, limb, { ...rest, pole: [0, 1, 2].map(i => r3(pos[m][i] + out[i] / len * 0.3)) as Vec3 });
      });
      const grip = (on: boolean) => edit('Grip', `grip:${limb}`, (g, p) => {
        const { grip: _, ...rest } = g;
        if (!on) return setIk(p, limb, rest);
        let next = p;
        if (!p.ik?.[other]) { const f = limbTipFrame(rig, p, other); if (f) next = { ...p, ik: { ...p.ik, [other]: { pos: f.pos, rot: f.rot } } }; }
        const gr = gripFrom(rig, next, limb, other);
        return gr ? { ...next, ik: { ...next.ik, [limb]: { ...rest, grip: gr } } } : p;
      });
      const slide = (label: string, key: string, values: Vec3, min: number, max: number, step: number, set: (v: Vec3) => IkGoal) =>
        (['X', 'Y', 'Z'] as const).map((axis, i) => (
          <Slider key={`${key}${axis}`} label={`${label} ${axis}`} min={min} max={max} step={step} readout value={values[i]}
                  onChange={v => { const n: Vec3 = [...values]; n[i] = v; edit(label, `${key}:${limb}:${axis}`, (_g, p) => setIk(p, limb, set(n))); }} />
        ));
      return (
        <div key={limb} className='pt-2'>
          <div className='text-ui-sm text-fg'>{LIMB_LABELS[limb]} (pinned)</div>
          {!goal.grip && slide('Pin (m)', 'pos', goal.pos, -rig.height, rig.height, 0.005, v => ({ ...goal, pos: v }))}
          {!goal.grip && <Toggle label='Hold rotation' checked={!!goal.rot} onChange={holdRot} />}
          {goal.rot && !goal.grip && slide('Turn (°)', 'rot', goal.rot, -180, 180, 0.5, v => ({ ...goal, rot: v }))}
          <Toggle label={isHand ? 'Point the elbow' : 'Point the knee'} checked={!!goal.pole} onChange={aim} />
          {goal.pole && slide(isHand ? 'Elbow toward (m)' : 'Knee toward (m)', 'pole', goal.pole, -rig.height, rig.height, 0.005, v => ({ ...goal, pole: v }))}
          {isHand && !framePose.ik?.[other]?.grip && <Toggle label={`Grip with the ${LIMB_LABELS[other].toLowerCase()}`} checked={!!goal.grip} onChange={grip} />}
          {goal.grip && slide('Grip (m)', 'grip', goal.grip.offset, -0.4, 0.4, 0.0025, v => ({ ...goal, grip: { ...goal.grip!, offset: v } }))}
        </div>
      );
    })}
  </>);
}
