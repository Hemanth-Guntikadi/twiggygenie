import { createGoogle } from "@ai-sdk/google";
import { APICallError, type LanguageModel, type ModelMessage, streamText, type ToolSet } from "ai";
import { config } from "@/lib/config";

let google: ReturnType<typeof createGoogle> | undefined;
export function geminiModel(): LanguageModel {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is not set");
  return (google ??= createGoogle({ apiKey: process.env.GEMINI_API_KEY }))(config.geminiModel);
}

export class QuotaError extends Error {}
export type Usage = { input: number; output: number; calls: number; retryWaitMs: number };
export type StepEvent = { type: "text"; delta: string } | { type: "reset" } | { type: "busy"; seconds: number };
export type StepResult = { text: string; calls: { id: string; name: string; input: Record<string, unknown> }[]; messages: ModelMessage[] };

const MAX_ATTEMPTS = 4;
const MAX_WAIT_MS = 40_000;
const STEP_TIMEOUT_MS = 45_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Google sends the delay as RetryInfo in the body ("retryDelay": "23s"); a Retry-After header is honoured too. */
export function retryDelayMs(e: unknown, attempt: number): number | null {
  if (!APICallError.isInstance(e)) return e instanceof Error && /timeout|aborted|fetch failed|ECONNRESET/i.test(`${e.name} ${e.message}`) ? 1000 * 2 ** attempt : null;
  if (e.statusCode !== 429 && !(e.statusCode && e.statusCode >= 500)) return null;
  const inBody = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(e.responseBody ?? "")?.[1];
  const header = Number(e.responseHeaders?.["retry-after"]);
  const base = inBody ? Number(inBody) * 1000 : header > 0 ? header * 1000 : 1000 * 2 ** attempt;
  return base + Math.random() * 1000;
}
const isDailyQuota = (e: unknown) => APICallError.isInstance(e) && e.statusCode === 429 && /PerDay/i.test(e.responseBody ?? "");

/**
 * One model step. Only the model call is retried here: tools run outside, after a step has fully succeeded,
 * so a retry can never repeat a tool call that already changed something.
 */
export async function* llmStep(o: { model: LanguageModel; instructions: string; messages: ModelMessage[]; tools: ToolSet; usage: Usage }): AsyncGenerator<StepEvent, StepResult> {
  for (let attempt = 0; ; attempt++) {
    let text = "";
    try {
      o.usage.calls++;
      let failure: unknown;
      const result = streamText({
        model: o.model, instructions: o.instructions, messages: o.messages, tools: o.tools, maxRetries: 0, temperature: 0.2,
        abortSignal: AbortSignal.timeout(STEP_TIMEOUT_MS), onError: () => {},
        providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
      });
      const calls: StepResult["calls"] = [];
      for await (const part of result.fullStream) {
        if (part.type === "text-delta") { text += part.text; yield { type: "text", delta: part.text }; }
        else if (part.type === "tool-call") calls.push({ id: part.toolCallId, name: part.toolName, input: (part.input ?? {}) as Record<string, unknown> });
        else if (part.type === "error") { failure = part.error; break; }
        else if (part.type === "abort") { failure = new Error("timeout"); break; }
      }
      if (failure) throw failure;
      const usage = await result.usage;
      o.usage.input += usage.inputTokens ?? 0;
      o.usage.output += usage.outputTokens ?? 0;
      return { text, calls, messages: await result.responseMessages };
    } catch (e) {
      if (text) yield { type: "reset" };
      const wait = isDailyQuota(e) ? null : retryDelayMs(e, attempt);
      if (wait === null || wait > MAX_WAIT_MS || attempt + 1 >= MAX_ATTEMPTS) {
        if (APICallError.isInstance(e) && e.statusCode === 429) throw new QuotaError(e.message);
        throw e;
      }
      yield { type: "busy", seconds: Math.ceil(wait / 1000) };
      o.usage.retryWaitMs += wait;
      await sleep(wait);
    }
  }
}
