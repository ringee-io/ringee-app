ALTER TABLE "DemoRequest"
  ADD COLUMN "landingPath" TEXT,
  ADD COLUMN "acquisitionChannel" TEXT;

CREATE INDEX "DemoRequest_accountCreatedAt_id_idx"
  ON "DemoRequest"("accountCreatedAt", "id");
