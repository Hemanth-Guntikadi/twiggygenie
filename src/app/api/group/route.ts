import { requireUser, route } from "@/lib/http";
import { createGroup } from "@/services/group";

export const POST = route(async (request) => createGroup(await requireUser(request)));
