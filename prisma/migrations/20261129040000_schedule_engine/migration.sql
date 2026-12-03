-- Horário de funcionamento configurável em /admin/horarios.
--
-- Migração só aditiva: duas tabelas novas, já com os valores que o código
-- usava fixos até aqui (segunda a sábado das 9:00 às 20:00, domingo fechado).
-- Nenhuma tabela existente muda, e o código anterior a esta migração não lê
-- estas tabelas, então aplicar antes do deploy não altera nada no ar.
--
-- Horários em minutos desde a meia-noite de São Paulo: 540 = 9:00,
-- 1200 = 20:00. Os CHECKs ficam aqui porque o Prisma não os expressa no schema.

-- CreateTable
CREATE TABLE "BusinessHours" (
    "weekday"     SMALLINT     NOT NULL,
    "isOpen"      BOOLEAN      NOT NULL,
    "openMinute"  INTEGER      NOT NULL,
    "closeMinute" INTEGER      NOT NULL,
    "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessHours_pkey" PRIMARY KEY ("weekday"),
    CONSTRAINT "BusinessHours_weekday_check" CHECK ("weekday" BETWEEN 0 AND 6),
    CONSTRAINT "BusinessHours_range_check"
        CHECK ("openMinute" >= 0 AND "closeMinute" <= 1440 AND "openMinute" < "closeMinute"),
    CONSTRAINT "BusinessHours_quarter_check"
        CHECK ("openMinute" % 15 = 0 AND "closeMinute" % 15 = 0)
);

-- CreateTable
CREATE TABLE "ScheduleSettings" (
    "id"               SMALLINT     NOT NULL DEFAULT 1,
    "slotStepMinutes"  INTEGER      NOT NULL DEFAULT 30,
    "smartGrouping"    BOOLEAN      NOT NULL DEFAULT true,
    "minNoticeMinutes" INTEGER      NOT NULL DEFAULT 30,
    "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ScheduleSettings_singleton_check" CHECK ("id" = 1),
    CONSTRAINT "ScheduleSettings_step_check" CHECK ("slotStepMinutes" IN (15, 30, 60)),
    CONSTRAINT "ScheduleSettings_notice_check" CHECK ("minNoticeMinutes" IN (0, 30, 60, 120))
);

-- Valores padrão: os mesmos que o código usava fixos.
INSERT INTO "BusinessHours" ("weekday", "isOpen", "openMinute", "closeMinute") VALUES
    (0, false, 540, 1200),
    (1, true,  540, 1200),
    (2, true,  540, 1200),
    (3, true,  540, 1200),
    (4, true,  540, 1200),
    (5, true,  540, 1200),
    (6, true,  540, 1200);

-- Grade 30, agrupamento ligado e antecedência 30, pelos DEFAULTs da tabela.
INSERT INTO "ScheduleSettings" ("id") VALUES (1);
