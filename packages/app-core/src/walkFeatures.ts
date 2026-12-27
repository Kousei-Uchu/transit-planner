import type { PathCrossing, PathImplicitCrossing, PathJunction, PathLandmark, PathShared, PathNoFootpath, PathStreet, RoadClassName } from '@transit/engine';
import type { CrossingSituation } from './crossings';
import type { PathFeature, StreetSpan } from './guidance';

/**
 * Adapters from what the walking graph knows (`WalkRouter.walk(...).crossings`) to what the guidance code reads
 * (docs/walking-guidance.md section 5). Pure. Only mapped crossings come out: a road the route crosses with no crossing node
 * is not found here, so silence from this file means "nothing mapped", never "nothing there".
 */

/** The crossings of a routed walk as `CrossingSituation`s for `decideCrossingPrompt`. The id is the graph node, so each fires once. */
export function crossingSituations(crossings: readonly PathCrossing[]): CrossingSituation[] {
  return crossings.map((c) => ({
    id: `n${c.node}`,
    // Marked crossings with no signals are treated like zebras, as the situation list says; unmarked ones like uncontrolled.
    kind: c.kind === 'rail' ? 'rail' : c.kind === 'busway' ? 'busway' : c.slip ? 'slip' : c.kind === 'signals' ? 'signals' : c.kind === 'zebra' || c.kind === 'marked' ? 'zebra' : 'uncontrolled',
    alongM: c.alongM,
  }));
}

/** The crossings as `PathFeature`s, so a turn can be described as "at the lights" (`buildManoeuvres`). */
export function crossingFeatures(crossings: readonly PathCrossing[]): PathFeature[] {
  return crossings.map((c) => ({
    alongM: c.alongM,
    kind: c.kind === 'signals' ? 'signals' : c.kind === 'zebra' || c.kind === 'marked' ? 'zebra' : 'crossing',
  }));
}

/** The side streets of a routed walk as `PathFeature`s, which `buildManoeuvres` counts for "the second street on the right". */
export function junctionFeatures(junctions: readonly PathJunction[]): PathFeature[] {
  return junctions.map((j) => ({ alongM: j.alongM, kind: 'junction', side: j.side }));
}

/**
 * Roads the route crosses with no crossing mapped, as `CrossingSituation`s of kind `implicit` (their own setting in the
 * prompt settings). The id starts with `i` so it never collides with a mapped crossing at the same node. They are not
 * offered as `PathFeature`s: "at the crossing" should only name something that is really mapped.
 */
export function implicitCrossingSituations(crossings: readonly PathImplicitCrossing[]): CrossingSituation[] {
  return crossings.map((c) => ({ id: `i${c.node}`, kind: c.slip ? 'slip' : 'implicit', alongM: c.alongM }));
}

/** The stretches shared with cyclists (`walk(...).sharedPaths`, v85) as situations: a gentle chime or haptic by default, once per stretch. */
export function sharedPathSituations(stretches: readonly PathShared[]): CrossingSituation[] {
  return stretches.map((s) => ({ id: `s${s.node}`, kind: 'shared_path', alongM: s.fromM, lengthM: s.toM - s.fromM }));
}

/** The stretches on a road with no footpath (`walk(...).noFootpath`, v86): "No footpath ahead", once at the start of each stretch. */
export function noFootpathSituations(stretches: readonly PathNoFootpath[]): CrossingSituation[] {
  return stretches.map((s) => ({ id: `f${s.node}`, kind: 'no_footpath', alongM: s.fromM, lengthM: s.toM - s.fromM }));
}

/** Road classes slow enough to read a street sign on. Footpaths are not streets; arterials are too fast and busy. */
export const SLOW_STREET_CLASSES: readonly RoadClassName[] = ['pedestrian', 'local'];

/** The stretches of a routed walk as `StreetSpan`s for `attachStreets`. A stretch is slow when its class is in `slowClasses`. */
export function streetSpans(streets: readonly PathStreet[], slowClasses: readonly RoadClassName[] = SLOW_STREET_CLASSES): StreetSpan[] {
  return streets.map((s) => ({ ...(s.name ? { name: s.name } : {}), fromM: s.fromM, toM: s.toM, slow: slowClasses.includes(s.roadClass) }));
}

/**
 * The landmarks of a routed walk (`walk(...).landmarks`, v82) as `PathFeature`s, so a turn can be described as "at the Eddy
 * Avenue station entrance". Station entrances (v82), and parks and public buildings from the landmark download (v83).
 */
export function landmarkFeatures(landmarks: readonly PathLandmark[]): PathFeature[] {
  return landmarks.flatMap((l): PathFeature[] => {
    if (l.kind === 'station_entrance') return [{ alongM: l.alongM, kind: 'station_entrance', ...(l.name ? { name: l.name } : {}) }];
    // A park or public building (v83) is said by its name ("turn left at Hyde Park"); one with no name is no help.
    return l.name ? [{ alongM: l.alongM, kind: 'landmark', name: l.name }] : [];
  });
}
