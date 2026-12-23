import type { LanguageModel } from "ai";
import { AppError } from "@/lib/errors";
import { db } from "@/lib/db";
import { type GenieEvent, runTurn, type TurnResult } from "@/agent/genie";
import { geminiModel } from "@/agent/llm";
import { connectMcp } from "@/agent/mcp";
import { handleMcp } from "@/mcp/server";
import { type State, stateSchema } from "@/agent/state";
import type { Prisma, User } from "@/generated/prisma/client";
import { createMcpToken } from "./auth";
import { usualOrder } from "./memory";

/** Serverless hosts have no local port to call, so there the same /mcp handler runs in-process: same protocol, token and rules. */
const inProcess: typeof fetch = (url, init) => handleMcp(new Request(url, init));
const mcpFetch = () => (process.env.VERCEL ? inProcess : undefined);

const TURN_TOKEN_TTL_MS = 10 * 60_000;

async function findConversation(user: User, id?: string) {
  if (!id) return db.conversation.create({ data: { userId: user.id } });
  const c = await db.conversation.findFirst({ where: { id, userId: user.id } });
  if (!c) throw new AppError("NOT_FOUND", "No such conversation.", "Start a new chat.");
  return c;
}

export type ChatEvent = GenieEvent | { t: "start"; conversationId: string } | { t: "done"; messageId: string; text: string; lang: State["lang"]; awaiting: "confirm" | "second" | "overage" | null; outcome: TurnResult["outcome"]; usage: TurnResult["usage"] };
type Options = { conversationId?: string; text: string; confidence?: number; model?: () => LanguageModel; fetchImpl?: typeof fetch };

export async function* chat(user: User, o: Options): AsyncGenerator<ChatEvent> {
  const conversation = await findConversation(user, o.conversationId);
  yield { t: "start", conversationId: conversation.id };
  const recent = await db.message.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "desc" }, take: 6 });
  await db.message.create({ data: { conversationId: conversation.id, role: "user", content: o.text } });

  const usual = await usualOrder(user);
  // A short-lived token for this turn, so Genie is authenticated exactly like any other MCP client.
  const token = await createMcpToken(user.id, "Genie turn", "genie", TURN_TOKEN_TTL_MS);
  const mcp = await connectMcp(token.token, o.fetchImpl ?? mcpFetch());
  const cards: Record<string, unknown> = {};
  try {
    const turn = runTurn({
      user, text: o.text, confidence: o.confidence,
      history: recent.reverse().map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
      state: stateSchema.parse(conversation.state), mcp: mcp.call, model: o.model ?? geminiModel,
      usual: async () => usual?.items ?? [],
      hints: usual ? `Usual order: ${usual.items.map((x) => `${x.quantity} x ${x.name} [${x.dishId}]`).join("; ")} from ${usual.restaurant}.` : "",
    });
    let next = await turn.next();
    while (!next.done) {
      const e = next.value;
      if (e.t === "preview") cards.preview = { ...e.preview, second: e.second };
      if (e.t === "order") cards.order = e.order;
      yield e;
      next = await turn.next();
    }
    const r = next.value;
    const message = await db.message.create({ data: {
      conversationId: conversation.id, role: "assistant", content: r.text,
      meta: { traces: r.traces, usage: r.usage, outcome: r.outcome, asked: r.asked, ...cards } as unknown as Prisma.InputJsonValue,
    } });
    await db.conversation.update({ where: { id: conversation.id }, data: { state: r.state } });
    yield { t: "done", messageId: message.id, text: r.text, lang: r.state.lang, outcome: r.outcome, usage: r.usage, awaiting: r.state.pending ? (r.state.pending.second ? "second" : "confirm") : r.state.overage ? "overage" : null };
  } finally {
    await mcp.close().catch(() => {});
    await db.mcpToken.deleteMany({ where: { id: token.id } });
  }
}

export async function latestConversation(user: User) {
  const c = await db.conversation.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: "desc" }, include: { messages: { orderBy: { createdAt: "desc" }, take: 40 } } });
  if (!c) return null;
  const s = stateSchema.parse(c.state);
  return { id: c.id, awaiting: s.pending ? (s.pending.second ? "second" : "confirm") : s.overage ? "overage" : null, messages: c.messages.reverse().map((m) => ({ id: m.id, role: m.role, content: m.content, meta: m.meta })) };
}
