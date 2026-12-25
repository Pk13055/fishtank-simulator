import type { FishSpec } from '../sim/fishMotion';

export type Species = {
  /**
   * Name of `public/assets/<asset>.glb`: 1 unit long, head toward +x. Null until the model is made: the species is
   * then not in the tank, and only `?life` shows it, with a stand-in.
   */
  asset: string | null;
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
    /** Share of the sweep that dies away while the fish glides or rows, when the tail is held still; 0 to 1. */
    glide: number;
    /** Share of the body's curve into a turn; 1 if not given, less for a stiff body. */
    curve?: number;
    /** How much the tail alone swings into a turn, to steer a stiff body, in body lengths. */
    rudder?: number;
    /** Radians of roll into the tightest turn. */
    bank?: number;
    /** How far a pectoral's tip swings out and fans forward in its stroke, in body lengths. */
    swing?: number;
    fan?: number;
    /** Factor on the ripple of the median fins, for a fish that rows with them; 1 if not given. */
    finRipple?: number;
    /** Long separate fins that ripple from root to tip, in place of the pectorals' stroke and the fins' flutter. */
    plume?: Plume;
  };
  /** What the skin needs to look alive: the specimens' colours have faded in different ways. */
  skin: {
    /** Factors on the scan's saturation and on its colour, and on the colour of what is bluish in it. */
    saturation: number;
    tint: Rgb;
    bluishTint: Rgb;
    iridescence: number;
    /** Strength of the wet coat over the skin; 0.55 if not given, less where its glare would hide the colours. */
    clearcoat?: number;
  };
  pectoral: FinLook;
  /** The look of median fins and pelvics that are see-through (`_median_fin` materials). */
  medianFin?: FinLook;
};

/**
 * The model gives each vertex of such a fin how far out along it it is (the red mask, 0 at the root to 1 at the
 * tip) and that mask's slope over the surface (the second UV).
 */
type Plume = {
  /** Sideways sweep at the tip of a pectoral ray and of the other fins, in body lengths. */
  fan: number;
  quill: number;
  /** Radians the tip lags behind the root, and radians of phase for each body length of height or length. */
  lag: number;
  across: number;
  /** How far the fans' tips open forward in a turn, a stop or a fright, in body lengths; the spines stand with them. */
  flare: number;
  /** Radians the pectoral fans stand out from the flank, as the model has them. */
  sweep: number;
};

/**
 * The colour of a clear fin's fleshy root, how much of it is used, how far out it reaches and how opaque it is
 * (0.95 if not given), how soft the fin's edge is where it leaves the flank (0 for a clean cut), its rays, and how
 * opaque the fan is.
 */
type FinLook = {
  root: Rgb;
  rootShare: number;
  rootEnd: number;
  rootOpacity?: number;
  rootSoftness: number;
  rays: number;
  rayOpacity: number;
  membraneOpacity: number;
};

type Rgb = readonly [number, number, number];

/**
 * The skin of a species whose model is not made yet: to be set from the model when it comes.
 */
const UNPAINTED = {
  skin: { saturation: 1, tint: [1, 1, 1], bluishTint: [1, 1, 1], iridescence: 0 },
  pectoral: { root: [0.1, 0.09, 0.07], rootShare: 0.3, rootEnd: 0.35, rootSoftness: 0.3, rays: 7, rayOpacity: 0.4, membraneOpacity: 0.1 },
} satisfies Pick<Species, 'skin' | 'pectoral'>;

/** The fish of the tank: to add a species or a school, add its entry here. */
export const SPECIES = {
  angelfish: {
    asset: 'angelfish',
    count: 1,
    // `height` is the model's, fins included: 0.58 of the length.
    spec: {
      length: 0.12, height: 0.07, cruise: 0.05, maxTurn: 1.2, depthBand: [0.35, 0.75],
      fin: { rest: 1.09, perMetre: 21.6 },
      cursor: { manner: 'yield', keep: 0.17, notice: 0.3, startled: 0.09 },
    },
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
    spec: {
      length: 0.09, height: 0.072, rearReach: 0.079, cruise: 0.058, maxTurn: 1.6, depthBand: [0.2, 0.52],
      // Small beats and glides.
      burst: { boost: 1.2, beat: [1.2, 2.4], glide: [1, 2.2] },
      fin: { rest: 0.75, perMetre: 19.8 },
      cursor: { manner: 'wary', keep: 0.26, notice: 0.35, startled: 0.11 },
    },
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
  // Blackstripe cardinalfish: a loose shoal by the reef. Quick, small beats.
  cardinalfish: {
    asset: 'cardinalfish',
    count: 10,
    spec: {
      length: 0.05, height: 0.022, cruise: 0.038, maxTurn: 3, depthBand: [0.2, 0.42], style: 'shoal',
      sizeSpread: 0.1, acceleration: 0.09, fin: { rest: 2.2, perMetre: 40 },
      cursor: { manner: 'curious', keep: 0.085, notice: 0.7, startled: 0.19 },
    },
    wave: { amplitude: 0.035, waves: 0.8, beatsPerMetre: 55, glide: 0, bank: 0.08, swing: 0.035, fan: 0.018 },
    // The living colours are painted in the texture.
    skin: { saturation: 1, tint: [1, 1, 1], bluishTint: [1, 1, 1], iridescence: 0.25 },
    // Clear, so that the lower stripe shows through it.
    pectoral: {
      root: [0.5, 0.29, 0.2], rootShare: 0.3, rootEnd: 0.2, rootOpacity: 0.25, rootSoftness: 0.45, rays: 6,
      rayOpacity: 0.34, membraneOpacity: 0.05,
    },
    // The root is the colour the tail stalk ends in (`STALK_COLOUR` in `cardinalfish.py`), solid where the fin
    // leaves it.
    medianFin: {
      root: [0.62, 0.31, 0.22], rootShare: 0.85, rootEnd: 0.7, rootSoftness: 0, rays: 6, rayOpacity: 0.82,
      membraneOpacity: 0.32,
    },
  },
  // Marr's fusilier: two, lapping the open water. Bursts of a strong, narrow tail beat, and glides.
  fusilier: {
    asset: 'fusilier',
    count: 2,
    spec: {
      length: 0.11, height: 0.034, cruise: 0.165, maxTurn: 2.4, depthBand: [0.55, 0.8], style: 'cruise',
      burst: { boost: 1.3, beat: [0.6, 1.3], glide: [0.6, 1.4] }, acceleration: 0.13, braking: 0.35,
      fin: { rest: 0.8, perMetre: 4 },
      cursor: { manner: 'dodge', keep: 0.2, notice: 0.35, startled: 0.32 },
    },
    wave: { amplitude: 0.075, waves: 0.9, beatsPerMetre: 15, glide: 0.92, curve: 0.7, bank: 0.4, swing: 0.012, fan: 0.006 },
    // The blue and yellow lines are painted in the texture: more coat or iridescence would whiten them.
    skin: { saturation: 1.4, tint: [1, 1, 1], bluishTint: [0.95, 1, 1.05], iridescence: 0.08, clearcoat: 0.2 },
    pectoral: { root: [0.55, 0.42, 0.36], rootShare: 0.6, rootEnd: 0.3, rootSoftness: 0.3, rays: 8, rayOpacity: 0.5, membraneOpacity: 0.1 },
  },
  // Valentin's sharpnose puffer: hangs before things and looks. A stiff body, rowed with the fins.
  puffer: {
    asset: 'puffer',
    count: 1,
    spec: {
      length: 0.055, height: 0.03, cruise: 0.032, maxTurn: 1.7, depthBand: [0.15, 0.52], style: 'hover',
      maxTilt: 0.8, linger: [5.5, 11], fin: { rest: 3.2, perMetre: 40 },
      cursor: { manner: 'curious', keep: 0.06, notice: 1, startled: 0.09 },
    },
    wave: { amplitude: 0.016, waves: 0.5, beatsPerMetre: 30, glide: 0.5, curve: 0.15, rudder: 0.16, bank: 0.02, swing: 0.065, fan: 0.028, finRipple: 2.6 },
    // The living colours are painted in the texture. Iridescence would grey the dark saddles, and a strong coat would
    // glare white on them.
    skin: { saturation: 1.05, tint: [1, 1, 1], bluishTint: [1, 1, 1], iridescence: 0, clearcoat: 0.2 },
    pectoral: { root: [0.42, 0.24, 0.03], rootShare: 0.5, rootEnd: 0.25, rootSoftness: 0.35, rays: 11, rayOpacity: 0.56, membraneOpacity: 0.08 },
  },
  // Red naped wrasse: forages low, rowing, with darts of the tail.
  wrasse: {
    asset: 'wrasse',
    count: 1,
    spec: {
      length: 0.11, height: 0.036, cruise: 0.05, maxTurn: 2.2, depthBand: [0.06, 0.24], style: 'forage',
      maxTilt: 0.9, linger: [2, 4.5], burst: { boost: 3.2, beat: [0.25, 0.55], glide: [0.8, 1.9] },
      acceleration: 0.3, braking: 0.35, fin: { rest: 2.2, perMetre: 15 },
      cursor: { manner: 'hide', keep: 0.24, notice: 0.35, startled: 0.18 },
    },
    wave: { amplitude: 0.07, waves: 0.8, beatsPerMetre: 13, glide: 0.92, curve: 0.45, bank: 0.12, swing: 0.055, fan: 0.024 },
    // A weak coat and no iridescence, or glare veils the scales and the red turns crimson against the blue water; the
    // tint leans to orange for the same reason.
    skin: { saturation: 1.05, tint: [1.03, 1.12, 0.9], bluishTint: [1.03, 1.12, 0.9], iridescence: 0, clearcoat: 0.2 },
    // Clear, or the fan lies over the scales as an orange patch.
    pectoral: { root: [0.4, 0.07, 0.015], rootShare: 0.4, rootEnd: 0.14, rootSoftness: 0.45, rays: 10, rayOpacity: 0.42, membraneOpacity: 0.06 },
  },
  // Luna lionfish: hangs, slow and proud, barely moving, its long fins rippling.
  lionfish: {
    asset: 'lionfish',
    count: 1,
    // The fans and the crown of spines reach far beyond the body: `height` is from the lowest ray to the highest
    // spine, about the centre, and `rearReach` the farthest tip in plan.
    spec: {
      // It hangs a little above the reef, its fans clear of it, often against open water or the window.
      length: 0.14, height: 0.138, rearReach: 0.08, cruise: 0.012, maxTurn: 0.55, depthBand: [0.28, 0.4], keepAbove: 0.26,
      style: 'hover', maxTilt: 0.22, linger: [10, 22], acceleration: 0.01, fin: { rest: 0.45, perMetre: 14 },
      cursor: { manner: 'watch', keep: 0.1, notice: 0.55, startled: 0 },
    },
    wave: {
      amplitude: 0.03, waves: 0.6, beatsPerMetre: 14, glide: 0.5, curve: 0.5, bank: 0.02,
      plume: { fan: 0.045, quill: 0.014, lag: 3.2, across: 7, flare: 0.09, sweep: 0.733 },
    },
    // The living colours are painted in the textures.
    skin: { saturation: 1, tint: [1, 1, 1], bluishTint: [1, 1, 1], iridescence: 0, clearcoat: 0.3 },
    // Unused: its fins are painted membranes and rays of their own.
    pectoral: UNPAINTED.pectoral,
  },
} satisfies Record<string, Species>;

export type SpeciesName = keyof typeof SPECIES;

/** The species whose models are made: those in the tank. */
export function modelled<Name extends string>(table: Record<Name, Species>): Record<Name, Species> {
  return Object.fromEntries(Object.entries<Species>(table).filter(([, species]) => species.asset !== null)) as Record<
    Name,
    Species
  >;
}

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
