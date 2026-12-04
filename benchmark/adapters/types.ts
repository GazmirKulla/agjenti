import type { z } from "zod";
import type { Dimension, Subsystem } from "@/lib/benchmark/taxonomy";
import type { World } from "../host/world";

/** What one turn of a subsystem produced, before the runner adds model calls and timing. */
export type AdapterTurn = { output: Record<string, unknown>; text?: string; stages?: string[] };

/** A conversation or working session with one subsystem, holding what carries from turn to turn. */
export type AdapterSession<I> = { turn(input: I, index: number): Promise<AdapterTurn> };

/**
 * How the benchmark drives one subsystem through its production entry point. The adapter turns the scenario's
 * setup into the world (database rows) that subsystem reads, and its inputs into calls of the production code.
 * It never decides anything the production code decides.
 */
export type Adapter<S = unknown, I = unknown> = {
  subsystem: Subsystem;
  /** The production entry point(s) this adapter calls, for reports and diagnosis. */
  entry: string[];
  setup: z.ZodType<S>;
  input: z.ZodType<I>;
  /** Dimensions this adapter can produce evidence for; a scenario asking for others is NOT_SUPPORTED. */
  dimensions: readonly Dimension[];
  world(setup: S): World;
  start(setup: S): AdapterSession<I>;
};
