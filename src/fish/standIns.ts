// Development only, behind `?life`: the species whose models are not made yet, drawn with the two that are,
// reshaped and recoloured, so that the whole cast can be watched swimming. Delete when the last model arrives.
import * as THREE from 'three/webgpu';
import { SPECIES, type Species, type SpeciesName } from './species';

type StandIn = {
  of: 'angelfish' | 'coralfish';
  /** Height and width against the lender's model, which is 1 long. */
  tall: number;
  wide: number;
  /** Whether the lender's streamer is kept. */
  streamer?: boolean;
  saturation: number;
  tint: [number, number, number];
};

const STAND_INS: Partial<Record<SpeciesName, StandIn>> = {
  // Pale, with the coralfish's dark bands for stripes.
  cardinalfish: { of: 'coralfish', tall: 0.55, wide: 0.9, saturation: 0.15, tint: [1.05, 1.1, 1.15] },
  fusilier: { of: 'angelfish', tall: 0.48, wide: 0.9, saturation: 0.5, tint: [0.45, 0.85, 1.7] },
  puffer: { of: 'coralfish', tall: 0.65, wide: 2.2, saturation: 0.7, tint: [1.1, 0.9, 0.55] },
  wrasse: { of: 'angelfish', tall: 0.52, wide: 0.9, saturation: 1.2, tint: [1.3, 0.4, 0.35] },
  lionfish: { of: 'coralfish', tall: 0.85, wide: 1.6, streamer: true, saturation: 1.1, tint: [1.2, 0.55, 0.45] },
};

/** Every species of the table with a model: its own where it is made, and otherwise a stand-in. */
export function withStandIns(made: Record<string, THREE.Group>): {
  cast: Record<SpeciesName, Species>;
  fish: Record<SpeciesName, THREE.Group>;
} {
  const cast = { ...SPECIES } as Record<SpeciesName, Species>;
  const fish = { ...made } as Record<SpeciesName, THREE.Group>;
  for (const name of Object.keys(SPECIES) as SpeciesName[]) {
    const species: Species = SPECIES[name];
    const standIn = STAND_INS[name];
    if (species.asset !== null || !standIn) continue;
    const lender = SPECIES[standIn.of];
    cast[name] = {
      ...species,
      asset: lender.asset,
      skin: { saturation: standIn.saturation, tint: standIn.tint, bluishTint: standIn.tint, iridescence: 0 },
      pectoral: lender.pectoral,
    };
    const model = made[standIn.of]!.clone();
    if (!standIn.streamer) {
      const streamers: THREE.Object3D[] = [];
      model.traverse((part) => {
        if (part instanceof THREE.Mesh && (part.material as THREE.Material).name.endsWith('_streamer')) streamers.push(part);
      });
      for (const part of streamers) part.removeFromParent();
    }
    const shaped = new THREE.Group();
    shaped.add(model);
    shaped.scale.set(1, standIn.tall, standIn.wide);
    fish[name] = shaped;
  }
  return { cast, fish };
}
