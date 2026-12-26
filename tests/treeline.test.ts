import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { createTreeline } from '../src/scene/treeline';

it('paints the same treetops, texel for texel', () => {
  const { data } = createTreeline().image;
  expect(createHash('sha256').update(data as Uint8Array).digest('hex')).toBe('5c92f23affe55c7a188576ed4cf2cb743f027df9b3a1a363fbc6145b7d7fafed');
});
