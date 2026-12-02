import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { fetchPaymentProofImage, type PaymentProof } from "../api/paymentProofs";
import type { Reservation } from "../api/reservations";
import { createTransferDepositLink, type TransferDepositLink } from "../api/transferDeposits";
import { usePaymentProofMutations, usePaymentProofs } from "../hooks/usePaymentProofs";
import { useSession } from "../state/session";
import { formatMoney } from "../utils/currency";
import { formatHotelDateTime } from "../utils/date";

const PAYABLE_STATUSES = new Set(["pending", "deposit_paid"]);

type Props = {
  reservation: Reservation;
  canSend: boolean;
  canViewProofs: boolean;
  canReviewProofs: boolean;
};

// Deposit by bank transfer: reception sends a signed link from its own
// WhatsApp, the guest transfers to the hotel's alias/CBU and uploads the
// receipt, and reception approves it here (approval records the payment).
export function ReservationTransferDepositPanel({ reservation, canSend, canViewProofs, canReviewProofs }: Props) {
  const { t, i18n } = useTranslation("reservations");
  const { session } = useSession();
  const locale = i18n.language === "en" ? "en-US" : "es-AR";
  const [link, setLink] = useState<TransferDepositLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [reviewError, setReviewError] = useState<string | null>(null);

  const proofsQuery = usePaymentProofs(reservation.id, canViewProofs);
  const { approveMutation, rejectMutation } = usePaymentProofMutations(reservation.id);
  const prepare = useMutation({
    mutationFn: () => createTransferDepositLink(reservation.id, session),
    onSuccess: (result) => {
      setLink(result);
      setCopied(false);
    }
  });

  const pendingProofs = (proofsQuery.data ?? []).filter((proof) => proof.status === "pending");
  const payable = PAYABLE_STATUSES.has(reservation.status) && Number(reservation.balance_due ?? 0) > 0;
  if (!payable && pendingProofs.length === 0) return null;

  const currency = reservation.currency_code ?? "ARS";
  const pendingDeposit = Number(reservation.deposit_amount ?? 0) - Number(reservation.amount_paid ?? 0);
  const due = pendingDeposit > 0 ? Math.min(pendingDeposit, Number(reservation.balance_due ?? 0)) : Number(reservation.balance_due ?? 0);

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const openProof = async (proof: PaymentProof) => {
    // Open the tab inside the click so mobile browsers do not block it.
    const tab = window.open("", "_blank");
    try {
      const blob = await fetchPaymentProofImage(proof.id, session);
      const url = URL.createObjectURL(blob);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch {
      tab?.close();
      setReviewError(t("drawer.transferDeposit.proofOpenFailed"));
    }
  };

  const review = async (action: () => Promise<unknown>) => {
    setReviewError(null);
    try {
      await action();
      setRejectingId(null);
      setRejectReason("");
    } catch (cause) {
      setReviewError(cause instanceof ApiError ? cause.message : t("drawer.transferDeposit.reviewFailed"));
    }
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-3" data-testid="reservation-transfer-deposit">
      <p className="text-xs uppercase tracking-wide text-slate-500">{t("drawer.transferDeposit.title")}</p>
      {payable ? (
        <p className="mt-1 text-sm text-slate-800">
          {pendingDeposit > 0 ? t("drawer.transferDeposit.depositDue") : t("drawer.transferDeposit.balanceDue")}{" "}
          <span className="font-semibold tabular-nums">{formatMoney(due, currency, locale)}</span>
        </p>
      ) : null}

      {pendingProofs.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {pendingProofs.map((proof) => (
            <li key={proof.id} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2" data-testid={`transfer-proof-${proof.id}`}>
              <p className="text-sm font-semibold text-amber-900">
                {t("drawer.transferDeposit.proofPending", { amount: formatMoney(proof.amount, proof.currency, locale) })}
              </p>
              <p className="text-xs text-amber-800">{formatHotelDateTime(proof.created_at, null, locale)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void openProof(proof)}
                  className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  {t("drawer.transferDeposit.viewProof")}
                </button>
                {canReviewProofs ? (
                  <>
                    <button
                      type="button"
                      disabled={approveMutation.isPending}
                      onClick={() => void review(() => approveMutation.mutateAsync(proof.id))}
                      className="min-h-9 rounded-md bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                    >
                      {t("drawer.transferDeposit.approve")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectingId(rejectingId === proof.id ? null : proof.id)}
                      className="min-h-9 rounded-md border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-50"
                    >
                      {t("drawer.transferDeposit.reject")}
                    </button>
                  </>
                ) : null}
              </div>
              {rejectingId === proof.id ? (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="min-w-0 flex-1 text-xs text-slate-600">
                    {t("drawer.transferDeposit.rejectReason")}
                    <input
                      value={rejectReason}
                      onChange={(event) => setRejectReason(event.target.value)}
                      maxLength={300}
                      className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5 text-sm"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={rejectMutation.isPending || rejectReason.trim().length < 3}
                    onClick={() => void review(() => rejectMutation.mutateAsync({ proofId: proof.id, reason: rejectReason.trim() }))}
                    className="min-h-9 rounded-md bg-rose-700 px-3 py-1 text-xs font-semibold text-white disabled:opacity-60"
                  >
                    {t("drawer.transferDeposit.confirmReject")}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {reviewError ? (
        <p className="mt-2 text-xs text-rose-700" role="alert">{reviewError}</p>
      ) : null}

      {payable && canSend ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => prepare.mutate()}
              disabled={prepare.isPending}
              className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid="transfer-deposit-prepare"
            >
              {prepare.isPending
                ? t("drawer.transferDeposit.preparing")
                : link
                  ? t("drawer.transferDeposit.prepareAgain")
                  : t("drawer.transferDeposit.prepare")}
            </button>
            {link?.whatsapp_url ? (
              <a
                href={link.whatsapp_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center rounded-md bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
                data-testid="transfer-deposit-whatsapp"
              >
                {t("drawer.transferDeposit.openWhatsapp")}
              </a>
            ) : null}
            {link ? (
              <button
                type="button"
                onClick={() => void copy()}
                className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {copied ? t("drawer.transferDeposit.copied") : t("drawer.transferDeposit.copy")}
              </button>
            ) : null}
          </div>
          {link && !link.whatsapp_url ? (
            <p className="text-pretty text-xs text-amber-800">{t("drawer.transferDeposit.noPhone")}</p>
          ) : null}
          {prepare.isError ? (
            <p className="text-pretty text-xs text-rose-700" role="alert">
              {prepare.error instanceof ApiError ? prepare.error.message : t("drawer.transferDeposit.failed")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
