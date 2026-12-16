ALTER TABLE "cskh_tickets" ADD COLUMN IF NOT EXISTS "customerUserId" TEXT;
ALTER TABLE "cskh_tickets" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
CREATE INDEX IF NOT EXISTS "cskh_tickets_customerUserId_idx" ON "cskh_tickets"("customerUserId");
CREATE UNIQUE INDEX IF NOT EXISTS "cskh_tickets_idempotencyKey_key" ON "cskh_tickets"("idempotencyKey");
