import { type IdParams, requireUser, route } from "@/lib/http";
import { revokeMcpToken } from "@/services/auth";

export const DELETE = route(async (request, { params }: IdParams) => {
  await revokeMcpToken((await requireUser(request)).id, (await params).id);
  return { ok: true };
});
