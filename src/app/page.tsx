import { AuthForm } from "@/components/auth-form";
import { Genie } from "@/components/genie";
import { currentUser } from "@/lib/http";
import { publicUser } from "@/services/auth";

export const dynamic = "force-dynamic";
export default async function Home() {
  const user = await currentUser();
  return user ? <Genie user={publicUser(user)} /> : <AuthForm />;
}
