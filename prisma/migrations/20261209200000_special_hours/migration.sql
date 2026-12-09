-- Horário especial por data (véspera de feriado, dezembro estendido, um
-- domingo aberto), em /admin/horarios.
--
-- Migração só aditiva: uma tabela nova, vazia. Nenhuma tabela existente muda,
-- e o código anterior a esta migração não lê esta tabela, então aplicar ANTES
-- do deploy não altera nada no ar (e é a ordem certa: o código novo lê esta
-- tabela dentro da transação de agendamento).
--
-- Datas são dias de São Paulo (DATE), inclusivas nas duas pontas. Minutos
-- desde a meia-noite de São Paulo, como em "BusinessHours": 540 = 9:00,
-- 1320 = 22:00; o fechamento é exclusivo. Os CHECKs ficam aqui porque o
-- Prisma não os expressa no schema.

-- CreateTable
CREATE TABLE "SpecialHours" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "openMinute" INTEGER,
    "closeMinute" INTEGER,
    "barberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpecialHours_pkey" PRIMARY KEY ("id"),

    -- Período em ordem: o último dia não vem antes do primeiro.
    CONSTRAINT "SpecialHours_period_check"
        CHECK ("endDate" >= "startDate"),

    -- Exatamente um tipo: fechado (sem horário) ou aberto (abertura e
    -- fechamento dentro do dia, a abertura antes do fechamento).
    CONSTRAINT "SpecialHours_kind_check"
        CHECK (
            ("closed" AND "openMinute" IS NULL AND "closeMinute" IS NULL) OR
            (NOT "closed" AND "openMinute" IS NOT NULL AND "closeMinute" IS NOT NULL
                AND "openMinute" >= 0 AND "openMinute" < "closeMinute"
                AND "closeMinute" <= 1440)
        ),

    -- Mesma granularidade dos inícios de agendamento. Nulo (fechado) passa:
    -- o CHECK só recusa o que dá falso.
    CONSTRAINT "SpecialHours_five_minutes_check"
        CHECK ("openMinute" % 5 = 0 AND "closeMinute" % 5 = 0)
);

-- CreateIndex
-- A tela do cliente lê só os que ainda não terminaram ("endDate" >= hoje).
CREATE INDEX "SpecialHours_endDate_idx" ON "SpecialHours"("endDate");

-- CreateIndex
CREATE INDEX "SpecialHours_barberId_idx" ON "SpecialHours"("barberId");

-- AddForeignKey
-- Barbeiro removido leva os horários especiais dele, como em "BlockedDate".
ALTER TABLE "SpecialHours" ADD CONSTRAINT "SpecialHours_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "Barber"("id") ON DELETE CASCADE ON UPDATE CASCADE;
