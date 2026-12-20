// What an example's tests (examples/<slug>/tests) share: where their example is, whether its data is on disk, and
// the example read once per test file. The example's vitest project sets CLEO_PROJECT to its folder
// (tools/exampleKit/vitestPreset.ts), so a test never spells out its own path.

import path from 'node:path'
import { readExample } from './readExample.mjs'
import { dataPresent, scriptSourceAt } from './folder.mjs'

/** The folder of the example whose tests are running. */
export const EXAMPLE: string = process.env.CLEO_PROJECT ? path.resolve(process.env.CLEO_PROJECT) : ''

/** Whether the example's binary data is on disk (npm run examples:fetch); a test that needs it skips without. */
export const dataReady = (dir: string = EXAMPLE): boolean => !!dir && dataPresent(dir)

const cache = new Map<string, Promise<{ bundle: any; read: (...parts: string[]) => any }>>()

/**
 * The example read as Studio would open it (readExample: `{ bundle, read }`), its placed copies whole, once per test
 * file.
 */
export function readThisExample(dir: string = EXAMPLE) {
  if (!cache.has(dir)) cache.set(dir, readExample(dir, { expandCopies: true }))
  return cache.get(dir)!
}

/** The source of a script of the example, by its explorer path ('/Characters/Warrior/Scripts/DuskPlayer.script'). */
export const exampleScript = (vfsPath: string, dir: string = EXAMPLE): string => scriptSourceAt(dir, vfsPath)
