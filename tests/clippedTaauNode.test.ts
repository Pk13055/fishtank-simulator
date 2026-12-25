import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// The copy must be three.js's node but for what it says it changes, also after an upgrade.
it('is three.js TAAUNode with every history clipped, and nothing else changed', () => {
  const changes = [
    ["'../utils/TAAUtils.js'", "'three/addons/tsl/utils/TAAUtils.js'"],
    ["'../../math/Halton.js'", "'three/addons/math/Halton.js'"],
    ["'../../utils/Reprojection.js'", "'three/addons/utils/Reprojection.js'"],
    ['const lock = canLock.select( thinFeature, float( 0 ) );', 'const lock = canLock.select( thinFeature.mul( 0 ), float( 0 ) );'],
  ] as const;
  let expected = read('node_modules/three/examples/jsm/tsl/display/TAAUNode.js');
  for (const [from, to] of changes) {
    expect(expected).toContain(from);
    expected = expected.replace(from, to);
  }
  const copy = read('src/renderer/clippedTaauNode.js');
  // The licence asks for its whole notice in a copy.
  expect(copy).toContain('Permission is hereby granted, free of charge');
  expect(copy).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
  expect(copy.slice(copy.indexOf('import '))).toBe(expected.slice(expected.indexOf('import ')));
});
