import { describe, it, expect } from 'vitest'
import { inferTemplateDimension } from '../src/utils/templateDimension'

// A template's tab opens in the dimension it is authored in, read from what it holds.

const node = (type: string, children: any[] = [], extra: Record<string, unknown> = {}) => ({ type, name: type, children, ...extra })
const flatSprite = (type = 'animatedSprite') => node(type, [], { sprite: { constraints: 'free' } })

describe('inferTemplateDimension', () => {
  it('opens a 2D character (Duskwell\'s Bat) in 2D', () => {
    expect(inferTemplateDimension(node('characterBody2D', [flatSprite(), node('trigger'), node('controller')]))).toBe('2D')
  })

  it('opens a prop made of a trigger and a flat sprite in 2D', () => {
    expect(inferTemplateDimension(node('trigger', [flatSprite()]))).toBe('2D')
    expect(inferTemplateDimension(node('node', [node('node', [flatSprite('sprite')])]))).toBe('2D')
  })

  it('opens anything holding a 2D node in 2D, however deep', () => {
    for (const type of ['tilemap', 'camera2D', 'room2D', 'parallaxLayer', 'body2D', 'area2D'])
      expect(inferTemplateDimension(node('node', [node('node', [node(type)])]))).toBe('2D')
  })

  it('keeps a 3D template in 3D, a flat sprite beside a model included', () => {
    expect(inferTemplateDimension(node('model'))).toBe('3D')
    expect(inferTemplateDimension(node('node', [node('model'), flatSprite('sprite')]))).toBe('3D')
    expect(inferTemplateDimension(node('node', [node('light'), node('collider')]))).toBe('3D')
  })

  it('keeps a billboard sprite (a 3D effect) in 3D', () => {
    expect(inferTemplateDimension(node('sprite', [], { sprite: { constraints: 'spherical' } }))).toBe('3D')
  })

  it('reads nothing into a malformed tree', () => {
    expect(inferTemplateDimension(null)).toBe('3D')
    expect(inferTemplateDimension({ type: 42, children: 'no' })).toBe('3D')
  })
})
