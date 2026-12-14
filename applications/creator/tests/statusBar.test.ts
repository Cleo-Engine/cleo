import { describe, expect, it } from 'vitest';
import { assetStatusLabel } from '../src/app/CreatorStatusBar';

// The Creator's bottom bar says what the open asset is to Studio: a draft no project sees, edits not baked yet, or
// saved. Nothing on Scratch.

describe("the Creator's asset item", () => {
  it('says nothing on Scratch', () => {
    expect(assetStatusLabel({ active: false, shared: false, unbaked: false })).toBeNull();
  });

  it('tells a draft, unbaked edits and a saved asset apart', () => {
    expect(assetStatusLabel({ active: true, shared: false, unbaked: false })).toMatchObject({ text: 'Draft', tone: 'draft' });
    // A draft is a draft first: baking means nothing until it is an asset.
    expect(assetStatusLabel({ active: true, shared: false, unbaked: true })?.text).toBe('Draft');
    expect(assetStatusLabel({ active: true, shared: true, unbaked: true })).toMatchObject({ text: 'Unbaked', tone: 'unbaked' });
    expect(assetStatusLabel({ active: true, shared: true, unbaked: false })).toMatchObject({ text: 'Saved', tone: 'saved' });
  });
});
