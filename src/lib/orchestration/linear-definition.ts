import type { VisualVersion } from "@/lib/workflows/visual/types";
/**
 * A process version the runtime runs: a visual version (the owner's workflow or the automatic process).
 * Linear per-product order workflows were removed: orders come from the products themselves.
 */
export type ProcessVersion = VisualVersion & {
  /** The business's optional customer details, set when the version is loaded for a turn. */
  customerOptional?: string[];
  /** The business's active delivery and payment, set when the version is loaded for a turn (null: none configured). */
  fulfillment?: import("@/lib/fulfillment/model").FulfillmentConfig | null };
