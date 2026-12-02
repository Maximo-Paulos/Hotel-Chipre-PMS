import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError } from "../../api/client";
import {
  answerPublicReconfirmation,
  getPublicReconfirmation,
  type PublicReconfirmation,
  type ReconfirmationResponse
} from "../../api/reservations";
import { Seo } from "../../components/Seo";

// Guest-facing page opened from the reconfirmation WhatsApp link
// (/reconfirmar#t=<token>). No login: the signed token is the credential and
// lives in the fragment, so it never reaches server or proxy logs.
const readToken = () => {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t")?.trim() ?? "";
};

// "2026-12-05" -> "vie 05/12", read as a calendar day (no timezone shift).
const formatDay = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  const weekday = new Intl.DateTimeFormat("es-AR", { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day))
  );
  return `${weekday} ${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}`;
};

const CHOICES: { value: ReconfirmationResponse; label: string; hint: string }[] = [
  { value: "arriving", label: "Llego", hint: "Mantengo mi reserva." },
  { value: "change_requested", label: "Necesito cambiar la fecha", hint: "El hotel te escribe para ver otras fechas." },
  { value: "cancel_requested", label: "Cancelo", hint: "Liberás la habitación para otra persona." }
];

const closedMessage = (status: PublicReconfirmation["status"]) => {
  switch (status) {
    case "cancelled":
      return "Esta reserva está cancelada. Si querés volver a reservar, escribile al hotel.";
    case "checked_out":
      return "Esta estadía ya terminó. ¡Gracias por elegirnos!";
    case "pre_check_in":
    case "partial_checkin":
    case "checked_in":
      return "Ya hiciste el check-in. ¡Que disfrutes la estadía!";
    default:
      return "Esta reserva ya no admite respuestas. Si necesitás algo, escribile al hotel.";
  }
};

const answerSummary = (data: PublicReconfirmation) => {
  switch (data.response) {
    case "arriving":
      return data.arrival_time_hint
        ? `Listo, le avisamos al hotel que llegás a las ${data.arrival_time_hint}.`
        : "Listo, le avisamos al hotel que llegás.";
    case "change_requested":
      return "Le pedimos al hotel cambiar la fecha. Te van a escribir para coordinar.";
    case "cancel_requested":
      return "Le avisamos al hotel que querés cancelar. Te confirman la cancelación según la política de tu reserva.";
    default:
      return null;
  }
};

const submitLabel: Record<ReconfirmationResponse, string> = {
  arriving: "Confirmar que llego",
  change_requested: "Pedir cambio de fecha",
  cancel_requested: "Pedir la cancelación"
};

export function ReconfirmationPage() {
  const [token] = useState(readToken);
  const queryClient = useQueryClient();
  const queryKey = ["public-reconfirmation", token];
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<ReconfirmationResponse | null>(null);
  const [arrivalTime, setArrivalTime] = useState("");
  const [note, setNote] = useState("");

  const query = useQuery({
    queryKey,
    queryFn: () => getPublicReconfirmation(token),
    enabled: token.length > 0,
    retry: false,
    refetchOnWindowFocus: false
  });

  const answer = useMutation({
    mutationFn: (response: ReconfirmationResponse) =>
      answerPublicReconfirmation(token, {
        response,
        arrival_time: response === "arriving" && arrivalTime ? arrivalTime : undefined,
        note: response !== "arriving" && note.trim() ? note.trim() : undefined
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
      setEditing(false);
      setChoice(null);
    }
  });

  const data = query.data;
  const summary = data ? answerSummary(data) : null;
  const showForm = Boolean(data?.can_respond && (!data.response || editing));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (choice) answer.mutate(choice);
  };

  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-8 sm:py-12">
      <Seo title="Confirmá tu llegada" description="Confirmá, cambiá o cancelá tu reserva." noindex />
      <div className="mx-auto w-full max-w-md rounded-2xl bg-white p-6 shadow-lg ring-1 ring-slate-100 sm:p-8">
        {!token ? (
          <Message title="Este link no es válido">
            Pedile al hotel un link nuevo por WhatsApp.
          </Message>
        ) : query.isLoading ? (
          <div className="space-y-3" aria-busy="true" aria-label="Cargando tu reserva">
            <div className="h-4 w-32 rounded bg-slate-100" />
            <div className="h-7 w-3/4 rounded bg-slate-100" />
            <div className="h-16 rounded-xl bg-slate-100" />
          </div>
        ) : query.isError || !data ? (
          <Message title="No pudimos abrir tu reserva">
            {query.error instanceof ApiError && query.error.status === 404
              ? `${query.error.message}. Pedile al hotel un link nuevo por WhatsApp.`
              : "Revisá tu conexión y volvé a intentar."}
          </Message>
        ) : (
          <>
            <p className="text-sm font-semibold text-brand-700">{data.hotel_name}</p>
            <h1 className="mt-1 text-balance text-2xl font-semibold text-slate-900">
              {data.guest_first_name ? `Hola ${data.guest_first_name}, ¿confirmás tu llegada?` : "¿Confirmás tu llegada?"}
            </h1>
            <dl className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Llegada</dt>
                <dd className="font-semibold tabular-nums text-slate-900">{formatDay(data.check_in_date)}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Salida</dt>
                <dd className="font-semibold tabular-nums text-slate-900">{formatDay(data.check_out_date)}</dd>
              </div>
            </dl>

            {!data.can_respond ? (
              <p className="mt-6 text-pretty text-sm text-slate-700" role="status">{closedMessage(data.status)}</p>
            ) : null}

            {data.can_respond && summary && !editing ? (
              <div className="mt-6 space-y-3" role="status">
                <p className="text-pretty rounded-xl border border-slate-200 p-4 text-sm text-slate-800">{summary}</p>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(true);
                    setChoice(null);
                    answer.reset();
                  }}
                  className="text-sm font-semibold text-brand-700 underline underline-offset-2"
                >
                  Cambiar mi respuesta
                </button>
              </div>
            ) : null}

            {showForm ? (
              <form onSubmit={submit} className="mt-6 space-y-4">
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-medium text-slate-700">Elegí una opción</legend>
                  {CHOICES.map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 ${
                        choice === option.value ? "border-brand-600 ring-1 ring-brand-600" : "border-slate-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="reconfirmation"
                        value={option.value}
                        checked={choice === option.value}
                        onChange={() => setChoice(option.value)}
                        className="mt-1 size-4 accent-brand-600"
                      />
                      <span>
                        <span className="block text-base font-semibold text-slate-900">{option.label}</span>
                        <span className="block text-pretty text-sm text-slate-600">{option.hint}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>

                {choice === "arriving" ? (
                  <label className="block text-sm font-medium text-slate-700">
                    ¿A qué hora llegás? <span className="font-normal text-slate-500">(opcional)</span>
                    <input
                      type="time"
                      value={arrivalTime}
                      onChange={(event) => setArrivalTime(event.target.value)}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base tabular-nums"
                    />
                  </label>
                ) : null}

                {choice === "change_requested" || choice === "cancel_requested" ? (
                  <label className="block text-sm font-medium text-slate-700">
                    {choice === "change_requested" ? "¿Qué fechas te sirven?" : "¿Querés contarnos por qué?"}{" "}
                    <span className="font-normal text-slate-500">(opcional)</span>
                    <textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      maxLength={300}
                      rows={3}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
                    />
                  </label>
                ) : null}

                {choice === "cancel_requested" ? (
                  <p className="text-pretty text-sm text-slate-600">
                    El hotel te confirma la cancelación según la política de tu reserva.
                  </p>
                ) : null}

                {choice ? (
                  <button
                    type="submit"
                    disabled={answer.isPending}
                    className="w-full rounded-lg bg-brand-600 px-4 py-3 text-base font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                  >
                    {answer.isPending ? "Enviando…" : submitLabel[choice]}
                  </button>
                ) : null}

                {answer.isError ? (
                  <p className="text-sm text-rose-700" role="alert">
                    {answer.error instanceof ApiError ? answer.error.message : "No pudimos enviar tu respuesta. Probá de nuevo."}
                  </p>
                ) : null}

                {editing ? (
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="w-full text-sm font-semibold text-slate-600"
                  >
                    Dejar la respuesta como estaba
                  </button>
                ) : null}
              </form>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}

function Message({ title, children }: { title: string; children: string }) {
  return (
    <div role="status">
      <h1 className="text-balance text-xl font-semibold text-slate-900">{title}</h1>
      <p className="mt-2 text-pretty text-sm text-slate-600">{children}</p>
    </div>
  );
}
