import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getMenuOptions } from '@svar-ui/react-filemanager';
import type { IApi, IFileMenuOption, IParsedEntity, TContextMenuType } from '@svar-ui/react-filemanager';
import { AssetExplorer } from '@cleo/app-kit/assets/AssetExplorer';
import { useSyncTreeToStore, type FmEntity } from '@cleo/app-kit/assets/fileManagerSync';
import { ancestorsOf, baseOf, dirOf, isUnder, stemOf } from '@cleo/app-kit/assets/paths';
import {
  CREATOR_KINDS, creatorChannel, deleteCreatorAsset, duplicateCreatorAsset, isAssetMessage, listCreatorAssets, moveCreatorAsset,
  renameCreatorAsset, type CreatorAssetKind, type CreatorAssetMeta,
} from '@cleo/app-kit/creatorLibrary';
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore';
import { AddMenu, ImportButton, type AddMenuItem } from '@cleo/app-kit/assets/AssetToolbar';
import { ICON_CATEGORY_HEX, ICON_FOLDER_HEX, cn, hintClass } from '@cleo/app-kit/ui';
import { RIGGED_ACCEPT } from '../core/riggedImport';
import { VIDEO_ACCEPT } from '../motion/reference/videoImport';
import { IMPORT_ACCEPT, addCharacterFiles, addVideoFile, importFiles as importAny } from '../core/creatorImports';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { requestOpen } from '../core/creatorOpen';
import { useCreatorShell, type Tool } from './shell';
import { openAssetProjects } from './settings/settingsStore';

// The Creator's Assets tab: Studio's asset explorer (app-kit AssetExplorer), browsing the shared
// Creator library -- every saved asset, under a root per kind (/Foliage, /FX, /World, /Motion, /Characters
// for uploaded rigged models, /Poses for the Motion Creator's library poses, /Video for its reference clips)
// and the folders filed in it.
// It is the one place assets are managed: the tools' toolbars only show the asset being edited. **+ Add**
// uploads a rigged model as a Character (motion/characterImport.ts), the way Studio's + Add imports
// one, or a video as a reference clip; **Import** takes a rigged model the same way, a video, or a
// `.motion.json` (the Motion Creator's sidecar) as a new motion. Opening an asset switches to its tool and loads it; rename, duplicate, move and delete act
// on the library itself, so Studio's /Creator mirror follows; **Studio Projects…** on an asset's menu chooses the
// linked projects it goes to (settings/AssetProjectsDialog.tsx). Kept live from the library's channel, so
// a save in this or another window shows up at once.

const ROOT: Record<CreatorAssetKind, string> = {
  foliage: '/Foliage', fx: '/FX', world: '/World', motion: '/Motion', character: '/Characters', pose: '/Poses', video: '/Video',
  material: '/Materials',
};
const EXT: Record<CreatorAssetKind, string> = {
  foliage: '.foliage', fx: '.fx', world: '.world', motion: '.motion', character: '.character', pose: '.pose', video: '.video',
  material: '.mat',
};
/**
 * The tool that opens each kind: a Character is the subject the Motion Creator animates, a Pose one of its
 * poses, a Video the reference the open motion is made against.
 */
const TOOL_OF: Record<CreatorAssetKind, Tool> = { foliage: 'foliage', fx: 'fx', world: 'world', motion: 'motion', character: 'motion', pose: 'motion', video: 'motion', material: 'motion' };
const FOLDERS_KEY = 'cleo_creator_explorer_folders';
const MODE_KEY = 'cleo_creator_explorer_mode';

/** The root a path is under, and the folder below it ('' at the root itself). */
function placeOf(path: string): { kind: CreatorAssetKind; folder: string } | null {
  for (const kind of CREATOR_KINDS) {
    if (isUnder(path, ROOT[kind])) return { kind, folder: path.slice(ROOT[kind].length).replace(/^\//, '') };
  }
  return null;
}

/**
 * A tool's line glyph, as a data URI (the explorer draws icons as images), in the colour Studio gives what the tool
 * makes (app-kit ui/iconCategories.ts): a landscape or a plant the environment's blue, an effect the effects' coral, a
 * motion, a pose or a reference video the animation gold, a character the models' mint.
 */
const glyph = (body: string, color: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${color}' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'>${body}</svg>`)}`;
const C = ICON_CATEGORY_HEX;
const ICONS: Record<CreatorAssetKind | 'folder', string> = {
  foliage: glyph("<path d='M12 21V11'/><path d='M12 11c-4 0-7-3-7-7 4 0 7 3 7 7z'/><path d='M12 14c3 0 6-2 6-6-3 0-6 2-6 6z'/>", C.environment),
  fx: glyph("<path d='M12 3c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 4 0-3-1-5 0-8z'/>", C.effects),
  world: glyph("<path d='M3 19l6-9 4 6 3-4 5 7z'/><circle cx='17' cy='6' r='2'/>", C.environment),
  motion: glyph("<circle cx='13' cy='4' r='2'/><path d='M9 21l3-7 3 2v5'/><path d='M7 11l4-3 4 3 3-1'/><path d='M12 8v6'/>", C.animation),
  character: glyph("<circle cx='12' cy='5' r='2.5'/><path d='M12 8v7'/><path d='M7 11h10'/><path d='M9 21l3-6 3 6'/>", C.geometry),
  pose: glyph("<circle cx='12' cy='4.5' r='2'/><path d='M12 7v7'/><path d='M12 9l-5-3'/><path d='M12 9l5 2'/><path d='M12 14l-4 7'/><path d='M12 14l3 3 2 4'/>", C.animation),
  video: glyph("<rect x='3' y='5' width='14' height='14' rx='2'/><path d='M17 10l4-2v8l-4-2'/><path d='M8 9v6l4-3z'/>", C.animation),
  material: glyph("<circle cx='12' cy='12' r='9'/><path d='M12 3a9 9 0 0 0 0 18'/><circle cx='9' cy='9' r='1.4' fill='" + C.geometry + "' stroke='none'/>", C.geometry),
  folder: glyph("<path d='M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/>", ICON_FOLDER_HEX),
};

export function AssetsPanel() {
  const shell = useCreatorShell();
  const [assets, setAssets] = useState<CreatorAssetMeta[]>([]);
  const [ready, setReady] = useState(false);
  /** Empty folders the user made: the library only knows folders that hold something. */
  const [extraFolders, setExtraFolders] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? '[]'); } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(extraFolders)); } catch { /* quota */ } }, [extraFolders]);

  const refresh = useCallback(async () => {
    setAssets((await listCreatorAssets()).filter(a => !a.deleted && !a.draft));
    setReady(true);
  }, []);
  useEffect(() => {
    void refresh();
    return creatorChannel().subscribe(msg => { if (isAssetMessage(msg)) void refresh(); });
  }, [refresh]);

  // Paths for the library: /<Root>/<folder>/<name>.<kind>, a ' (2)' on a name another asset already has.
  const { data, byPath } = useMemo(() => {
    const byPath = new Map<string, CreatorAssetMeta>();
    const files: FmEntity[] = [];
    for (const a of [...assets].sort((x, y) => x.name.localeCompare(y.name))) {
      const dir = a.folder ? `${ROOT[a.kind]}/${a.folder}` : ROOT[a.kind];
      let path = `${dir}/${a.name}${EXT[a.kind]}`;
      for (let n = 2; byPath.has(path); n++) path = `${dir}/${a.name} (${n})${EXT[a.kind]}`;
      byPath.set(path, a);
      files.push({ id: path, type: 'file', date: new Date(a.updatedAt) });
    }
    const folders = new Set<string>(Object.values(ROOT));
    for (const f of [...files.map(f => f.id), ...extraFolders.map(f => `${f}/x`)]) for (const a of ancestorsOf(f)) folders.add(a);
    const sorted = [...folders].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
    return { data: [...sorted.map(id => ({ id, type: 'folder' as const })), ...files], byPath };
  }, [assets, extraFolders]);
  const byPathRef = useRef(byPath);
  byPathRef.current = byPath;

  const apiRef = useRef<IApi | null>(null);
  useSyncTreeToStore(apiRef, data, id => {
    const t = byPathRef.current.get(id)?.thumbnail;
    return t ? `${t.length}:${t.slice(-24)}` : '';
  });

  const open = (path: string) => {
    const a = byPathRef.current.get(path);
    if (!a) return;
    requestOpen(a.kind, a.id);
    if (shell.tool !== TOOL_OF[a.kind]) shell.choose(TOOL_OF[a.kind]);
  };

  const init = useCallback((api: IApi) => {
    // Folders only: an asset is made in its tool (Save as asset).
    api.intercept('create-file', (cfg: any) => {
      if (cfg.skipProvider) return true;
      if (cfg.file?.type !== 'folder' || !placeOf(cfg.parent ?? '/')) {
        toast.info('Make folders inside /Foliage, /FX, /World, /Motion, /Characters, /Poses or /Video. Assets are made in their tool, with Save as asset, or added with + Add and Import.');
        return false;
      }
      return true;
    });
    api.on('create-file', (cfg: any) => {
      if (cfg.skipProvider || !cfg.newId) return;
      setExtraFolders(f => [...new Set([...f, cfg.newId as string])]);
    });

    api.intercept('rename-file', (cfg: any) => {
      if (cfg.skipProvider) return true;
      const a = byPathRef.current.get(cfg.id);
      const name = String(cfg.name ?? '').trim().replace(/\//g, '-');
      if (!a) { toast.info('Folders are renamed by moving what is in them.'); return false; }
      if (!name) return false;
      void renameCreatorAsset(a.id, name.endsWith(EXT[a.kind]) ? stemOf(name) : name);
      return false;
    });

    api.intercept('delete-files', (cfg: any) => {
      if (cfg.skipProvider) return true;
      const ids: string[] = cfg.ids ?? [];
      if (ids.some(id => Object.values(ROOT).includes(id))) { toast.info('The tool folders cannot be deleted.'); return false; }
      const doomed = [...byPathRef.current].filter(([p]) => ids.some(id => isUnder(p, id))).map(([, a]) => a);
      void (async () => {
        if (doomed.length) {
          const ok = await confirmDialog({
            title: doomed.length === 1 ? `Delete ${doomed[0].name}?` : `Delete ${doomed.length} assets?`, tone: 'danger', confirmLabel: 'Delete',
            message: 'They are removed from the Creator library. A linked Studio project that uses one keeps its copy, marked as removed; an unlinked one keeps what it has.',
          });
          if (!ok) return;
          for (const a of doomed) await deleteCreatorAsset(a.id);
        }
        setExtraFolders(f => f.filter(x => !ids.some(id => isUnder(x, id))));
      })();
      return false;
    });

    api.intercept('move-files', (cfg: any) => {
      if (cfg.skipProvider) return true;
      const target = placeOf(cfg.target ?? '');
      if (!target) return false;
      void (async () => {
        for (const id of cfg.ids ?? []) {
          const from = placeOf(id);
          if (!from || from.kind !== target.kind) { toast.info('An asset stays under its own tool’s folder.'); continue; }
          const moved = [...byPathRef.current].filter(([p]) => isUnder(p, id));
          for (const [p, a] of moved) {
            // A file lands in the target; a folder carries its sub-path along.
            const rel = p === id ? '' : dirOf(p).slice(dirOf(id).length).replace(/^\//, '');
            await moveCreatorAsset(a.id, [target.folder, rel].filter(Boolean).join('/'));
          }
          if (!byPathRef.current.has(id)) setExtraFolders(f => f.map(x => isUnder(x, id) ? `${cfg.target}/${baseOf(id)}${x.slice(id.length)}` : x));
        }
      })();
      return false;
    });

    api.intercept('copy-files', (cfg: any) => {
      if (cfg.skipProvider) return true;
      void (async () => {
        for (const id of cfg.ids ?? []) {
          const a = byPathRef.current.get(id);
          if (a) await duplicateCreatorAsset(a.id, `${a.name} copy`);
        }
      })();
      return false;
    });

    api.on('open-file', (cfg: any) => open(cfg.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An asset's own menu chooses the Studio projects it goes to (a reference video stays in the Creator: none).
  // Only a file's menu sets the target: SVAR also asks for other menus while this one is open, and clearing the
  // ref then would make the click a no-op (as Studio's explorer found).
  const menuAssetRef = useRef<string | null>(null);
  const menuOptions = useCallback((mode: TContextMenuType, item?: { id: string }): IFileMenuOption[] => {
    const options = getMenuOptions(mode) as IFileMenuOption[];
    if (mode !== 'file' || !item) return options;
    const asset = byPathRef.current.get(item.id);
    if (!asset || asset.kind === 'video') return options;
    menuAssetRef.current = asset.id;
    return [{ id: 'creator-studio-projects', icon: 'wxi-cleo-link', text: 'Studio Projects…' } as IFileMenuOption, ...options];
  }, []);
  const menuActions = useMemo(() => ({
    'creator-studio-projects': () => { if (menuAssetRef.current) openAssetProjects(menuAssetRef.current); },
  }), []);

  const previews = useCallback((file: Partial<IParsedEntity>) =>
    file?.id && file.type !== 'folder' ? byPathRef.current.get(file.id)?.thumbnail ?? null : null, []);
  const icons = useCallback((file: Partial<IParsedEntity>) => {
    if (!file?.id || file.type === 'folder') return ICONS.folder;
    const a = byPathRef.current.get(file.id);
    return a ? ICONS[a.kind] : ICONS.folder;
  }, []);

  // --- + Add (core/creatorImports.ts: the same routines as the Motion Creator's drops and menus) ---
  const [importing, setImporting] = useState(false);
  /** Run an import, then show what it made in the Motion Creator. */
  const run = async (job: () => Promise<unknown>) => {
    setImporting(true);
    try {
      const made = await job();
      if (made && shell.tool !== 'motion') shell.choose('motion');
    } finally {
      setImporting(false);
      void refresh();
    }
  };
  const addCharacter = (files: File[]) => run(() => addCharacterFiles(files));
  const addVideo = (file: File) => run(() => addVideoFile(file));
  const importFiles = (files: File[]) => run(() => importAny(files));
  const addItems: AddMenuItem[] = [
    { label: 'Character…', title: 'Upload a model (.fbx, .glb, .gltf): a rigged one the Motion Creator animates at once, a static one it rigs first (Rig tab); its clips and rig sync to Studio',
      run: () => document.getElementById('creator-character-import')?.click() },
    { label: 'From a Studio project…', title: 'A model already in a linked Studio project (downloaded from an asset source, imported there) as a character, without importing its files again; it stays linked and offers to update when the model changes in Studio',
      run: () => void run(async () => (await import('../core/studioModelImport')).addStudioModel()) },
    { label: 'Video reference…', title: 'Upload a video (.mp4, .mov, .webm) to animate over in the Motion Creator: it plays with the motion, frame for frame',
      run: () => document.getElementById('creator-video-import')?.click() },
    { label: 'Material', title: 'A new material (PBR) under /Materials: edited in the Motion Creator’s Material tab, worn by a character’s parts, synced to Studio',
      run: () => void run(async () => {
        const { newMaterialAsset } = await import('../motion/characterMaterials');
        const id = await newMaterialAsset();
        requestOpen('material', id);
        return id;
      }) },
  ];

  if (!ready) return <div className='w-full h-full flex items-center justify-center text-ui text-muted'>Loading the library…</div>;
  return (
    <AssetExplorer
      data={data} apiRef={apiRef} init={init} modeKey={MODE_KEY} idPrefix='creator-asset'
      rootLabel='Creator Files'
      previews={previews} icons={icons} menuOptions={menuOptions} menuActions={menuActions}
      toolbarStart={<>
        <AddMenu items={addItems} title='Add an asset to the Creator library' />
        <ImportButton accept={IMPORT_ACCEPT} onFiles={files => void importFiles(files)} busy={importing}
          title='Import a model (.fbx, .glb, .gltf, with its .bin and textures; rigged or static) as a Character, a video as a reference, or a .motion.json as a motion' />
        <input id='creator-character-import' className='hidden' type='file' multiple accept={RIGGED_ACCEPT}
               onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) void addCharacter(files); }} />
        <input id='creator-video-import' className='hidden' type='file' accept={VIDEO_ACCEPT}
               onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void addVideo(file); }} />
      </>}
      toolbarEnd={<span className={cn(hintClass, 'ml-auto min-w-0 truncate hidden lg:inline')}>
        Saved assets of every tool · double-click to open · they appear under /Creator in the linked Studio projects
      </span>}
    />
  );
}
