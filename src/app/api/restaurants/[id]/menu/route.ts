import { type IdParams, requireUser, route } from "@/lib/http";
import { getMenu } from "@/services/catalog";

export const GET = route(async (request, { params }: IdParams) => getMenu(await requireUser(request), (await params).id));
