ALTER TABLE "Settings" ADD COLUMN "commercialInvoiceCountries" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "Settings" ADD COLUMN "commercialInvoiceExcludedCountries" TEXT NOT NULL DEFAULT '[]';
