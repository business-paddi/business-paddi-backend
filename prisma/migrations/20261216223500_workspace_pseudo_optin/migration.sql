BEGIN;

-- CreateTable
CREATE TABLE "WorkspacePseudo" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessId" TEXT,
    "pseudo" VARCHAR(63) NOT NULL,
    "planKey" "ReferralPlan" NOT NULL,
    "billingMode" "ReferralBillingMode" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "WorkspacePseudo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkspacePseudo_pseudo_format_check" CHECK (
        "pseudo" ~ '^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$'
        AND "pseudo" NOT LIKE '%--%'
    ),
    CONSTRAINT "WorkspacePseudo_plan_check" CHECK ("planKey" <> 'efficient')
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePseudo_userId_key" ON "WorkspacePseudo"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePseudo_businessId_key" ON "WorkspacePseudo"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspacePseudo_pseudo_key" ON "WorkspacePseudo"("pseudo");

-- CreateIndex
CREATE INDEX "WorkspacePseudo_createdAt_id_idx" ON "WorkspacePseudo"("createdAt" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "WorkspacePseudo" ADD CONSTRAINT "WorkspacePseudo_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspacePseudo" ADD CONSTRAINT "WorkspacePseudo_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
