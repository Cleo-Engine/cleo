import { describe, it, expect } from 'vitest'
import { mergeMotionDatabases } from 'cleo'
import {
  buildMotionDatabaseAsset, databaseTags, mergeDatabaseAssets, mirroredTag, machineHasMotionLinks, machineUsesMotionDatabase, motionDatabaseIdsOf,
  parseMotionDatabaseAsset, reembedMotionDatabases, type MotionDatabaseAsset,
} from '../src/utils/motionDatabases'
import { reembedMachine, resolveMachineLinks } from '../src/utils/animationControllers'
import { KIND_EXT, kindOfExt } from '../src/utils/vfs'

// The Motion Database asset kind: what a stored record reads back as, and the embed rule that makes a motion state
// self-contained (its copy written from the library, cleared when the asset is gone), through every path that
// resolves a machine's links (Apply, the live re-embed, resync, publish).

const db = (over: Partial<MotionDatabaseAsset> = {}): MotionDatabaseAsset => ({
  ...buildMotionDatabaseAsset('Hero Motion', 'rig1', 'db1'),
  database: { entries: [{ clip: 'Walk Take', tags: ['walk'], mirror: true }, { clip: 'Idle Take', tags: ['idle', 'walk'] }] },
  ...over,
})

const machine = (motion?: Record<string, unknown>) => ({
  parameters: [], transitions: [],
  states: [
    { name: 'Move', clipName: '', loop: true, speed: 1, isEntry: true, ...(motion ? { motion } : {}) },
    { name: 'Jump', clipName: 'Jump', loop: false, speed: 1 },
  ],
}) as any

describe('a motion database asset', () => {
  it('is a .motiondb in the explorer', () => {
    expect(KIND_EXT.motionDatabase).toBe('.motiondb')
    expect(kindOfExt('.motiondb')).toBe('motionDatabase')
  })

  it('reads back only what is sound', () => {
    expect(parseMotionDatabaseAsset(null)).toBeNull()
    expect(parseMotionDatabaseAsset({ name: 'x' })).toBeNull()
    const read = parseMotionDatabaseAsset({
      id: 'a', name: 'A', rigId: 'r',
      database: { entries: [{ clip: 'Walk', ranges: [[0, 2], ['x', 3]], tags: ['walk', 3, ''] }, { nope: true }], sampleRate: 30 },
    })!
    expect(read.database.entries).toEqual([{ clip: 'Walk', ranges: [[0, 2]], tags: ['walk'] }])
    expect(read.database.sampleRate).toBe(30)
  })

  it('keeps the stamp of the prefab that installed it, and its jumps', () => {
    // Read back without it, an installed database looked like someone else's file in the prefab's folder, and the
    // next update of that prefab moved the whole of it to "<folder> (2)".
    const stamp = { id: 'cleo.example', name: 'Example', version: '1.0.0', key: 'k', path: '/Prefabs/Example/A.motiondb', hash: 'h', installed: 'h' }
    const read = parseMotionDatabaseAsset({
      id: 'a', name: 'A', rigId: 'r', prefab: stamp,
      database: { entries: [{ clip: 'Jump', ranges: [[0, 2]], tags: ['jump'], jump: { takeoff: 0.5, land: 1 } }] },
    })!
    expect(read.prefab).toEqual(stamp)
    expect(read.database.entries[0].jump).toEqual({ takeoff: 0.5, land: 1 })
    expect(parseMotionDatabaseAsset({ id: 'b', name: 'B', rigId: 'r', database: { entries: [] } })!.prefab).toBeUndefined()
  })

  it('lists the tags its clips use, once each', () => {
    expect(databaseTags(db().database)).toEqual(['walk', 'idle'])
  })

  // The engine gives a mirrored entry's frames the side-swapped tags; the Studio's list must name them in its order.
  it('lists the side-swapped tags a mirrored clip carries, as the engine does', async () => {
    const engine = await import('../../../src/animation/motion/motionDatabase')
    const take = { entries: [{ clip: 'Take', tags: ['walk'], tagSpans: { turnLeft: [[0, 1]] as [number, number][], jogBackRight: [[1, 2]] as [number, number][] }, mirror: true }, { clip: 'Idle', tags: ['strafe-left'] }] }
    expect(databaseTags(take)).toEqual(['walk', 'turnLeft', 'jogBackRight', 'turnRight', 'jogBackLeft', 'strafe-left'])
    expect(databaseTags(take)).toEqual(engine.motionTags(take))
    for (const t of ['turnLeft', 'jogBackRight', 'left', 'strafe-left', 'step_Right', 'LEFT', 'walk', 'upright', 'leftover', 'turnLEFT'])
      expect(mirroredTag(t)).toBe(engine.mirroredTag(t))
  })

  it('lists its stretch tags with the rest, and reads back only sound stretches', () => {
    const take = { entries: [{ clip: 'Take', tags: ['take'], tagSpans: { walk: [[0, 2]] as [number, number][], crouch: [[2, 5]] as [number, number][], none: [] } }] }
    expect(databaseTags(take)).toEqual(['take', 'walk', 'crouch'])
    const read = parseMotionDatabaseAsset({
      id: 'a', name: 'A', rigId: 'r',
      database: { entries: [{ clip: 'Take', tagSpans: { walk: [[0, 2], ['x', 1]], crouch: [], '': [[1, 2]] } }, { clip: 'Idle', tagSpans: [[0, 1]] }] },
    })!
    expect(read.database.entries).toEqual([{ clip: 'Take', tagSpans: { walk: [[0, 2]] } }, { clip: 'Idle' }])
  })
})

describe('embedding into motion states', () => {
  it('writes the library copy into a state that links it, and leaves the rest alone', () => {
    const out = reembedMotionDatabases(machine({ databaseId: 'db1', tags: ['walk'] }), [db()])
    expect(out.states[0].motion).toEqual({ databaseId: 'db1', tags: ['walk'], database: db().database })
    expect(out.states[0].motion.database).not.toBe(db().database)
    expect(out.states[1]).toEqual(machine().states[1])
  })

  it('returns the same machine when nothing changed, and clears the copy of a database that is gone', () => {
    const once = reembedMotionDatabases(machine({ databaseId: 'db1' }), [db()])
    expect(reembedMotionDatabases(once, [db()])).toBe(once)
    const gone = reembedMotionDatabases(once, [])
    expect(gone.states[0].motion).toEqual({ databaseId: 'db1' })
  })

  it('says which machines play a database', () => {
    expect(machineUsesMotionDatabase(machine({ databaseId: 'db1' }), 'db1')).toBe(true)
    expect(machineUsesMotionDatabase(machine(), 'db1')).toBe(false)
    expect(machineHasMotionLinks(machine({ databaseId: 'db1' }))).toBe(true)
  })

  it('embeds a set of databases as one, each entry marked with its database, as the engine merges them', () => {
    const idles = db({ id: 'db2', name: 'Hero Idles', database: { entries: [{ clip: 'Idle Take', tags: ['idle'] }], sampleRate: 60 } })
    const out = reembedMotionDatabases(machine({ databaseId: 'db1', databaseIds: ['db1', 'db2', 'gone'] }), [db(), idles])
    const merged = out.states[0].motion.database
    expect(merged.entries.map((e: any) => [e.clip, e.database])).toEqual([['Walk Take', 'Hero Motion'], ['Idle Take', 'Hero Motion'], ['Idle Take', 'Hero Idles']])
    expect(merged).toEqual(mergeMotionDatabases([{ name: 'Hero Motion', database: db().database }, { name: 'Hero Idles', database: idles.database }]))
    expect(mergeDatabaseAssets([db(), idles, db()])).toEqual(merged)
    // Either database of the set is played by it, and changing one re-embeds.
    expect(machineUsesMotionDatabase(machine({ databaseId: 'db1', databaseIds: ['db1', 'db2'] }), 'db2')).toBe(true)
    expect(motionDatabaseIdsOf({ databaseId: 'db1', databaseIds: ['db2', 'db2', ''] })).toEqual(['db2'])
    expect(motionDatabaseIdsOf({ databaseId: 'db1' })).toEqual(['db1'])
    const changed = reembedMotionDatabases(out, [db(), { ...idles, database: { entries: [{ clip: 'Other' }] } }])
    expect(changed.states[0].motion.database.entries.at(-1)).toEqual({ clip: 'Other', database: 'Hero Idles' })
    // None of its databases left: the copy goes.
    expect(reembedMotionDatabases(out, []).states[0].motion.database).toBeUndefined()
  })

  it('is part of resolving a machine\'s links, and of the re-embed a library change runs', () => {
    const libs = { animationFields: [], boneMasks: [], poses: [], motionDatabases: [db()] }
    expect(resolveMachineLinks(machine({ databaseId: 'db1' }), libs).states[0].motion?.database).toEqual(db().database)
    // A plain machine (no controller, layers or poses) is still re-embedded when it links a database.
    const next = reembedMachine(machine({ databaseId: 'db1' }), { ...libs, controllers: [] })
    expect(next?.states[0].motion?.database).toEqual(db().database)
    // A caller with no database library leaves motion states as they are.
    expect(resolveMachineLinks(machine({ databaseId: 'db1' }), { animationFields: [], boneMasks: [], poses: [] }).states[0].motion).toEqual({ databaseId: 'db1' })
  })
})
