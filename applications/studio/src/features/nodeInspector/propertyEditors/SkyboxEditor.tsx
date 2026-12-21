import { useState, useEffect } from 'react'
import { Texture, Skybox, SkyboxNode } from 'cleo'
// `import type`, not a value import: dist ships only graphics/texture.d.ts, and vite.config.ts aliases
// `cleo` to the engine source, where this subpath is not a module at all. Both make it type-only.
import type { CubemapFaces } from 'cleo/graphics/texture';
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Hint, ICON_CATEGORY_TEXT, labelClass, cn } from '@cleo/app-kit/ui'
import TextureSlotPicker from '../../texture/TextureSlotPicker'
import { SkyboxIcon } from '../sectionIcons'
import { useEventBus } from '../../EventBusContext';

function FaceEditor(props: { faceName: 'posX' | 'negX' | 'posY' | 'negY' | 'posZ' | 'negZ', texture: Texture }) {
    const eventEmitter = useEventBus();
    const [img, setImg] = useState<HTMLImageElement | null>(null);

    useEffect(() => {
        switch(props.faceName) {
            case 'posX': setImg((props.texture.data as CubemapFaces).posX); break;
            case 'negX': setImg((props.texture.data as CubemapFaces).negX); break;
            case 'posY': setImg((props.texture.data as CubemapFaces).posY); break;
            case 'negY': setImg((props.texture.data as CubemapFaces).negY); break;
            case 'posZ': setImg((props.texture.data as CubemapFaces).posZ); break;
            case 'negZ': setImg((props.texture.data as CubemapFaces).negZ); break;
        }
    }, [props.faceName]);


    return (
        <div className='flex flex-col items-center gap-2 p-2 border border-border rounded bg-surface-raised'>
            {img && <img className='max-h-28 object-cover rounded' src={img.src} />}
            <label htmlFor={`${props.faceName}-upload`} className="px-2 py-1 rounded border border-border bg-control hover:bg-control-hover cursor-pointer">
                Upload
            </label>
            <input id={`${props.faceName}-upload`} className='hidden' type='file' onChange={(e) => {
                const file = e.target.files?.item(0);
                if (file && file.type.startsWith('image')) {
                    const reader = new FileReader();
                    reader.onload = (e) => {
                        const data = e.target?.result;
                        const img = new Image();
                        img.src = data as string;
                        img.onload = () => {
                            setImg(img);
                            props.texture.updateFace(props.faceName, img)
                            eventEmitter.emit('SCENE_CHANGED', { kind: 'texture' })
                        }
                    }
                    reader.readAsDataURL(file);
                }
            }} />
        </div>
    )
}

function CubemapInspector(props: { skybox: Skybox }) {

    return (
        <div className='overflow-x-auto'> {
            props.skybox.texture && 
            <table className='mx-auto'>
                <tbody>
                    <tr>
                        <td></td>
                        <td></td>
                        <td>
                            <FaceEditor faceName='posY' texture={props.skybox.texture} />
                        </td>
                        <td></td>
                    </tr>
                    <tr>
                        <td>
                            <FaceEditor faceName='negZ' texture={props.skybox.texture} />
                        </td>
                        <td>
                            <FaceEditor faceName='negX' texture={props.skybox.texture} />
                        </td>
                        <td>
                            <FaceEditor faceName='posZ' texture={props.skybox.texture} />
                        </td>
                        <td>
                            <FaceEditor faceName='posX' texture={props.skybox.texture} />
                        </td>
                    </tr>
                    <tr>
                        <td></td>
                        <td></td>
                        <td>
                            <FaceEditor faceName='negY' texture={props.skybox.texture} />
                        </td>
                        <td></td>
                    </tr>
                </tbody>
            </table>
        } </div>
    )
}

/**
 * Its sky as a panorama: a 2:1 texture of the project (a Poly Haven HDRI brought in makes one beside its faces), which
 * the renderer wraps onto the cube, and the scene saves by id. Empty: its six faces.
 */
function PanoramaRow(props: { node: SkyboxNode }) {
  const eventEmitter = useEventBus();
  const [, bump] = useState(0);
  const set = (id: string | null) => {
    props.node.panoramaId = id;
    eventEmitter.emit('SCENE_CHANGED', { kind: 'texture' });
    bump(n => n + 1);
  };
  return (
    <div className='mb-2'>
      <div className='flex items-start gap-2'>
        <span className={cn(labelClass, 'w-[80px] shrink-0 pt-1')}>Panorama</span>
        <div className='min-w-0 flex-1'>
          <TextureSlotPicker value={props.node.panoramaId} onChange={set} fit='contain' />
        </div>
      </div>
      <Hint className='mt-1'>
        {props.node.panoramaId
          ? 'A 2:1 panorama, wrapped onto the sky: the scene saves its id, not six images. A Data Binding under the Skybox can show another while the application runs.'
          : 'Empty: the six faces below. A 2:1 panorama (an HDRI brought in from Poly Haven makes one) is lighter: the scene saves its id alone.'}
      </Hint>
    </div>
  );
}

export default function SkyboxEditor(props: {node: SkyboxNode}) {
  return (
    <Collapsable title='Skybox' icon={<SkyboxIcon />} iconClassName={ICON_CATEGORY_TEXT.environment} persistKey='skybox'>
        <div className='p-2'>
          <PanoramaRow node={props.node} />
          {!props.node.panoramaId && props.node.hasFaces && <CubemapInspector skybox={props.node.skybox} />}
        </div>
    </Collapsable>
  )
}
