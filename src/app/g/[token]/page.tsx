import { GroupOrder } from "@/components/group-order";

export const metadata = { title: "Join the order · Twiggy", referrer: "no-referrer" as const };
export default async function GroupPage({ params }: { params: Promise<{ token: string }> }) {
  return <GroupOrder token={(await params).token} />;
}
