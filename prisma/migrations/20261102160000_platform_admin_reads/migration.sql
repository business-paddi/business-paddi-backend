CREATE TABLE "PlatformAdminGrant" (
  "userId" TEXT NOT NULL,
  "grantedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMPTZ(3),
  "reason" VARCHAR(500) NOT NULL,
  CONSTRAINT "PlatformAdminGrant_pkey" PRIMARY KEY ("userId"),
  CONSTRAINT "PlatformAdminGrant_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "PlatformAdminGrant_reason_check" CHECK (length(trim("reason")) > 0)
);

-- Every grant/revocation is recorded, including ordinary direct SQL writes.
CREATE FUNCTION audit_platform_admin_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Revoke platform admin grants instead of deleting them';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."userId" IS DISTINCT FROM OLD."userId" THEN
    RAISE EXCEPTION 'Platform admin grant identity cannot change';
  END IF;
  INSERT INTO "AuditEvent" ("eventId", "eventType", "category", "outcome", "severity", "userId", "reason", "metadata")
  VALUES (gen_random_uuid()::text,
    CASE WHEN NEW."revokedAt" IS NULL THEN 'security.platform_admin.granted' ELSE 'security.platform_admin.revoked' END,
    'security', 'success', 'warning',
    NULLIF(current_setting('business_paddi.actor_id', true), ''), NEW."reason",
    jsonb_build_object('subjectUserId', NEW."userId", 'operator', NULLIF(current_setting('business_paddi.operator', true), '')));
  RETURN NEW;
END;
$$;
CREATE TRIGGER platform_admin_grant_audit BEFORE INSERT OR UPDATE OR DELETE ON "PlatformAdminGrant"
FOR EACH ROW EXECUTE FUNCTION audit_platform_admin_grant();

CREATE INDEX "User_createdAt_id_idx" ON "User" ("createdAt" DESC, "id" DESC);
CREATE INDEX "Business_createdAt_id_idx" ON "Business" ("createdAt" DESC, "id" DESC);
CREATE INDEX "AuditEvent_createdAt_eventId_idx" ON "AuditEvent" ("createdAt" DESC, "eventId" DESC);
