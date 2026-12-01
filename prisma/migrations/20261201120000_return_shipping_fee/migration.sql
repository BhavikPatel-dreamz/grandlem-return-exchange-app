-- AlterTable
ALTER TABLE "Settings" ADD COLUMN "returnFeeType" TEXT NOT NULL DEFAULT 'none',
ADD COLUMN "returnFeeValue" DOUBLE PRECISION NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ReturnRequest" ADD COLUMN "returnFeeAmount" DOUBLE PRECISION;
