-- CreateTable
CREATE TABLE "api_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "hint" VARCHAR(20) NOT NULL,
    "scopes" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "last_used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "api_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "api_tokens_token_hash_key" ON "api_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "api_tokens_user_id_created_at_idx" ON "api_tokens"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "api_tokens_revoked_by_idx" ON "api_tokens"("revoked_by");

-- AddForeignKey
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invariants: a revocation names who did it; a token ends after it starts.
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_version_positive" CHECK ("version" > 0);
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_revoked_together" CHECK (("revoked_at" IS NULL) = ("revoked_by" IS NULL));
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_expires_after_created" CHECK ("expires_at" > "created_at");
CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "api_tokens" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();

-- Tokens start with the Super Admin only.
INSERT INTO "role_permissions" ("role_id", "permission")
SELECT r."id", 'api_tokens.manage' FROM "roles" r WHERE r."code" = 'super_admin'
ON CONFLICT DO NOTHING;
