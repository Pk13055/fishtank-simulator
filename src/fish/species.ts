import type { FishSpec } from '../sim/fishMotion';

export type Species = {
  /** Name of `public/assets/<asset>.glb`: 1 unit long, head toward +x. */
  asset: string;
  spec: FishSpec;
  wave: {
    /** Sideways sweep of the tail tip, in body lengths to each side. */
    amplitude: number;
    /** Wavelengths of the travelling wave along the body. */
    waves: number;
    /**
     * Tail beats per metre travelled. The simulation beats once per `LENGTHS_PER_BEAT` body lengths plus a slow
     * idle stroke; the drawn beat is scaled from that, idle stroke included.
     */
    beatsPerMetre: number;
  };
};

export const SPECIES: { angelfish: Species } = {
  angelfish: {
    asset: 'angelfish',
    // `height` is the model's, fins included: 0.58 of the length.
    spec: { length: 0.12, height: 0.07, cruise: 0.05, maxTurn: 1.2, depthBand: [0.35, 0.75] },
    wave: { amplitude: 0.055, waves: 0.85, beatsPerMetre: 12 },
  },
};
