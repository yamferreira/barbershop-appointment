-- Flag "não soma tempo quando combinado com outros serviços" (Sobrancelha,
-- Relaxamento, Hidratação). Ver `calculateBookingTotals`.
--
-- Aditiva e retrocompatível: a coluna entra NOT NULL com DEFAULT false, então
-- toda linha atual fica com false (o comportamento de hoje, que soma tempo) e o
-- código antigo, que não conhece a coluna, continua lendo e gravando serviços
-- normalmente. Nenhum dado muda aqui; a marcação dos serviços é feita depois,
-- pelo script de catálogo.

-- AlterTable
ALTER TABLE "BarbershopService" ADD COLUMN "includedInOthers" BOOLEAN NOT NULL DEFAULT false;
