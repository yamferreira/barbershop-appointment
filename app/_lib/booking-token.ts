import "server-only"

import { randomBytes } from "crypto"
import { BOOKING_TOKEN_BYTES } from "./booking-link"

/**
 * Token do link privado do agendamento: 32 bytes do gerador criptográfico do
 * Node, em base64url (43 caracteres, seguros em URL). A unicidade é garantida
 * pelo índice único `Booking_accessToken_key`; com 256 bits, uma colisão não
 * acontece na prática.
 */
export const generateBookingAccessToken = () =>
  randomBytes(BOOKING_TOKEN_BYTES).toString("base64url")
