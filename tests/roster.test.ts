import { expect, test } from 'vitest';
import { rosterOf, SPECIES, type Species } from '../src/fish/species';

test('the roster lists every fish of the table, species by species', () => {
  const big = { ...SPECIES.angelfish, count: 1 } satisfies Species;
  const school = { ...SPECIES.coralfish, count: 3 } satisfies Species;
  const { specs, schools } = rosterOf({ big, school, gone: { ...big, count: 0 } });
  expect(specs).toEqual([big.spec, school.spec, school.spec, school.spec]);
  expect(schools).toEqual([
    { name: 'big', first: 0 },
    { name: 'school', first: 1 },
    { name: 'gone', first: 4 },
  ]);
});

test('the tank has every species, each in its number', () => {
  const { specs, schools } = rosterOf(SPECIES);
  const counted = schools.map(({ name, first }, i) => [name, (schools[i + 1]?.first ?? specs.length) - first]);
  expect(Object.fromEntries(counted)).toEqual({ angelfish: 1, coralfish: 1, cardinalfish: 10, fusilier: 2, puffer: 1, wrasse: 1, lionfish: 1 });
});
