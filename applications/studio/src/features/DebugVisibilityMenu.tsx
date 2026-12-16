import { EyeIcon, EYE_TRIGGER_CLASS, Popover, SectionTitle, Toggle } from '@cleo/app-kit/ui';
import { useDebugVisibility, DEBUG_CATEGORIES, debugCategoryShown, switchesFor } from './DebugVisibilityContext';
import { useCleoEngine } from './EngineContext';
import { MODE_SKELETON_OWNER } from './engineContextTypes';
import { overlayDimensionOf } from '../utils/sceneDimension';

/**
 * Expandable viewport menu (next to the 2D/3D switch) for toggling debug overlays. Each row is one
 * category with independent Editor and Runtime switches; state lives in DebugVisibilityContext. Shown in
 * play mode as well as edit mode, so Runtime toggles can be flipped live during a playtest.
 *
 * Only the rows that mean something for the scene on screen: a 2D scene drawn flat has no skeletons, animation
 * cards, foliage or wind to show (`only` on each row, `overlayDimensionOf`), and a scene without a Wind node no wind.
 */
export default function DebugVisibilityMenu() {
    const { visibility, setCategory } = useDebugVisibility();
    const { editorMode, instance } = useCleoEngine();
    // In a skeleton editor the bones are the subject, not a debug aid: they draw whatever this menu says,
    // so their row reads as locked on rather than offering a switch that would do nothing.
    const skeletonLocked = MODE_SKELETON_OWNER[editorMode];
    // Likewise the UI in UI mode, where it is what is being edited.
    const isLocked = (key: string) => (skeletonLocked && key === 'skeleton') || (editorMode === 'ui' && key === 'gameUi');

    // The rows, built each time the menu opens (a function child of the Popover), so they follow the scene
    // on screen now -- the open scene, a Play scene a script loaded, an asset tab's staging scene -- with no
    // event to subscribe to for each way that can change.
    const rows = () => {
        const dim = overlayDimensionOf(instance?.scene, instance?.renderer);
        return (
            <div data-cleo-overlay className='p-1'>
                <div className='grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1'>
                    {/* Explicit keys: the viewport's docs scope follows the mode, but these are documented in one place. */}
                    <SectionTitle title='Overlay' doc='studio/scene-authoring#debug-overlays::Overlay' className='px-1' />
                    <SectionTitle title='Studio' doc='studio/scene-authoring#debug-overlays::Studio' className='text-center' />
                    <SectionTitle title='Runtime' doc='studio/scene-authoring#debug-overlays::Runtime' className='text-center' />
                    {DEBUG_CATEGORIES.filter(cat => debugCategoryShown(cat.key, dim, instance?.scene)).map(cat => {
                        const locked = isLocked(cat.key);
                        const can = switchesFor(cat);
                        const title = locked ? 'Always shown in this Studio'
                            : cat.whileRunning ? 'Animations play only while the application runs: the cards show in Play' : undefined;
                        return (
                        <div key={cat.key} className='contents'>
                            <div className='text-ui text-fg px-1 py-0.5' title={title}>
                                {cat.label}{locked && <span className='text-muted'> · always on here</span>}
                            </div>
                            <div className='flex justify-center'>
                                <Toggle
                                    checked={locked || (can.editor && visibility[cat.key].editor)}
                                    disabled={locked || !can.editor}
                                    onChange={v => setCategory(cat.key, 'editor', v)}
                                />
                            </div>
                            <div className='flex justify-center'>
                                <Toggle
                                    checked={cat.runtimeAvailable && visibility[cat.key].runtime}
                                    disabled={!can.runtime}
                                    onChange={v => setCategory(cat.key, 'runtime', v)}
                                />
                            </div>
                        </div>
                        );
                    })}
                </div>
            </div>
        );
    };

    return (
        <Popover
            align='right'
            title='Debug overlays'
            triggerClassName={EYE_TRIGGER_CLASS}
            trigger={<EyeIcon />}
            className='min-w-[220px]'
        >
            {rows}
        </Popover>
    );
}
