import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (path: string) => readFileSync(new URL(`../node_modules/three/examples/jsm/${path}`, import.meta.url), 'utf8');

describe('steadyTaau', () => {
  // It changes a private member of three.js's TAAUNode; without it every change of scale would flash.
  it('finds TAAUNode restarting its history as it did', () => {
    const node = source('tsl/display/TAAUNode.js');
    expect(node).toContain('this._reprojection = new Reprojection(');
    expect(node).toContain('this._reprojection.needsHistoryReset() ||');
    expect(node).toContain('this._historyRenderTarget.width !== outputWidth ||');
    expect(source('utils/Reprojection.js')).toContain('if ( this.needsHistoryReset() ) {');
  });
});
