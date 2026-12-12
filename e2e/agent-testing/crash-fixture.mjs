// Started by functional.test.mjs, which kills it: a runner that never reaches its own cleanup.
import { provision } from './environment.mjs';
import { startStack } from './stack.mjs';
const run = provision();
await startStack(run, { model: async () => ({}) });
console.log(JSON.stringify({ testRunId: run.testRunId, directory: run.directory }));
setInterval(() => {}, 1000);
