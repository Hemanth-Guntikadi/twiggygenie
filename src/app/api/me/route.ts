import { body, requireUser, route } from "@/lib/http";
import { profileSchema, publicUser, updateProfile } from "@/services/auth";

export const GET = route(async (request) => ({ user: publicUser(await requireUser(request)) }));
export const PATCH = route(async (request) => ({ user: publicUser(await updateProfile(await requireUser(request), await body(request, profileSchema))) }));
