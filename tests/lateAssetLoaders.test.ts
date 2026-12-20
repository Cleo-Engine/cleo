import { describe, it, expect, afterEach } from 'vitest';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { AudioManager } from '../src/audio/audioManager';

/**
 * Assets a published application loads late (TextureManager.setTextureLoader, AudioManager.setSoundLoader): each scene's
 * textures and sounds load with the scene, and one a script names that no scene lists is put to the loader the first
 * time it is asked for, once, however often a draw asks.
 */

afterEach(() => {
  TextureManager.Instance.setTextureLoader(null);
  AudioManager.Instance.setSoundLoader(null);
});

describe('a texture asked for and not registered', () => {
  it('is put to the loader once, and what it registers is answered at once', () => {
    const asked: string[] = [];
    const fake = { revokeObjectUrl() {}, delete() {} } as any;
    TextureManager.Instance.setTextureLoader(id => {
      asked.push(id);
      if (id !== 'late.png') return false;
      TextureManager.Instance.addTexture(fake, id);
      return true;
    });
    expect(TextureManager.Instance.getTexture('late.png')).toBe(fake);
    expect(TextureManager.Instance.getTexture('nowhere.png')).toBeUndefined();
    expect(TextureManager.Instance.getTexture('nowhere.png')).toBeUndefined();
    expect(asked).toEqual(['late.png', 'nowhere.png']);
    TextureManager.Instance.removeTexture('late.png');
  });

  it('is asked of the loader again once it was released', () => {
    let deleted = 0;
    const asked: string[] = [];
    TextureManager.Instance.setTextureLoader(id => {
      asked.push(id);
      TextureManager.Instance.addTexture({ revokeObjectUrl() {}, delete() { deleted++; } } as any, id);
      return true;
    });
    expect(TextureManager.Instance.getTexture('scene.png')).toBeDefined();
    TextureManager.Instance.releaseTexture('scene.png');
    expect(deleted).toBe(1);
    expect(TextureManager.Instance.getTexture('scene.png')).toBeDefined();
    expect(asked).toEqual(['scene.png', 'scene.png']);
    TextureManager.Instance.releaseTexture('scene.png');
  });

  it('asks nothing without a loader', () => {
    expect(TextureManager.Instance.getTexture('nothing.png')).toBeUndefined();
  });
});

describe('a sound asked for and not registered', () => {
  it('is asked of the loader once, which says whether it registered it', async () => {
    const asked: string[] = [];
    AudioManager.Instance.setSoundLoader(id => { asked.push(id); return id === 'gone' ? null : Promise.resolve(false); });
    expect(AudioManager.Instance.getSound('hit')).toBeUndefined();
    expect(await AudioManager.Instance.requestSound('hit')).toBe(false);
    expect(await AudioManager.Instance.requestSound('gone')).toBe(false);
    expect(asked).toEqual(['hit', 'gone']);
  });

  it('is never asked for without a loader', () => {
    expect(AudioManager.Instance.requestSound('hit')).toBeNull();
    expect(AudioManager.Instance.hasSound('hit')).toBe(false);
  });
});
