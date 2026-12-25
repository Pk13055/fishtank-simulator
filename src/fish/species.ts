import type { FishSpec } from '../sim/fishMotion';

export type Species = {
  /** Name of `public/assets/<asset>.glb`: 1 unit long, head toward +x. */
  asset: string;
  /** How many of them are in the tank, all drawn as one instanced mesh. */
  count: number;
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
    /** Share of the sweep that dies away while the fish glides, every few beats; 0 for a steady beat. */
    glide: number;
  };
  /** What the skin needs to look alive: the specimens' colours have faded in different ways. */
  skin: {
    /** Factors on the scan's saturation and on its colour, and on the colour of what is bluish in it. */
    saturation: number;
    tint: Rgb;
    bluishTint: Rgb;
    iridescence: number;
  };
  /**
   * The colour of the pectorals' fleshy root, how much of it is used and how far out it reaches, how soft the
   * fin's edge is where it leaves the flank (0 for a clean cut), and how opaque the fan is.
   */
  pectoral: {
    root: Rgb;
    rootShare: number;
    rootEnd: number;
    rootSoftness: number;
    rays: number;
    rayOpacity: number;
    membraneOpacity: number;
  };
};

type Rgb = readonly [number, number, number];

/** What the model, its material and `?inspect=` need of a species; a `Species` adds how it moves. */
export type FishLook = Pick<Species, 'asset' | 'wave' | 'skin' | 'pectoral'> & { spec: Pick<FishSpec, 'length'> };

/** The fish of the tank: to add a species or a school, add its entry here. */
export const SPECIES = {
  angelfish: {
    asset: 'angelfish',
    count: 1,
    // `height` is the model's, fins included: 0.58 of the length.
    spec: { length: 0.12, height: 0.07, cruise: 0.05, maxTurn: 1.2, depthBand: [0.35, 0.75] },
    wave: { amplitude: 0.055, waves: 0.85, beatsPerMetre: 12, glide: 0 },
    // Orange-gold, with blue-white lines: with more green than this the skin turns lemon yellow in strong light.
    skin: { saturation: 1.3, tint: [1.22, 0.97, 0.7], bluishTint: [0.62, 0.98, 1.6], iridescence: 0.2 },
    pectoral: { root: [0.5, 0.24, 0.035], rootShare: 0.7, rootEnd: 0.4, rootSoftness: 0, rays: 7, rayOpacity: 0.66, membraneOpacity: 0.16 },
  },
  coralfish: {
    asset: 'coralfish',
    count: 1,
    // `height` is the body's with its fins, 0.79 of the length; the pennant trails above and behind.
    // `rearReach` is the pennant's tip: 0.70 lengths behind the centre and 0.53 above it, which the steepest climb
    // turns into 0.85 lengths behind, and 0.2 of sideways sweep.
    spec: { length: 0.09, height: 0.072, rearReach: 0.079, cruise: 0.058, maxTurn: 1.6, depthBand: [0.2, 0.52] },
    // Small beats and glides.
    wave: { amplitude: 0.035, waves: 0.7, beatsPerMetre: 11, glide: 0.65 },
    // The colours are cleaned up in the texture. Iridescence would grey the black bands.
    skin: { saturation: 1, tint: [1, 1, 1], bluishTint: [1, 1, 1], iridescence: 0 },
    // The front band's black runs out along the fin, which beyond it is clear.
    pectoral: {
      root: [0.012, 0.01, 0.01],
      rootShare: 1,
      rootEnd: 0.72,
      rootSoftness: 0.4,
      rays: 6,
      rayOpacity: 0.46,
      membraneOpacity: 0.08,
    },
  },
} satisfies Record<string, Species>;

export type SpeciesName = keyof typeof SPECIES;

/**
 * Every fish of `table`, in the order of its entries: each one's spec, as the simulation takes them, and where in
 * that order each species' own begin.
 */
export function rosterOf<Name extends string>(
  table: Record<Name, Species>,
): { specs: FishSpec[]; schools: { name: Name; first: number }[] } {
  const specs: FishSpec[] = [];
  const schools = (Object.keys(table) as Name[]).map((name) => {
    const { count, spec } = table[name];
    const first = specs.length;
    for (let i = 0; i < count; i++) specs.push(spec);
    return { name, first };
  });
  return { specs, schools };
}

/**
 * Species built but not yet in the tank: their look alone, shown by `?inspect=<name>`. `length` is in metres. An
 * entry moves into `SPECIES` with its count and the rest of its spec.
 */
export const NEW_LOOKS = {
  // Ten swim as a shoal, 4.5 to 5.5 cm long.
  cardinalfish: {
    asset: 'cardinalfish',
    spec: { length: 0.05 },
    wave: { amplitude: 0.06, waves: 0.85, beatsPerMetre: 22, glide: 0.4 },
    // The living colours are painted in the texture.
    skin: { saturation: 1, tint: [1, 1, 1], bluishTint: [1, 1, 1], iridescence: 0.25 },
    // Also the look of its median fins, which are see-through too.
    pectoral: { root: [0.34, 0.11, 0.07], rootShare: 0.5, rootEnd: 0.25, rootSoftness: 0.25, rays: 6, rayOpacity: 0.62, membraneOpacity: 0.24 },
  },
  // The fast swimmer: a stiff body, a strong narrow tail beat, bursts and glides.
  fusilier: {
    asset: 'fusilier',
    spec: { length: 0.11 },
    wave: { amplitude: 0.045, waves: 0.75, beatsPerMetre: 11, glide: 0.5 },
    skin: { saturation: 1.4, tint: [1, 1, 1], bluishTint: [0.9, 1, 1.1], iridescence: 0.4 },
    pectoral: { root: [0.55, 0.42, 0.36], rootShare: 0.6, rootEnd: 0.3, rootSoftness: 0.3, rays: 8, rayOpacity: 0.5, membraneOpacity: 0.1 },
  },
} satisfies Record<string, FishLook>;

/** Every species that has a model. */
export const LOOKS = { ...SPECIES, ...NEW_LOOKS };

export type LookName = keyof typeof LOOKS;
