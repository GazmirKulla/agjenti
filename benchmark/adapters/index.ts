import { attentionAdapter } from "./attention";
import type { Subsystem } from "@/lib/benchmark/taxonomy";
import type { Adapter } from "./types";
import { assistantAdapter } from "./assistant";
import { catalogAdapter } from "./catalog";
import { customerAdapter } from "./customer";
import { bareCustomerAdapter } from "./bare-customer";
import { discoveryAdapter } from "./discovery";
import { knowledgeAdapter } from "./knowledge";
import { learningAdapter } from "./learning";
import { workflowAdapter } from "./workflow";

type AnyAdapter = Adapter<never, never>;
/** The adapters the runner can drive; a subsystem without one is reported NOT_SUPPORTED. */
const adapters: Partial<Record<Subsystem, AnyAdapter>> = {
  attention: attentionAdapter as unknown as AnyAdapter,
  customer: customerAdapter as unknown as AnyAdapter,
  assistant: assistantAdapter as unknown as AnyAdapter,
  knowledge: knowledgeAdapter as unknown as AnyAdapter,
  discovery: discoveryAdapter as unknown as AnyAdapter,
  workflow: workflowAdapter as unknown as AnyAdapter,
  learning: learningAdapter as unknown as AnyAdapter,
  catalog: catalogAdapter as unknown as AnyAdapter,
};
/** Research arms (AIB_ARM): "bare" replaces the Customer Agent with the underlying model and a minimal prompt (arm A). */
const bareArm: Partial<Record<Subsystem, AnyAdapter>> = { customer: bareCustomerAdapter as unknown as AnyAdapter };
export function adapterFor(subsystem: Subsystem): Adapter<unknown, unknown> | undefined {
  if (process.env.AIB_ARM === "bare") return bareArm[subsystem] as Adapter<unknown, unknown> | undefined;
  return adapters[subsystem] as Adapter<unknown, unknown> | undefined;
}
export function supportedSubsystems(): Subsystem[] { return Object.keys(adapters) as Subsystem[]; }
