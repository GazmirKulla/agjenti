/**
 * Where in an Assistant request an error was thrown ("search", "storage", …), so an interruption the code did not
 * expect is recorded with its step and can be found without the server log. The innermost step that saw the error
 * names it; the error itself passes through unchanged.
 */
const stages = new WeakMap<object, string>();

export async function atStage<T>(stage: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error && typeof error === "object" && !stages.has(error)) stages.set(error, stage);
    throw error;
  }
}

export function stageOf(error: unknown): string | undefined {
  return error && typeof error === "object" ? stages.get(error) : undefined;
}
