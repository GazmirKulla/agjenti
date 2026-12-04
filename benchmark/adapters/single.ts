import type { z } from "zod";
import type { Dimension, Subsystem } from "@/lib/benchmark/taxonomy";
import { emptyWorld, type World } from "../host/world";
import type { Adapter, AdapterTurn } from "./types";

/**
 * An adapter for a subsystem whose production entry point is one call per input (an owner's request read once, a
 * file planned once). Each turn calls the entry point afresh; nothing is carried between turns because the
 * production code carries nothing either. The world holds only what that entry point reads.
 */
export function singleCallAdapter<S, I>(spec: {
  subsystem: Subsystem; entry: string[]; dimensions: readonly Dimension[];
  setup: z.ZodType<S>; input: z.ZodType<I>;
  world?: (setup: S, world: World) => void;
  call: (setup: S, input: I) => Promise<AdapterTurn>;
}): Adapter<S, I> {
  return {
    subsystem: spec.subsystem, entry: spec.entry, dimensions: spec.dimensions, setup: spec.setup, input: spec.input,
    world(setup) { const world = emptyWorld(); spec.world?.(setup, world); return world; },
    start(setup) { return { turn: input => spec.call(setup, input) }; },
  };
}
