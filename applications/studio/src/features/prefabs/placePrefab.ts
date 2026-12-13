import { PlayerSpawnNode, type Node, type Scene } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import type { MaterialAsset } from '../../utils/materials'
import { instantiateTemplate, type Template } from '../../utils/templates'
import { placeAt, placeNewAt } from '../viewportPlacement'
import type { PrefabIngestResult } from './usePrefabIngest'

// Putting a prefab's template into the scene once it is installed, as its placement says (manifest.ts):
// - a player is made by a Player Spawn: one is placed where the prefab was dropped, naming the template, or, when the
//   scene has one already, that one is pointed at the new player after asking (a scene has one player to start with);
// - anything else is a copy of the template, placed as a template dragged from the Assets explorer is;
// - an autoload joins the game's autoloads (Options ▸ Project ▸ Published game).
// Each is one step of Undo; the install itself stays (as a download does).

export interface PlacePrefabContext {
  readonly scene: Scene
  /** 'scene', 'template', … (EditorMode): a Player Spawn only goes into a scene. */
  readonly editorMode: string
  readonly parent: Node
  readonly point: ArrayLike<number> | null
  readonly templates: readonly Template[]
  readonly materials: readonly MaterialAsset[]
  readonly scripts: Map<string, string>
  readonly emit: (event: string, payload?: unknown) => void
  /** Add a template to the game's autoloads; false when it was there already. */
  readonly addAutoload: (templateId: string) => boolean
}

/** Every Player Spawn under `root`. */
function spawnsIn(root: Node): PlayerSpawnNode[] {
  const out: PlayerSpawnNode[] = []
  const walk = (n: Node) => {
    if (n instanceof PlayerSpawnNode) out.push(n)
    for (const c of n.children) walk(c)
  }
  walk(root)
  return out
}

export async function placePrefab(result: PrefabIngestResult, ctx: PlacePrefabContext): Promise<void> {
  const place = result.place
  if (!place) { toast.info(`${result.name} is in the project, under /Prefabs. It has no template to place.`); return }
  const template = ctx.templates.find(t => t.id === place.templateId)
  if (!template) { toast.warning(`${place.label} is not in the template library yet. Drag it from the Assets explorer.`); return }

  if (place.placement === 'autoload') {
    const added = ctx.addAutoload(template.id)
    toast.info(added ? `${template.name} is now an autoload: the game makes it once when it starts and keeps it in every scene.`
      : `${template.name} is an autoload already.`)
    return
  }

  if (place.placement === 'spawn') {
    if (ctx.editorMode !== 'scene') {
      toast.info(`${template.name} is in the project. A player starts from a Player Spawn in a scene: drop it in a scene tab.`)
      return
    }
    const spawns = spawnsIn(ctx.scene.root)
    const named = spawns.find(s => s.templateId === template.id)
    if (named) {
      ctx.emit('SELECT_NODE', named.id)
      toast.info(`The scene's Player Spawn makes ${template.name} already.`)
      return
    }
    if (spawns.length) {
      const spawn = spawns[0]
      const was = spawn.templateId ? ctx.templates.find(t => t.id === spawn.templateId)?.name : undefined
      const ok = await confirmDialog({
        title: `Use ${template.name} as the player?`,
        message: `The scene's Player Spawn "${spawn.name}" makes ${was ? `"${was}"` : 'no player yet'}. Point it at ${template.name}? `
          + 'The spawn stays where it is; Undo puts it back.',
        confirmLabel: 'Use it',
      })
      if (!ok) { toast.info(`${template.name} is in the project. Pick it on a Player Spawn to play as it.`); return }
      spawn.templateId = template.id
      ctx.emit('SCENE_CHANGED', { kind: 'component', node: spawn })
      ctx.emit('SELECT_NODE', spawn.id)
      return
    }
    const spawn = new PlayerSpawnNode('Player Spawn')
    spawn.templateId = template.id
    ctx.parent.addChild(spawn)
    if (ctx.point) placeNewAt(spawn, ctx.point, ctx.parent)
    ctx.emit('SCENE_CHANGED')
    ctx.emit('SELECT_NODE', spawn.id)
    return
  }

  const newId = instantiateTemplate(template, ctx.parent, { scripts: ctx.scripts }, [...ctx.materials])
  const node = ctx.scene.getNodeById(newId)
  if (node && ctx.point) placeAt(node, ctx.point, ctx.parent)
  ctx.emit('TEXTURES_CHANGED')
  ctx.emit('SCENE_CHANGED')
  ctx.emit('SELECT_NODE', newId)
}
