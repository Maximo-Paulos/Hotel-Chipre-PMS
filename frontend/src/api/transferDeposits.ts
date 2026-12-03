import { apiFetch, type SessionLike } from "./client";

export type TransferDepositLink = {
  url: string;
  message: string;
  whatsapp_url: string | null;
  amount: number | string;
  currency: string;
};

export const createTransferDepositLink = (reservationId: number, session?: SessionLike) =>
  apiFetch<TransferDepositLink>(`/api/reservations/${reservationId}/transfer-deposit-link`, { method: "POST", session });

// Guest-facing (no login): the signed token in the link is the credential.
export type PublicTransferDeposit = {
  hotel_name: string;
  guest_first_name: string | null;
  check_in_date: string;
  check_out_date: string;
  currency: string;
  amount_due: number | string;
  is_deposit: boolean;
  can_pay: boolean;
  account: { alias: string | null; cbu: string | null; holder: string | null; bank: string | null } | null;
  proofs: Array<{ amount: number | string; status: "pending" | "approved" | "rejected"; created_at: string }>;
};

export const getPublicTransferDeposit = (token: string) =>
  apiFetch<PublicTransferDeposit>(`/api/public/transfer-deposits/${encodeURIComponent(token)}`, { method: "GET" });

export const uploadPublicTransferProof = (
  token: string,
  payload: { amount: number; image_base64: string; original_filename?: string | null }
) =>
  apiFetch<PublicTransferDeposit>(`/api/public/transfer-deposits/${encodeURIComponent(token)}/proof`, {
    method: "POST",
    data: payload
  });
