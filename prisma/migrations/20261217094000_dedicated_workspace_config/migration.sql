BEGIN;

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('opted_in', 'trialing', 'active');

-- AlterTable
ALTER TABLE "WorkspacePseudo" DROP CONSTRAINT IF EXISTS "WorkspacePseudo_plan_check";
ALTER TABLE "WorkspacePseudo" ADD COLUMN "status" "SubscriptionStatus" NOT NULL DEFAULT 'opted_in';

-- CreateTable
CREATE TABLE "DedicatedWorkspace" (
    "id" TEXT NOT NULL,
    "workspacePseudoId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "displayName" VARCHAR(100) NOT NULL,
    "tagline" VARCHAR(240),
    "themeColor" VARCHAR(7) NOT NULL DEFAULT '#0f1f3d',
    "layoutStyle" VARCHAR(24) NOT NULL DEFAULT 'split',
    "enabledModules" TEXT[] DEFAULT ARRAY['inventory', 'tasks', 'team']::TEXT[],
    "landingModule" VARCHAR(32) NOT NULL DEFAULT 'inventory',
    "announcement" VARCHAR(280),
    "showMetrics" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DedicatedWorkspace_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DedicatedWorkspace_themeColor_check" CHECK ("themeColor" ~ '^#[0-9a-fA-F]{6}$'),
    CONSTRAINT "DedicatedWorkspace_layoutStyle_check" CHECK ("layoutStyle" IN ('split', 'cards', 'compact'))
);

-- CreateTable
CREATE TABLE "DedicatedWorkspaceEmployee" (
    "workspaceId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "workspaceRole" VARCHAR(40) NOT NULL DEFAULT 'operator',
    "canEdit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DedicatedWorkspaceEmployee_pkey" PRIMARY KEY ("workspaceId", "employeeId")
);

-- CreateIndex
CREATE UNIQUE INDEX "DedicatedWorkspace_workspacePseudoId_key" ON "DedicatedWorkspace"("workspacePseudoId");

-- CreateIndex
CREATE UNIQUE INDEX "DedicatedWorkspace_businessId_key" ON "DedicatedWorkspace"("businessId");

-- CreateIndex
CREATE INDEX "DedicatedWorkspaceEmployee_businessId_employeeId_idx" ON "DedicatedWorkspaceEmployee"("businessId", "employeeId");

-- AddForeignKey
ALTER TABLE "DedicatedWorkspace" ADD CONSTRAINT "DedicatedWorkspace_workspacePseudoId_fkey" FOREIGN KEY ("workspacePseudoId") REFERENCES "WorkspacePseudo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DedicatedWorkspace" ADD CONSTRAINT "DedicatedWorkspace_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DedicatedWorkspaceEmployee" ADD CONSTRAINT "DedicatedWorkspaceEmployee_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "DedicatedWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DedicatedWorkspaceEmployee" ADD CONSTRAINT "DedicatedWorkspaceEmployee_businessId_employeeId_fkey" FOREIGN KEY ("businessId", "employeeId") REFERENCES "BusinessEmployee"("businessId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
