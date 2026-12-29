CREATE TABLE "KlaviyoTemplateCache" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "templates" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KlaviyoTemplateCache_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KlaviyoTemplateCache_shop_key" ON "KlaviyoTemplateCache"("shop");
