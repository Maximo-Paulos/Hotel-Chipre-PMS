import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ApiError } from "../api/client";
import { createReconfirmationLink, type ReconfirmationLink, type Reservation } from "../api/reservations";
import { useSession } from "../state/session";
import { formatHotelDateTime } from "../utils/date";

const OPEN_STATUSES = new Set(["pending", "deposit_paid", "fully_paid"]);

type Props = {
  reservation: Reservation;
  canSend: boolean;
};

// Staff side of the pre-arrival reconfirmation: prepare the signed guest link,
// send it through the receptionist's own WhatsApp (wa.me) and read the answer.
// Change and cancel answers are requests: reception acts on them with the
// existing date-change / cancel flows, so the cancellation policy still applies.
export function ReservationReconfirmationPanel({ reservation, canSend }: Props) {
  const { t, i18n } = useTranslation("reservations");
  const { session } = useSession();
  const queryClient = useQueryClient();
  const [link, setLink] = useState<ReconfirmationLink | null>(null);
  const [copied, setCopied] = useState(false);

  const prepare = useMutation({
    mutationFn: () => createReconfirmationLink(reservation.id, session),
    onSuccess: (result) => {
      setLink(result);
      setCopied(false);
      void queryClient.invalidateQueries({ queryKey: ["reservation", session.hotelId, reservation.id] });
    }
  });

  if (!OPEN_STATUSES.has(reservation.status)) return null;

  const locale = i18n.language === "en" ? "en-US" : "es-AR";
  const when = (value?: string | null) => formatHotelDateTime(value, null, locale);
  const response = reservation.reconfirmation_response;
  const tone =
    response === "arriving"
      ? "border-emerald-200 bg-emerald-50/60"
      : response === "change_requested"
        ? "border-amber-200 bg-amber-50/60"
        : response === "cancel_requested"
          ? "border-rose-200 bg-rose-50/60"
          : "border-slate-200 bg-slate-50";

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className={`rounded-lg border p-3 ${tone}`} data-testid="reservation-reconfirmation">
      <p className="text-xs uppercase tracking-wide text-slate-500">{t("drawer.reconfirmation.title")}</p>

      <div className="mt-1 space-y-1 text-sm text-slate-800" role="status">
        {response === "arriving" ? (
          <p className="font-semibold text-emerald-900">
            {reservation.arrival_time_hint
              ? t("drawer.reconfirmation.arrivingAt", { time: reservation.arrival_time_hint })
              : t("drawer.reconfirmation.arriving")}
          </p>
        ) : response === "change_requested" ? (
          <p className="font-semibold text-amber-900">{t("drawer.reconfirmation.changeRequested")}</p>
        ) : response === "cancel_requested" ? (
          <p className="font-semibold text-rose-900">{t("drawer.reconfirmation.cancelRequested")}</p>
        ) : reservation.reconfirmation_sent_at ? (
          <p>{t("drawer.reconfirmation.sentNoAnswer", { date: when(reservation.reconfirmation_sent_at) })}</p>
        ) : (
          <p className="text-slate-600">{t("drawer.reconfirmation.notSent")}</p>
        )}
        {response && reservation.reconfirmation_responded_at ? (
          <p className="text-xs text-slate-500">
            {t("drawer.reconfirmation.answeredAt", { date: when(reservation.reconfirmation_responded_at) })}
          </p>
        ) : null}
        {response && reservation.reconfirmation_note ? (
          <p className="text-pretty text-xs text-slate-700">
            {t("drawer.reconfirmation.note", { note: reservation.reconfirmation_note })}
          </p>
        ) : null}
      </div>

      {canSend ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => prepare.mutate()}
              disabled={prepare.isPending}
              className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
              data-testid="reconfirmation-prepare"
            >
              {prepare.isPending
                ? t("drawer.reconfirmation.preparing")
                : link || reservation.reconfirmation_sent_at
                  ? t("drawer.reconfirmation.prepareAgain")
                  : t("drawer.reconfirmation.prepare")}
            </button>
            {link?.whatsapp_url ? (
              <a
                href={link.whatsapp_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-9 items-center rounded-md bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700"
                data-testid="reconfirmation-whatsapp"
              >
                {t("drawer.reconfirmation.openWhatsapp")}
              </a>
            ) : null}
            {link ? (
              <button
                type="button"
                onClick={() => void copy()}
                className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {copied ? t("drawer.reconfirmation.copied") : t("drawer.reconfirmation.copy")}
              </button>
            ) : null}
          </div>
          {link && !link.whatsapp_url ? (
            <p className="text-pretty text-xs text-amber-800">{t("drawer.reconfirmation.noPhone")}</p>
          ) : null}
          {prepare.isError ? (
            <p className="text-xs text-rose-700" role="alert">
              {prepare.error instanceof ApiError ? prepare.error.message : t("drawer.reconfirmation.failed")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
