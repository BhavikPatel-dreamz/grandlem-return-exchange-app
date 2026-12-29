import { PrismaClient } from "@prisma/client";

function normalizeDatabaseUrl() {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) return;

  // The app runs through a pooled Neon connection in development/serverless.
  // Allow the parallel Shopify loader requests to use a small shared pool.
  const url = new URL(rawUrl);
  if (!url.searchParams.has("connection_limit")) url.searchParams.set("connection_limit", "5");
  if (!url.searchParams.has("pool_timeout")) url.searchParams.set("pool_timeout", "30");
  process.env.DATABASE_URL = url.toString();
}

normalizeDatabaseUrl();

declare global {
  // eslint-disable-next-line no-var
  var prismaGlobal: PrismaClient;
}

if (process.env.NODE_ENV !== "production") {
  if (!global.prismaGlobal) {
    global.prismaGlobal = new PrismaClient();
  }
}

const prisma = global.prismaGlobal ?? new PrismaClient();

export default prisma;
