import { config } from "dotenv";
import { join } from "path";
import { PrismaClient } from "./generated/index.js";
import { PrismaPg } from "@prisma/adapter-pg";
// quite env injection
config({ quiet: true });

// Load .env from root (apps/)
config({ path: join(process.cwd(), ".env") });

const prismaClientSingleton = () => {
  const poolMax = Number(process.env.PG_POOL_MAX);
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL!,
    ...(poolMax > 0 ? { max: poolMax } : {}),
  });

  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
};

declare const globalThis: {
  prismaGlobal: ReturnType<typeof prismaClientSingleton>;
} & typeof global;

const prisma = globalThis.prismaGlobal ?? prismaClientSingleton();

export { prisma };

if (process.env.NODE_ENV !== "production") {
  globalThis.prismaGlobal = prisma;
}

export * from "./generated/index.js";
