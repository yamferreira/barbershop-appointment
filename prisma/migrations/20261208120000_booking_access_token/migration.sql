-- Link privado do agendamento: credencial para ver e cancelar sem conta.
--
-- Aditiva e anulável: os agendamentos que já existem ficam com NULL (sem
-- backfill) e o código que está no ar não lê nem grava esta coluna, então
-- ela pode ser aplicada antes do deploy. O índice único não conflita com os
-- NULLs (o Postgres trata cada NULL como distinto).

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN "accessToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Booking_accessToken_key" ON "Booking"("accessToken");
