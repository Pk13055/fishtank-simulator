import { describe, expect, it } from 'vitest';
import { hasWebGPU } from '../src/renderer/createRenderer';

describe('hasWebGPU', () => {
  it('asks for an adapter, as a browser may offer the API and have none', async () => {
    expect(await hasWebGPU(undefined)).toBe(false);
    expect(await hasWebGPU({ requestAdapter: async () => null })).toBe(false);
    expect(await hasWebGPU({ requestAdapter: async () => { throw new Error('refused'); } })).toBe(false);
    expect(await hasWebGPU({ requestAdapter: async () => ({}) })).toBe(true);
  });
});
