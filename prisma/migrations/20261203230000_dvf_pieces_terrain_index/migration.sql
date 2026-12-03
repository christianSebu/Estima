-- AlterTable
ALTER TABLE "DvfTransactionCache" ADD COLUMN     "landSurface" DOUBLE PRECISION,
ADD COLUMN     "rooms" INTEGER;

-- CreateIndex
CREATE INDEX "DvfTransactionCache_propertyType_latitude_longitude_transac_idx" ON "DvfTransactionCache"("propertyType", "latitude", "longitude", "transactionDate");

