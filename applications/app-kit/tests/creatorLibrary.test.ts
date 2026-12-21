import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  creatorChannel, deleteCreatorAsset, duplicateCreatorAsset, getCreatorAsset, getCreatorFiles, hashChunks, listCreatorAssets, memoryBackend,
  moveCreatorAsset, putCreatorAsset, putCreatorFile, renameCreatorAsset, resetCreatorChannel, saveCreatorDraft, saveCreatorWorkingDoc, setCreatorBackend, type CreatorMessage,
  applyLinkChange, getCreatorLinks, getStudioDirectory, hasCreatorLinks, initCreatorLinks, isAssetMessage, linkedProjects, projectsReceiving,
  putStudioDirectory, receives, updateCreatorLinks, type StudioProjectEntry,
} from '../src/creatorLibrary';

const file = (name: string, text: string) => ({ name, mime: 'text/plain', blob: new Blob([text]) });
const input = (over: Partial<Parameters<typeof putCreatorAsset>[0]> = {}) => ({
  id: 'foliage_a', kind: 'foliage' as const, name: 'Pine', doc: { seed: 1 }, sidecar: { output: {} },
  files: [file('pine_LOD0.glb', 'a'), file('pine.foliage.json', '{}')], contentHash: 'h1', ...over,
});

describe('Creator library', () => {
  let heard: CreatorMessage[];
  beforeEach(() => {
    setCreatorBackend(memoryBackend());
    resetCreatorChannel();
    heard = [];
    creatorChannel().subscribe(m => heard.push(m));
  });
  afterEach(() => { resetCreatorChannel(); setCreatorBackend(null); });

  it('writes revisions, skips unchanged content and announces each committed write', async () => {
    expect((await putCreatorAsset(input()))!.revision).toBe(1);
    expect(await putCreatorAsset(input())).toBeNull();                       // same hash, same name
    const r2 = await putCreatorAsset(input({ contentHash: 'h2', files: [file('pine_LOD0.glb', 'b')] }));
    expect(r2!.revision).toBe(2);
    expect(r2!.fileNames).toEqual(['pine_LOD0.glb']);
    expect(heard).toEqual([{ type: 'upsert', id: 'foliage_a', revision: 1 }, { type: 'upsert', id: 'foliage_a', revision: 2 }]);
    // The dropped file is gone; the kept one has the new bytes.
    const files = await getCreatorFiles('foliage_a', ['pine_LOD0.glb', 'pine.foliage.json']);
    expect(files.map(f => f.name)).toEqual(['pine_LOD0.glb']);
    expect(await files[0].blob.text()).toBe('b');
  });

  it('keeps private files out of the importable set', async () => {
    await putCreatorAsset(input({ privateFiles: [file('override/bark', 'img')] }));
    expect((await getCreatorFiles('foliage_a')).map(f => f.name)).toEqual(['pine_LOD0.glb', 'pine.foliage.json']);
    expect((await getCreatorFiles('foliage_a', ['override/bark'])).length).toBe(1);
  });

  it('keeps the private files a write names without sending them again, and drops the rest', async () => {
    await putCreatorAsset(input({ privateFiles: [file('Hero.fbx', 'mesh'), file('Hero_diffuse.png', 'img'), file('weights', 'w1')] }));
    // A later edit sends only what changed and keeps the uploaded originals by name; a name it never held is ignored.
    const r2 = await putCreatorAsset(input({ contentHash: 'h2', privateFiles: [file('weights', 'w2')],
                                            keepPrivateFiles: ['Hero.fbx', 'Hero_diffuse.png', 'never.png'] }));
    expect(r2!.privateFileNames).toEqual(['weights', 'Hero.fbx', 'Hero_diffuse.png']);
    const kept = await getCreatorFiles('foliage_a', ['Hero.fbx', 'Hero_diffuse.png', 'weights']);
    expect(await Promise.all(kept.map(f => f.blob.text()))).toEqual(['mesh', 'img', 'w2']);
    // Not kept and not sent: gone.
    const r3 = await putCreatorAsset(input({ contentHash: 'h3', keepPrivateFiles: ['Hero.fbx'] }));
    expect(r3!.privateFileNames).toEqual(['Hero.fbx']);
    expect((await getCreatorFiles('foliage_a', ['Hero_diffuse.png', 'weights'])).length).toBe(0);
  });

  it('keeps the public files a write names the same way (written once, then kept by name)', async () => {
    await putCreatorAsset(input({ files: [file('Hero.json', 'side'), file('face.wrinkles.png', 'map')] }));
    const r2 = await putCreatorAsset(input({ contentHash: 'h2', files: [file('Hero.json', 'side2')], keepFiles: ['face.wrinkles.png', 'never.png'] }));
    expect(r2!.fileNames).toEqual(['Hero.json', 'face.wrinkles.png']);
    expect(await (await getCreatorFiles('foliage_a', ['face.wrinkles.png']))[0].blob.text()).toBe('map');
    const r3 = await putCreatorAsset(input({ contentHash: 'h3', files: [file('Hero.json', 'side3')] }));
    expect(r3!.fileNames).toEqual(['Hero.json']);
    expect((await getCreatorFiles('foliage_a', ['face.wrinkles.png'])).length).toBe(0);
  });

  it('keeps a draft a draft across writes, until it is saved as an asset', async () => {
    await putCreatorAsset(input({ draft: true }));
    expect((await getCreatorAsset('foliage_a'))!.draft).toBe(true);
    // A later write that does not say keeps it.
    await putCreatorAsset(input({ contentHash: 'h2' }));
    expect((await getCreatorAsset('foliage_a'))!.draft).toBe(true);
    heard.length = 0;
    const saved = await saveCreatorDraft('foliage_a', 'Grass');
    expect(saved!.draft).toBeUndefined();
    expect(saved!.name).toBe('Grass');
    expect(saved!.revision).toBe(3);
    expect(heard).toEqual([{ type: 'upsert', id: 'foliage_a', revision: 3 }]);
    // Saved, a write keeps it saved; saving again is nothing.
    await putCreatorAsset(input({ contentHash: 'h3', name: 'Grass' }));
    expect((await getCreatorAsset('foliage_a'))!.draft).toBeUndefined();
    expect(await saveCreatorDraft('foliage_a', 'Other')).toBeNull();
  });

  it('keeps an unbaked document beside the baked one, quietly, until the next bake clears it', async () => {
    await putCreatorAsset(input());
    heard.length = 0;
    expect(await saveCreatorWorkingDoc('foliage_a', { seed: 7 })).toBe(true);
    const kept = (await getCreatorAsset('foliage_a'))!;
    // No new revision and nothing announced: no Studio project re-imports anything for it.
    expect([kept.revision, kept.doc, kept.working]).toEqual([1, { seed: 1 }, { seed: 7 }]);
    expect(heard).toEqual([]);
    // Renamed or moved, it keeps it; a copy takes it.
    await renameCreatorAsset('foliage_a', 'Oak');
    expect((await getCreatorAsset('foliage_a'))!.working).toEqual({ seed: 7 });
    const copy = (await duplicateCreatorAsset('foliage_a', 'Oak copy'))!;
    expect(copy.working).toEqual({ seed: 7 });
    // Baked: its document is the new one, and the unbaked one is gone.
    const baked = (await putCreatorAsset(input({ name: 'Oak', doc: { seed: 7 }, contentHash: 'h2' })))!;
    expect([baked.doc, 'working' in baked]).toEqual([{ seed: 7 }, false]);
    // Cleared by hand too; a gone asset says so.
    await saveCreatorWorkingDoc(copy.id, null);
    expect('working' in (await getCreatorAsset(copy.id))!).toBe(false);
    expect(await saveCreatorWorkingDoc('nope', { seed: 1 })).toBe(false);
    // With private files: they become its whole private set, still without a revision.
    await putCreatorAsset(input({ id: 'world_w', privateFiles: [file('mask_a.png', 'a'), file('mask_b.png', 'b')], contentHash: 'w1' }));
    heard.length = 0;
    await saveCreatorWorkingDoc('world_w', { seed: 3 }, [file('mask_a.png', 'A'), file('mask_c.png', 'c')]);
    const w = (await getCreatorAsset('world_w'))!;
    expect([w.revision, w.privateFileNames]).toEqual([1, ['mask_a.png', 'mask_c.png']]);
    expect(await (await getCreatorFiles('world_w', ['mask_a.png']))[0].blob.text()).toBe('A');
    expect(await getCreatorFiles('world_w', ['mask_b.png'])).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('renames and deletes with a tombstone', async () => {
    await putCreatorAsset(input());
    expect((await renameCreatorAsset('foliage_a', 'Tall pine'))!.revision).toBe(2);
    await deleteCreatorAsset('foliage_a');
    const [meta] = await listCreatorAssets();
    expect(meta.deleted).toBe(true);
    expect(meta.revision).toBe(3);
    expect(await getCreatorFiles('foliage_a')).toEqual([]);
    expect(heard.at(-1)).toEqual({ type: 'delete', id: 'foliage_a', revision: 3 });
    // Saving it again revives it at a later revision.
    expect((await putCreatorAsset(input()))!.revision).toBe(4);
  });

  it('files assets in folders and keeps thumbnails without new revisions', async () => {
    await putCreatorAsset(input({ thumbnail: 'data:a' }));
    await moveCreatorAsset('foliage_a', '/Trees//Conifers/');
    let meta = (await getCreatorAsset('foliage_a'))!;
    expect(meta.folder).toBe('Trees/Conifers');
    expect(meta.revision).toBe(1);
    // A new picture alone is stored but is not a revision; a real change keeps folder and picture.
    expect(await putCreatorAsset(input({ thumbnail: 'data:b' }))).toBeNull();
    expect((await getCreatorAsset('foliage_a'))!.thumbnail).toBe('data:b');
    meta = (await putCreatorAsset(input({ contentHash: 'h2' })))!;
    expect(meta.folder).toBe('Trees/Conifers');
    expect(meta.thumbnail).toBe('data:b');
  });

  it('duplicates an asset with its files, folder and picture', async () => {
    await putCreatorAsset(input({ thumbnail: 'data:a', privateFiles: [file('override/bark', 'img')] }));
    await moveCreatorAsset('foliage_a', 'Trees');
    const copy = (await duplicateCreatorAsset('foliage_a', 'Pine copy'))!;
    expect(copy.id).not.toBe('foliage_a');
    expect(copy.name).toBe('Pine copy');
    expect(copy.folder).toBe('Trees');
    expect(copy.thumbnail).toBe('data:a');
    expect((await getCreatorFiles(copy.id)).map(f => f.name)).toEqual(['pine_LOD0.glb', 'pine.foliage.json']);
    expect((await getCreatorFiles(copy.id, ['override/bark'])).length).toBe(1);
  });

  it('adds one file beside the others, quietly, in one transaction', async () => {
    const backend = memoryBackend();
    setCreatorBackend(backend);
    await putCreatorAsset(input({ kind: 'video', id: 'video_a', privateFiles: [file('clip.mp4', 'video bytes')] }));
    heard = [];
    // Two concurrent adds both keep their names (each reads and writes the meta in one step).
    const [a, b] = await Promise.all([
      putCreatorFile('video_a', file('thumbs.bin', 't')),
      putCreatorFile('video_a', file('analysis.bin', 'x')),
    ]);
    expect(a && b).toBe(true);
    const meta = (await getCreatorAsset('video_a'))!;
    expect(meta.revision).toBe(1);                                              // no new revision
    expect(heard).toEqual([]);                                                  // and no announcement
    expect(meta.privateFileNames.sort()).toEqual(['analysis.bin', 'clip.mp4', 'thumbs.bin']);
    expect(meta.fileNames).toEqual(['pine_LOD0.glb', 'pine.foliage.json']);
    // Replacing keeps one entry with the new bytes; the video is untouched.
    await putCreatorFile('video_a', file('thumbs.bin', 't2'));
    const files = await getCreatorFiles('video_a', ['clip.mp4', 'thumbs.bin']);
    expect(await files[0].blob.text()).toBe('video bytes');
    expect(await files[1].blob.text()).toBe('t2');
    expect((await getCreatorAsset('video_a'))!.privateFileNames.filter(n => n === 'thumbs.bin').length).toBe(1);
    // A delete removes the added files with the rest.
    await deleteCreatorAsset('video_a');
    expect(await backend.files('video_a', ['clip.mp4', 'thumbs.bin', 'analysis.bin'])).toEqual([]);
    expect(await putCreatorFile('video_a', file('late.bin', 'z'))).toBe(false);
    expect(await putCreatorFile('nope', file('late.bin', 'z'))).toBe(false);
  });

  it('links projects, limits an asset to some, and announces each change', async () => {
    expect(await hasCreatorLinks()).toBe(false);
    expect(await getCreatorLinks()).toEqual({ projects: {}, only: {}, updatedAt: 0 });
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }, { project: 'p2', on: true }] });
    expect(heard).toEqual([{ type: 'links' }]);
    let s = await getCreatorLinks();
    expect(receives(s, 'p1', 'foliage_a')).toBe(true);
    expect(receives(s, 'p3', 'foliage_a')).toBe(false);                      // not linked
    await updateCreatorLinks({ only: { asset: 'foliage_a', projects: ['p2', 'p2'] } });
    s = await getCreatorLinks();
    expect(s.only.foliage_a).toEqual(['p2']);                                 // de-duplicated
    expect(receives(s, 'p1', 'foliage_a')).toBe(false);                      // left out
    expect(receives(s, 'p2', 'foliage_a')).toBe(true);
    expect(receives(s, 'p1', 'fx_b')).toBe(true);                            // no list: every linked project
    // Unlinking wins over the list; the list stays for when it is linked again.
    await updateCreatorLinks({ link: [{ project: 'p2', on: false }] });
    s = await getCreatorLinks();
    expect(receives(s, 'p2', 'foliage_a')).toBe(false);
    expect(s.only.foliage_a).toEqual(['p2']);
    await updateCreatorLinks({ only: { asset: 'foliage_a', projects: null } });
    expect((await getCreatorLinks()).only).toEqual({});
  });

  it('lands two concurrent link changes both', async () => {
    await Promise.all([
      updateCreatorLinks({ link: [{ project: 'p1', on: true }] }),
      updateCreatorLinks({ link: [{ project: 'p2', on: true }] }),
    ]);
    expect(Object.keys((await getCreatorLinks()).projects).sort()).toEqual(['p1', 'p2']);
  });

  it('writes the first link settings once, never over a choice made since', async () => {
    expect(Object.keys((await initCreatorLinks(['p1'])).projects)).toEqual(['p1']);
    await updateCreatorLinks({ link: [{ project: 'p1', on: false }] });
    // A second Studio tab migrating late changes nothing.
    expect((await initCreatorLinks(['p1', 'p2'])).projects).toEqual({});
    expect(await hasCreatorLinks()).toBe(true);
  });

  it('drops a deleted asset from its list, and gives a copy the same list', async () => {
    await putCreatorAsset(input());
    await updateCreatorLinks({ link: [{ project: 'p1', on: true }, { project: 'p2', on: true }], only: { asset: 'foliage_a', projects: ['p2'] } });
    const copy = (await duplicateCreatorAsset('foliage_a', 'Pine copy'))!;
    expect((await getCreatorLinks()).only[copy.id]).toEqual(['p2']);
    await deleteCreatorAsset('foliage_a');
    const s = await getCreatorLinks();
    expect(s.only.foliage_a).toBeUndefined();
    expect(s.only[copy.id]).toEqual(['p2']);
  });

  it("keeps Studio's project list, and tells the settings messages from the asset ones", async () => {
    expect(await getStudioDirectory()).toBeNull();
    const projects: StudioProjectEntry[] = [
      { id: 'p1', name: 'Valley', updatedAt: 2, folder: true, creatorAssets: 3 },
      { id: 'p2', name: 'Sandbox', updatedAt: 1, folder: false, creatorAssets: 0 },
    ];
    await putStudioDirectory({ updatedAt: 5, projects });
    expect((await getStudioDirectory())!.projects.map(p => p.name)).toEqual(['Valley', 'Sandbox']);
    expect(heard).toEqual([{ type: 'directory' }]);
    const s = applyLinkChange(null, { link: [{ project: 'p2', on: true }], only: { asset: 'fx_a', projects: ['p1'] } });
    expect(linkedProjects(s, projects).map(p => p.id)).toEqual(['p2']);
    expect(projectsReceiving(s, projects, 'fx_a')).toEqual([]);              // its only project is not linked
    expect(projectsReceiving(s, projects, 'fx_b').map(p => p.id)).toEqual(['p2']);
    expect(isAssetMessage({ type: 'upsert', id: 'a', revision: 1 })).toBe(true);
    expect(isAssetMessage({ type: 'links' })).toBe(false);
    expect(isAssetMessage({ type: 'directory' })).toBe(false);
  });

  it('hashes chunk boundaries', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(hashChunks([enc('ab'), enc('c')])).not.toBe(hashChunks([enc('a'), enc('bc')]));
    expect(hashChunks([enc('ab')])).toBe(hashChunks([enc('ab')]));
  });
});
