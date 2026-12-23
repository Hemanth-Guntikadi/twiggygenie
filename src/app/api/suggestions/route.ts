import { requireUser, route } from "@/lib/http";
import { suggestions } from "@/services/memory";

export const dynamic = "force-dynamic";
export const GET = route(async (request) => suggestions(await requireUser(request)));
