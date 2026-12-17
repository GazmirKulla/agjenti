import OpenAI, { type ClientOptions } from "openai";
import { meteredFetch } from "./usage";

/** The SDK's timeout and abort errors, so callers can tell a timeout apart without importing the SDK. */
export { APIConnectionTimeoutError, APIUserAbortError } from "openai";

/** The only OpenAI client the app uses: identical to the SDK, plus per-business usage metering. */
export default class MeteredOpenAI extends OpenAI {
  constructor(options?: ClientOptions) {
    super({ ...options, fetch: meteredFetch(options?.fetch ?? fetch) });
  }
}
