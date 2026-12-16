import { StartPointNode, type Node, type Scene } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import type { MaterialAsset } from '../../utils/materials'
import { instantiateTemplate, type Template } from '../../utils/templates'
import { placeAt, placeNewAt } from '../viewportPlacement'
import type { PrefabIngestResult } from './usePrefabIngest'

// Putting a prefab's template into the scene once it is installed, as its placement says (manifest.ts):
// - a player is made by a Start Point: one is placed where the prefab was dropped, naming the template, or, when the
//   scene has one already, that one is pointed at the new player after asking (a scene has one player to start with);
// - anything else is a copy of the template, placed as a template dragged from the Assets explorer is;
// - an autoload joins the application's autoloads (Options ▸ Project ▸ Published application).
// Each is one step of Undo; the install itself stays (as a download does).
// A drop asks the user and says what it did in toasts; the AI agent passes its own `ask` and `say` (agentBridge/sources.ts).

export interface PlacePrefabContext {
  readonly scene: Scene
  /** 'scene', 'template', … (EditorMode): a Start Point only goes into a scene. */
  readonly editorMode: string
  readonly parent: Node
  readonly point: ArrayLike<number> | null
  readonly templates: readonly Template[]
  readonly materials: readonly MaterialAsset[]
  readonly scripts: Map<string, string>
  readonly emit: (event: string, payload?: unknown) => void
  /** Add a template to the application's autoloads; false when it was there already. */
  readonly addAutoload: (templateId: string) => boolean
  /** Whether to point the scene's Start Point at the new player. Default: the user is asked. */
  readonly ask?: (question: { title: string; message: string; confirmLabel: string }) => Promise<boolean>
  /** Say what was done, or why nothing was. Default: a toast. */
  readonly say?: (line: string, tone: 'info' | 'warning') => void
}

/** What a placement did, for a caller that reports it (the agent). */
export type PrefabPlaced =
  | { readonly kind: 'spawn' | 'spawnRepointed' | 'spawnHad' | 'copy'; readonly nodeId: string; readonly template: string }
  | { readonly kind: 'autoload'; readonly added: boolean; readonly template: string }
  | { readonly kind: 'none'; readonly reason: string }

/** Every Start Point under `root`. */
function spawnsIn(root: Node): StartPointNode[] {
  const out: StartPointNode[] = []
  const walk = (n: Node) => {
    if (n instanceof StartPointNode) out.push(n)
    for (const c of n.children) walk(c)
  }
  walk(root)
  return out
}

export async function placePrefab(result: PrefabIngestResult, ctx: PlacePrefabContext): Promise<PrefabPlaced> {
  const ask = ctx.ask ?? (q => confirmDialog(q))
  const say = ctx.say ?? ((line, tone) => (tone === 'warning' ? toast.warning(line) : toast.info(line)))
  const none = (reason: string, tone: 'info' | 'warning' = 'info'): PrefabPlaced => { say(reason, tone); return { kind: 'none', reason } }
  const place = result.place
  if (!place) return none(`${result.name} is in the project, under /Prefabs. It has no template to place.`)
  const template = ctx.templates.find(t => t.id === place.templateId)
  if (!template) return none(`${place.label} is not in the template library yet. Drag it from the Assets explorer.`, 'warning')

  if (place.placement === 'autoload') {
    const added = ctx.addAutoload(template.id)
    say(added ? `${template.name} is now an autoload: the application makes it once when it starts and keeps it in every scene.`
      : `${template.name} is an autoload already.`, 'info')
    return { kind: 'autoload', added, template: template.name }
  }

  if (place.placement === 'spawn') {
    if (ctx.editorMode !== 'scene')
      return none(`${template.name} is in the project. A player starts from a Start Point in a scene: drop it in a scene tab.`)
    const spawns = spawnsIn(ctx.scene.root)
    const named = spawns.find(s => s.templateId === template.id)
    if (named) {
      ctx.emit('SELECT_NODE', named.id)
      say(`The scene's Start Point makes ${template.name} already.`, 'info')
      return { kind: 'spawnHad', nodeId: named.id, template: template.name }
    }
    if (spawns.length) {
      const spawn = spawns[0]
      const was = spawn.templateId ? ctx.templates.find(t => t.id === spawn.templateId)?.name : undefined
      const ok = await ask({
        title: `Use ${template.name} as the player?`,
        message: `The scene's Start Point "${spawn.name}" makes ${was ? `"${was}"` : 'no player yet'}. Point it at ${template.name}? `
          + 'The spawn stays where it is; Undo puts it back.',
        confirmLabel: 'Use it',
      })
      if (!ok) return none(`${template.name} is in the project. Pick it on a Start Point to play as it.`)
      spawn.templateId = template.id
      ctx.emit('SCENE_CHANGED', { kind: 'component', node: spawn })
      ctx.emit('SELECT_NODE', spawn.id)
      return { kind: 'spawnRepointed', nodeId: spawn.id, template: template.name }
    }
    const spawn = new StartPointNode('Start Point')
    spawn.templateId = template.id
    ctx.parent.addChild(spawn)
    if (ctx.point) placeNewAt(spawn, ctx.point, ctx.parent)
    ctx.emit('SCENE_CHANGED')
    ctx.emit('SELECT_NODE', spawn.id)
    return { kind: 'spawn', nodeId: spawn.id, template: template.name }
  }

  const newId = instantiateTemplate(template, ctx.parent, { scripts: ctx.scripts }, [...ctx.materials])
  const node = ctx.scene.getNodeById(newId)
  if (node && ctx.point) placeAt(node, ctx.point, ctx.parent)
  ctx.emit('TEXTURES_CHANGED')
  ctx.emit('SCENE_CHANGED')
  ctx.emit('SELECT_NODE', newId)
  return { kind: 'copy', nodeId: newId, template: template.name }
}
