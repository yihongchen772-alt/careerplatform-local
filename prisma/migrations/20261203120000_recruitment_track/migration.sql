-- AlterTable
ALTER TABLE "Application" ADD COLUMN "recruitmentType" TEXT;
ALTER TABLE "JobLead" ADD COLUMN "recruitmentType" TEXT;

-- CreateIndex
CREATE INDEX "Application_userId_recruitmentType_idx" ON "Application"("userId", "recruitmentType");
CREATE INDEX "JobLead_userId_recruitmentType_idx" ON "JobLead"("userId", "recruitmentType");
CREATE INDEX "Position_userId_recruitmentType_idx" ON "Position"("userId", "recruitmentType");

-- Backfill Position.recruitmentType where null (idempotent, never overwrites explicit values)
UPDATE "Position"
SET "recruitmentType" = CASE
  WHEN "title" LIKE '%实习%'
    OR "title" LIKE '%见习%'
    OR LOWER("title") LIKE '%internship%'
    OR LOWER("title") LIKE '% intern'
    OR LOWER("title") LIKE '% intern %'
    OR LOWER("title") LIKE '% intern)%'
    OR LOWER("title") LIKE '% intern）%'
    OR LOWER("title") LIKE '%-intern%'
    OR LOWER("title") LIKE '%_intern%'
    OR LOWER("title") LIKE 'intern %'
    OR LOWER("title") LIKE '%co-op%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%shixiseng.com%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%/intern%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%internship%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%type=intern%'
    OR COALESCE("source", '') LIKE '%实习%'
  THEN '实习'
  WHEN "title" LIKE '%春招%'
    OR "title" LIKE '%春季校招%'
    OR "title" LIKE '%春季校园招聘%'
    OR "title" LIKE '%春季补录%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%spring-campus%'
  THEN '春招'
  WHEN ("title" LIKE '%社招%' OR "title" LIKE '%社会招聘%')
    AND "title" NOT LIKE '%校招%'
    AND "title" NOT LIKE '%秋招%'
    AND "title" NOT LIKE '%应届%'
  THEN '社招'
  ELSE '秋招'
END
WHERE "recruitmentType" IS NULL OR TRIM("recruitmentType") = '';

-- Backfill Application.recruitmentType: first inherit from linked Position when set
UPDATE "Application"
SET "recruitmentType" = (
  SELECT CASE
    WHEN p."recruitmentType" = '校招' THEN '秋招'
    WHEN p."recruitmentType" IN ('秋招', '实习', '春招', '社招') THEN p."recruitmentType"
    ELSE NULL
  END
  FROM "Position" p
  WHERE p."id" = "Application"."positionId"
)
WHERE ("recruitmentType" IS NULL OR TRIM("recruitmentType") = '')
  AND "positionId" IS NOT NULL;

-- Backfill remaining Application rows from title / URL / source
UPDATE "Application"
SET "recruitmentType" = CASE
  WHEN "title" LIKE '%实习%'
    OR "title" LIKE '%见习%'
    OR LOWER("title") LIKE '%internship%'
    OR LOWER("title") LIKE '% intern'
    OR LOWER("title") LIKE '% intern %'
    OR LOWER("title") LIKE '% intern)%'
    OR LOWER("title") LIKE '% intern）%'
    OR LOWER("title") LIKE '%-intern%'
    OR LOWER("title") LIKE '%_intern%'
    OR LOWER("title") LIKE 'intern %'
    OR LOWER("title") LIKE '%co-op%'
    OR LOWER(COALESCE("applyUrl", '')) LIKE '%shixiseng.com%'
    OR LOWER(COALESCE("applyUrl", '')) LIKE '%/intern%'
    OR LOWER(COALESCE("applyUrl", '')) LIKE '%internship%'
    OR LOWER(COALESCE("applyUrl", '')) LIKE '%type=intern%'
    OR LOWER(COALESCE("jdSnapshotUrl", '')) LIKE '%/intern%'
    OR COALESCE("source", '') LIKE '%实习%'
  THEN '实习'
  WHEN "title" LIKE '%春招%'
    OR "title" LIKE '%春季校招%'
    OR "title" LIKE '%春季校园招聘%'
    OR "title" LIKE '%春季补录%'
  THEN '春招'
  WHEN ("title" LIKE '%社招%' OR "title" LIKE '%社会招聘%')
    AND "title" NOT LIKE '%校招%'
    AND "title" NOT LIKE '%秋招%'
    AND "title" NOT LIKE '%应届%'
  THEN '社招'
  ELSE '秋招'
END
WHERE "recruitmentType" IS NULL OR TRIM("recruitmentType") = '';

-- Backfill JobLead.recruitmentType where null
UPDATE "JobLead"
SET "recruitmentType" = CASE
  WHEN "title" LIKE '%实习%'
    OR "title" LIKE '%见习%'
    OR LOWER("title") LIKE '%internship%'
    OR LOWER("title") LIKE '% intern'
    OR LOWER("title") LIKE '% intern %'
    OR LOWER("title") LIKE '% intern)%'
    OR LOWER("title") LIKE '% intern）%'
    OR LOWER("title") LIKE '%-intern%'
    OR LOWER("title") LIKE '%_intern%'
    OR LOWER("title") LIKE 'intern %'
    OR LOWER("title") LIKE '%co-op%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%shixiseng.com%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%/intern%'
    OR LOWER(COALESCE("jdUrl", '')) LIKE '%internship%'
    OR COALESCE("source", '') LIKE '%实习%'
    OR COALESCE("batch", '') LIKE '%实习%'
  THEN '实习'
  WHEN "title" LIKE '%春招%'
    OR "title" LIKE '%春季校招%'
    OR "title" LIKE '%春季校园招聘%'
    OR "title" LIKE '%春季补录%'
    OR COALESCE("batch", '') LIKE '%春招%'
  THEN '春招'
  WHEN ("title" LIKE '%社招%' OR "title" LIKE '%社会招聘%')
    AND "title" NOT LIKE '%校招%'
    AND "title" NOT LIKE '%秋招%'
    AND "title" NOT LIKE '%应届%'
  THEN '社招'
  ELSE '秋招'
END
WHERE "recruitmentType" IS NULL OR TRIM("recruitmentType") = '';
