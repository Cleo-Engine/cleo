import { Button, Collapsable, NumberInput, Select, Slider, Toggle } from '@cleo/app-kit/ui';
import { PanelBody } from '../../app/workspace';
import { FPS_PRESETS } from '../motionDoc';
import { closeLoop, loopIsOpen } from '../playheadEdit';
import { rateLabel } from '../reference/videoDoc';
import { useMotion } from './motionContext';

// The Feel tab: how the motion moves between its keys. Overlap lets the body lead and the hands and head
// follow; Life adds a little drift so a hold is never frozen; Loop wraps the clip; Frames per second is
// the rate it is baked at. Under Advanced, the seed of the drift and the body parts that each blend their
// own way (the Parts tab).

export function FeelPanel() {
  const { doc, setDoc, focusPanel } = useMotion();
  const open = loopIsOpen(doc);
  return (
    <PanelBody>
      <Collapsable title='Feel' persistKey='cleo_creator_motion_feel'>
        <Slider label='Overlap (s / joint)' min={0} max={0.12} step={0.005} readout value={doc.overlap}
                onChange={v => setDoc({ ...doc, overlap: v }, 'Overlap', 'overlap')} />
        <Slider label='Life (°)' min={0} max={10} step={0.1} readout value={doc.variation}
                onChange={v => setDoc({ ...doc, variation: v }, 'Life', 'variation')} />
        <Slider label='Life rate (Hz)' min={0.05} max={3} step={0.05} readout value={doc.variationRate}
                onChange={v => setDoc({ ...doc, variationRate: v }, 'Life rate', 'variationRate')} />
      </Collapsable>
      <Collapsable title='Clip' persistKey='cleo_creator_motion_clip'>
        <Toggle label='Loop' checked={doc.loop} onChange={v => setDoc({ ...doc, loop: v }, 'Loop')} />
        {open && (
          <div className='mt-1 rounded border border-warning/40 bg-warning/10 px-2 py-1 text-ui-xs text-fg'>
            <div className='pb-1'>It ends on a different pose from the one it starts on, so it jumps as it wraps.</div>
            <Button size='sm' title='The last key takes the first key’s pose' onClick={() => setDoc(closeLoop(doc), 'Close the loop')}>Close the loop</Button>
          </div>
        )}
        <div className='flex items-center gap-2 pt-1'>
          <span className='text-ui-sm text-muted'>Frames per second</span>
          <Select className='w-24' value={FPS_PRESETS.includes(doc.fps) ? String(doc.fps) : ''}
                  onChange={e => { if (e.target.value) setDoc({ ...doc, fps: Number(e.target.value) }, 'Frame rate'); }}>
            {!FPS_PRESETS.includes(doc.fps) && <option value=''>{rateLabel(doc.fps)}</option>}
            {FPS_PRESETS.map(f => <option key={f} value={f}>{rateLabel(f)}</option>)}
          </Select>
          <NumberInput className='w-20' value={doc.fps} step={1} onChange={v => setDoc({ ...doc, fps: v }, 'Frame rate', 'fps')} />
        </div>
      </Collapsable>
      <Collapsable title='Advanced' persistKey='cleo_creator_motion_feel_advanced' defaultOpen={false}>
        <div className='flex items-center gap-2'>
          <span className='text-ui-sm text-muted'>Seed</span>
          <NumberInput className='w-24' value={doc.seed} onChange={v => setDoc({ ...doc, seed: Math.max(0, Math.floor(v)) }, 'Seed', 'seed')} />
        </div>
        <div className='pt-2 text-ui-xs text-dim'>Body parts can each arrive at a pose their own way: the legs straight while the arms spring.</div>
        <Button size='sm' className='mt-1' onClick={() => focusPanel('parts')}>Parts…</Button>
      </Collapsable>
    </PanelBody>
  );
}
