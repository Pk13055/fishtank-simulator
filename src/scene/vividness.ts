import { renderGroup, uniform } from 'three/tsl';

/**
 * How rich the colours of the water and the fish are: 1 is their full colour, lower is greyer. The one dial for
 * the picture's vividness. The tone curve (Neutral) keeps saturation that a photograph would not.
 *
 * One uniform shared by every tank, so that it can be changed while the game runs and keeps its value through
 * a change of size. In the render group, as the water tint is, so that a change reaches every material.
 */
export const vividness = uniform(0.87).setName('vividness').setGroup(renderGroup);
