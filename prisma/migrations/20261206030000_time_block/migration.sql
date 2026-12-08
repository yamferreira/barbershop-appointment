-- Bloqueio de faixa de horário dentro do dia (almoço, por exemplo), em
-- /admin/bloqueios.
--
-- Migração só aditiva: uma tabela nova, vazia. Nenhuma tabela existente muda,
-- e o código anterior a esta migração não lê esta tabela, então aplicar ANTES
-- do deploy não altera nada no ar (e é a ordem certa: o código novo lê esta
-- tabela dentro da transação de agendamento).
--
-- Minutos desde a meia-noite de São Paulo, como em "BusinessHours":
-- 720 = 12:00, 780 = 13:00. O fim é exclusivo. Os CHECKs ficam aqui porque o
-- Prisma não os expressa no schema.

-- CreateTable
CREATE TABLE "TimeBlock" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "date" DATE,
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "validFrom" DATE,
    "validUntil" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "barberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TimeBlock_pkey" PRIMARY KEY ("id"),

    -- Faixa dentro do dia, com o fim depois do início.
    CONSTRAINT "TimeBlock_range_check"
        CHECK ("startMinute" >= 0 AND "endMinute" <= 1440 AND "startMinute" < "endMinute"),

    -- Mesma granularidade dos inícios de agendamento.
    CONSTRAINT "TimeBlock_five_minutes_check"
        CHECK ("startMinute" % 5 = 0 AND "endMinute" % 5 = 0),

    -- Dias da semana de 0 (domingo) a 6 (sábado).
    CONSTRAINT "TimeBlock_weekdays_check"
        CHECK ("weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]),

    -- Exatamente um tipo: avulso (data, sem dias da semana) ou repetido (dias
    -- da semana, sem data). A coluna de lista fica nula como o Prisma a cria,
    -- e o "não nulo" vem aqui: lista nula não passa em nenhum dos dois ramos.
    CONSTRAINT "TimeBlock_kind_check"
        CHECK (
            "weekdays" IS NOT NULL AND (
                ("date" IS NOT NULL AND cardinality("weekdays") = 0) OR
                ("date" IS NULL AND cardinality("weekdays") > 0)
            )
        ),

    -- Validade só no repetido; o avulso já é um dia só.
    CONSTRAINT "TimeBlock_validity_kind_check"
        CHECK ("date" IS NULL OR ("validFrom" IS NULL AND "validUntil" IS NULL)),

    -- Data inicial não depois da final, quando as duas existem.
    CONSTRAINT "TimeBlock_validity_order_check"
        CHECK ("validFrom" IS NULL OR "validUntil" IS NULL OR "validFrom" <= "validUntil")
);

-- CreateIndex
CREATE INDEX "TimeBlock_barberId_idx" ON "TimeBlock"("barberId");

-- AddForeignKey
-- Barbeiro removido leva os bloqueios dele, como em "BlockedDate".
ALTER TABLE "TimeBlock" ADD CONSTRAINT "TimeBlock_barberId_fkey" FOREIGN KEY ("barberId") REFERENCES "Barber"("id") ON DELETE CASCADE ON UPDATE CASCADE;
