-- AlterTable: add subagent columns to Agent
ALTER TABLE "Agent" ADD COLUMN "parentAgentId" TEXT;
ALTER TABLE "Agent" ADD COLUMN "subagentType" TEXT;
