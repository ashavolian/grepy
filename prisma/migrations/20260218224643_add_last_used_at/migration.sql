-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Agent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "engine" TEXT NOT NULL DEFAULT 'nanocoder',
    "branchName" TEXT NOT NULL,
    "worktreePath" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IDLE',
    "userId" TEXT NOT NULL,
    "repoId" TEXT,
    "prNumber" INTEGER,
    "prUrl" TEXT,
    "prMerged" BOOLEAN NOT NULL DEFAULT false,
    "deploymentUrl" TEXT,
    "mcpConfig" TEXT,
    "enginePort" INTEGER,
    "engineSessionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "lastUsedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Agent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Agent_repoId_fkey" FOREIGN KEY ("repoId") REFERENCES "Repo" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Agent" ("branchName", "createdAt", "deploymentUrl", "engine", "enginePort", "engineSessionId", "id", "mcpConfig", "name", "prMerged", "prNumber", "prUrl", "repoId", "status", "updatedAt", "userId", "worktreePath") SELECT "branchName", "createdAt", "deploymentUrl", "engine", "enginePort", "engineSessionId", "id", "mcpConfig", "name", "prMerged", "prNumber", "prUrl", "repoId", "status", "updatedAt", "userId", "worktreePath" FROM "Agent";
DROP TABLE "Agent";
ALTER TABLE "new_Agent" RENAME TO "Agent";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
