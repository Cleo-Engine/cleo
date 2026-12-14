import { describe, expect, it } from 'vitest'
import { throttledProgress, type CallProgress } from '../src/features/agentBridge/bridgeClient'
import { progressText } from '../src/features/agentBridge/sources'
import { modelImportFolder } from '../src/features/agentBridge/imports'

// A long agent call's signs of life (agentBridge/bridgeClient.ts): progress frames that keep the MCP server waiting
// for as long as a download moves, at most one a second.

describe('agent call progress', () => {
  it('sends the first update at once, then at most one a second, and none after the answer', () => {
    let t = 0
    const sent: CallProgress[] = []
    const p = throttledProgress(u => sent.push(u), 1000, () => t)
    p.report({ message: 'a' })
    t = 400; p.report({ message: 'b' })
    t = 1000; p.report({ message: 'c' })
    t = 1500; p.report({ message: 'd' })
    t = 2100; p.report({ message: 'e' })
    p.done()
    t = 9000; p.report({ message: 'f' })
    expect(sent.map(u => u.message)).toEqual(['a', 'c', 'e'])
  })

  it('says how far a download is, in MB, when the source says', () => {
    expect(progressText('Downloading', 5 * 1048576, 20 * 1048576)).toBe('Downloading: 5.0 MB of 20 MB')
    expect(progressText('Downloading', 512 * 1024)).toBe('Downloading: 0.5 MB')
    expect(progressText('Importing')).toBe('Importing')
  })
})

describe('agent model imports', () => {
  it('gives one model file a folder of its own inside the one asked for, and leaves several to the import', () => {
    expect(modelImportFolder('/Props', [{ name: 'oak_crate' }])).toBe('/Props/oak_crate')
    expect(modelImportFolder('/Props', [{ name: 'oak_crate' }], 'Crate')).toBe('/Props/Crate')
    expect(modelImportFolder('/Props', [{ name: 'a' }, { name: 'b' }])).toBe('/Props')
  })
})
