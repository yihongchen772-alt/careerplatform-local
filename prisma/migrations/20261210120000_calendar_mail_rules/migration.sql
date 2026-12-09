-- 邮件识别记录：每封邮件读完后对日历做了什么（写进投递 / 单独日程 / 改期 / 跳过的原因）
ALTER TABLE "PersonalTask" ADD COLUMN "mailOutcome" TEXT;

-- 用户自己定的邮件识别规则：发件人 / 主题包含某词 → 忽略，或只记待办不自动进日历
ALTER TABLE "User" ADD COLUMN "mailRules" JSONB;
