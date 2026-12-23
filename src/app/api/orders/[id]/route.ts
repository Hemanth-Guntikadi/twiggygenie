import { type IdParams, requireUser, route } from "@/lib/http";
import { trackOrder } from "@/services/orders";

export const GET = route(async (request, { params }: IdParams) => trackOrder(await requireUser(request), (await params).id));
