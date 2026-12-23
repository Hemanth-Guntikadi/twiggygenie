import "dotenv/config";
import { db } from "@/lib/db";
import { seed } from "@/services/seed";

console.log("Seeded:", await seed(db));
await db.$disconnect();
