-- CreateTable
CREATE TABLE "cms_pages" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "nav_label" TEXT,
    "nav_order" INTEGER NOT NULL DEFAULT 0,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "seo_title" TEXT,
    "meta_description" TEXT,
    "og_image_url" TEXT,
    "canonical_url" TEXT,
    "blocks" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "cms_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cms_page_revisions" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "cms_page_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cms_pages_slug_key" ON "cms_pages"("slug");

-- CreateIndex
CREATE INDEX "cms_pages_published_nav_order_idx" ON "cms_pages"("published", "nav_order");

-- CreateIndex
CREATE UNIQUE INDEX "cms_page_revisions_page_id_version_key" ON "cms_page_revisions"("page_id", "version");

-- AddForeignKey
ALTER TABLE "cms_page_revisions" ADD CONSTRAINT "cms_page_revisions_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "cms_pages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Invariants the application also enforces.
ALTER TABLE "cms_pages"
  ADD CONSTRAINT "cms_pages_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "cms_pages_version_positive" CHECK ("version" > 0);
ALTER TABLE "cms_page_revisions"
  ADD CONSTRAINT "cms_page_revisions_version_positive" CHECK ("version" > 0);

CREATE TRIGGER no_hard_delete BEFORE DELETE OR TRUNCATE ON "cms_pages" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
CREATE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "cms_page_revisions" FOR EACH STATEMENT EXECUTE FUNCTION reject_change();
