ALTER TABLE "cskh_tickets" ADD COLUMN IF NOT EXISTS "routingStage" TEXT;
ALTER TABLE "cskh_tickets" ADD COLUMN IF NOT EXISTS "routingBasis" TEXT;
ALTER TABLE "cskh_tickets" ADD COLUMN IF NOT EXISTS "routingReason" TEXT;
CREATE INDEX IF NOT EXISTS "cskh_tickets_assignedHubCode_idx" ON "cskh_tickets"("assignedHubCode");
