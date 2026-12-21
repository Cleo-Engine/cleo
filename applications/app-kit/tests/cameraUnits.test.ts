import { describe, it, expect } from 'vitest'
import { formatCameraUnit, parseCameraUnit } from '../src/utils/cameraUnits'
import { formatUnit, parseUnitValue } from '../src/audio/audioMath'

// A camera's settings read and type as a camera body writes them.

describe('camera units', () => {
  it('reads out as a camera does', () => {
    expect(formatCameraUnit(35, 'mm')).toBe('35 mm')
    expect(formatCameraUnit(6.17, 'mm')).toBe('6.17 mm')
    expect(formatCameraUnit(2.8, 'fstop')).toBe('f/2.8')
    expect(formatCameraUnit(16, 'fstop')).toBe('f/16')
    expect(formatCameraUnit(1 / 500, 'shutter')).toBe('1/500 s')
    expect(formatCameraUnit(1 / 125, 'shutter')).toBe('1/125 s')
    expect(formatCameraUnit(0.5, 'shutter')).toBe('0.5 s')
    expect(formatCameraUnit(2, 'shutter')).toBe('2 s')
    expect(formatCameraUnit(400, 'iso')).toBe('ISO 400')
    expect(formatCameraUnit(5600, 'kelvin')).toBe('5600 K')
    expect(formatCameraUnit(3, 'stops')).toBe('3 stops')
    expect(formatCameraUnit(1, 'stops')).toBe('1 stop')
    expect(formatCameraUnit(2.5, 'm')).toBe('2.5 m')
    expect(formatCameraUnit(Infinity, 'm')).toBe('∞')
  })

  it('reads what a person types', () => {
    expect(parseCameraUnit('50', 'mm')).toBe(50)
    expect(parseCameraUnit('50mm', 'mm')).toBe(50)
    expect(parseCameraUnit('f/1.4', 'fstop')).toBe(1.4)
    expect(parseCameraUnit('f2.8', 'fstop')).toBe(2.8)
    expect(parseCameraUnit('8', 'fstop')).toBe(8)
    expect(parseCameraUnit('1/250', 'shutter')).toBeCloseTo(0.004, 9)
    expect(parseCameraUnit('1/250 s', 'shutter')).toBeCloseTo(0.004, 9)
    expect(parseCameraUnit('250 ms', 'shutter')).toBeCloseTo(0.25, 9)
    expect(parseCameraUnit('2s', 'shutter')).toBe(2)
    expect(parseCameraUnit('ISO 3200', 'iso')).toBe(3200)
    expect(parseCameraUnit('3200', 'iso')).toBe(3200)
    expect(parseCameraUnit('3200k', 'kelvin')).toBe(3200)
    expect(parseCameraUnit('ND8', 'stops')).toBeCloseTo(3, 9)
    expect(parseCameraUnit('nd 0.9', 'stops')).toBeCloseTo(2.99, 2)
    expect(parseCameraUnit('2 stops', 'stops')).toBe(2)
    expect(parseCameraUnit('250 cm', 'm')).toBeCloseTo(2.5, 9)
    expect(parseCameraUnit('inf', 'm')).toBe(Infinity)
    expect(parseCameraUnit('fast', 'shutter')).toBeNull()
  })

  it('round-trips through its own readout', () => {
    for (const [v, unit] of [[85, 'mm'], [5.6, 'fstop'], [1 / 1000, 'shutter'], [800, 'iso'], [4300, 'kelvin'], [1.5, 'stops'], [12.5, 'm']] as const)
      expect(parseCameraUnit(formatCameraUnit(v, unit), unit)).toBeCloseTo(v, 6)
  })

  it('is what the sliders read and type, through the shared unit helpers', () => {
    expect(formatUnit(1 / 60, 'shutter')).toBe('1/60 s')
    expect(parseUnitValue('f/4', 'fstop')).toBe(4)
    // The audio units are untouched.
    expect(parseUnitValue('250 ms', 's')).toBeCloseTo(0.25, 9)
  })
})
