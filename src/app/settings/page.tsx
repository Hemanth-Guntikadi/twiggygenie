import { redirect } from "next/navigation";
import { Settings } from "@/components/settings";
import { currentUser } from "@/lib/http";
import { publicUser } from "@/services/auth";

export const dynamic = "force-dynamic";
export default async function SettingsPage() {
  const user = await currentUser();
  if (!user) redirect("/");
  return <Settings user={publicUser(user)} />;
}
