import { describe, expect, it } from 'vitest'
import { errorText } from '../src/feedback/logStore'

// Studio's console shows an error as its message and where it was thrown from: a row showed `TypeError: message`
// alone, so a copied row never said where a failure happened.

describe('an error in the console', () => {
  it('shows its message, then the first frames of its stack, files named from their folder', () => {
    const e = new TypeError("Cannot read properties of null (reading 'handle')")
    e.stack = [
      "TypeError: Cannot read properties of null (reading 'handle')",
      '    at WebGPURenderPassEncoder.setVertexBuffer (http://localhost:8080/@fs/C:/work/cleo/src/graphics/rhi/webgpu/webgpuDevice.ts?t=1734567:851:41)',
      '    at PassEncoder.recordDraw (http://localhost:8080/@fs/C:/work/cleo/src/graphics/render/passEncoder.ts:349:14)',
      '    at http://localhost:8080/node_modules/.vite/deps/react-dom.js?v=97dd5c57:100:2',
      '    at game://app/chunks/boot-Cfx.js:10:5',
    ].join('\n')
    expect(errorText(e)).toBe([
      "TypeError: Cannot read properties of null (reading 'handle')",
      '  at WebGPURenderPassEncoder.setVertexBuffer (src/graphics/rhi/webgpu/webgpuDevice.ts:851:41)',
      '  at PassEncoder.recordDraw (src/graphics/render/passEncoder.ts:349:14)',
      '  at node_modules/.vite/deps/react-dom.js:100:2',
      '  at chunks/boot-Cfx.js:10:5',
    ].join('\n'))
  })

  it('reads a stack written the other way (name@file:line), and keeps at most eight frames', () => {
    const e = new Error('x')
    e.stack = Array.from({ length: 12 }, (_, i) => `f${i}@http://localhost:8080/src/y.ts:${i}:1`).join('\n')
    const lines = errorText(e).split('\n')
    expect(lines[0]).toBe('Error: x')
    expect(lines[1]).toBe('  f0@src/y.ts:0:1')
    expect(lines).toHaveLength(9)
  })

  it('is the message alone when there is no stack', () => {
    const e = new RangeError('too far')
    e.stack = undefined
    expect(errorText(e)).toBe('RangeError: too far')
  })
})
