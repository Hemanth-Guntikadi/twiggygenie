import { type IdParams, requireUser, route } from "@/lib/http";
import { cancelOrder } from "@/services/orders";

export const POST = route(async (request, { params }: IdParams) => cancelOrder(await requireUser(request), (await params).id));
