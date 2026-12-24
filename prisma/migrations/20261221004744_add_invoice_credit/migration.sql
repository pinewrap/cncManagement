-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "creditAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
ADD COLUMN     "creditLabel" TEXT;
