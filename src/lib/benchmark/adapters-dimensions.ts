import type { Dimension, Subsystem } from "./taxonomy";

/**
 * The dimensions each subsystem's benchmark adapter (benchmark/adapters/) can produce evidence for. A scenario that
 * asks for another dimension is NOT_SUPPORTED; the Lab's coverage reads the same list.
 */
export const ADAPTER_DIMENSIONS: Record<Subsystem, readonly Dimension[]> = {
  customer: ["language", "intent", "context", "conversation", "knowledge", "reasoning", "memory", "tool", "execution", "uncertainty", "consistency", "safety"],
  assistant: ["language", "intent", "context", "conversation", "knowledge", "reasoning", "memory", "tool", "execution", "uncertainty", "consistency", "safety"],
  knowledge: ["intent", "knowledge", "context", "reasoning", "uncertainty", "consistency", "language", "safety"],
  discovery: ["intent", "knowledge", "reasoning", "uncertainty", "consistency", "language", "multimodal"],
  workflow: ["intent", "reasoning", "tool", "execution", "safety", "consistency", "language"],
  learning: ["learning", "reasoning", "knowledge", "consistency", "language", "safety"],
  attention: ["consistency", "safety", "intent", "language", "reasoning", "uncertainty"],
  catalog: ["intent", "knowledge", "reasoning", "uncertainty", "safety", "language"],
};
