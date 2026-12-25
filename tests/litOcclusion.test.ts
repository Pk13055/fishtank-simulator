import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('litOcclusion', () => {
  // It changes two private members of three.js's GTAONode; without them it would silently work every pixel again.
  it('finds GTAONode building its shader as it did', () => {
    const source = readFileSync(new URL('../node_modules/three/examples/jsm/tsl/display/GTAONode.js', import.meta.url), 'utf8');
    expect(source).toContain('this._ao = Fn(');
    expect(source.split('this._material.fragmentNode = this._ao();')).toHaveLength(3);
  });
});
