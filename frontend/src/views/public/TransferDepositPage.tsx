import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError } from "../../api/client";
import {
  getPublicTransferDeposit,
  uploadPublicTransferProof,
  type PublicTransferDeposit
} from "../../api/transferDeposits";
import { Seo } from "../../components/Seo";
import { formatMoney } from "../../utils/currency";

// Guest page reached from the WhatsApp link: hotel account, exact amount and
// receipt upload. The signed token travels in the URL fragment (#t=...).
const readToken = () => new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t") ?? "";

const shortDate = (iso: string) => {
  const [, month, day] = iso.split("-");
  return `${day}/${month}`;
};

const PASS_THROUGH_TYPES = new Set(["image/jpeg", "image/png"]);
const MAX_DIRECT_BYTES = 4 * 1024 * 1024;

const readAsBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// Phone photos can be large or HEIC: re-encode them as a 1600px JPEG.
// Small JPEG/PNG screenshots (the usual bank receipt) go as they are.
async function receiptToBase64(file: File): Promise<string> {
  if (PASS_THROUGH_TYPES.has(file.type) && file.size <= MAX_DIRECT_BYTES) return readAsBase64(file);
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return readAsBase64(blob ?? file);
  } catch {
    return readAsBase64(file);
  }
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-xs text-slate-500">{label}</p>
        <p className="break-all font-mono text-base font-semibold text-slate-900">{value}</p>
      </div>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false)
          );
        }}
        className="min-h-10 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
        aria-label={`Copiar ${label}`}
      >
        {copied ? "Copiado" : "Copiar"}
      </button>
    </div>
  );
}

const proofStatusLabel: Record<PublicTransferDeposit["proofs"][number]["status"], string> = {
  pending: "En revisión por el hotel",
  approved: "Aprobado",
  rejected: "No se pudo validar: escribile al hotel"
};

export function TransferDepositPage() {
  const [token] = useState(readToken);
  const queryClient = useQueryClient();
  const queryKey = ["public-transfer-deposit", token];
  const query = useQuery({
    queryKey,
    queryFn: () => getPublicTransferDeposit(token),
    enabled: token.length > 0,
    retry: false
  });
  const [file, setFile] = useState<File | null>(null);
  // null = not edited yet, so the field shows the amount due.
  const [amount, setAmount] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Remounts the file input after a send, so it no longer shows the sent file.
  const [fileInputKey, setFileInputKey] = useState(0);

  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Elegí la foto o captura del comprobante.");
      const value = Number(amount ?? query.data?.amount_due);
      if (!Number.isFinite(value) || value <= 0) throw new Error("Revisá el monto que transferiste.");
      return uploadPublicTransferProof(token, {
        amount: value,
        image_base64: await receiptToBase64(file),
        original_filename: file.name
      });
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
      setSent(true);
      setFile(null);
      setFileInputKey((key) => key + 1);
    }
  });

  const data = query.data;
  const money = (value: number | string) => formatMoney(value, data?.currency ?? "ARS");
  const paidInFull = data && !data.can_pay && data.proofs.some((proof) => proof.status === "approved") && Number(data.amount_due) <= 0;

  return (
    <main className="min-h-dvh bg-slate-50 px-4 py-8">
      <Seo title="Seña por transferencia" description="Datos para transferir la seña de tu reserva." noindex />
      <div className="mx-auto w-full max-w-md space-y-4">
        {!token || query.isError ? (
          <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-100">
            <h1 className="text-balance text-xl font-semibold text-slate-900">Este link no está disponible</h1>
            <p className="mt-2 text-pretty text-sm text-slate-600">
              {query.error instanceof ApiError && query.error.message
                ? `${query.error.message.replace(/\.+$/, "")}. `
                : ""}
              Escribile al hotel por WhatsApp y te mandan uno nuevo.
            </p>
          </section>
        ) : query.isLoading || !data ? (
          <section className="space-y-3 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-100" aria-busy="true">
            <div className="h-4 w-1/3 rounded bg-slate-100" />
            <div className="h-7 w-3/4 rounded bg-slate-100" />
            <div className="h-24 rounded bg-slate-100" />
          </section>
        ) : (
          <>
            <header className="px-1">
              <p className="text-sm font-semibold text-brand-700">{data.hotel_name}</p>
              <h1 className="mt-1 text-balance text-2xl font-semibold text-slate-900">
                {data.guest_first_name ? `Hola ${data.guest_first_name}, ` : ""}
                {data.is_deposit ? "confirmá tu reserva con la seña" : "pagá el saldo de tu reserva"}
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Del {shortDate(data.check_in_date)} al {shortDate(data.check_out_date)}
              </p>
            </header>

            {paidInFull ? (
              <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-emerald-200">
                <p className="text-balance text-lg font-semibold text-emerald-900">Tu reserva está paga. ¡Te esperamos!</p>
              </section>
            ) : !data.can_pay ? (
              <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-100">
                <p className="text-pretty text-sm text-slate-700">
                  Esta reserva ya no tiene pagos pendientes por transferencia. Si tenés dudas, escribile al hotel.
                </p>
              </section>
            ) : (
              <>
                <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-100">
                  <p className="text-sm text-slate-600">{data.is_deposit ? "Seña a transferir" : "Saldo a transferir"}</p>
                  <p className="mt-1 text-3xl font-semibold tabular-nums text-slate-900">{money(data.amount_due)}</p>
                  <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                    {data.account?.alias ? <CopyRow label="Alias" value={data.account.alias} /> : null}
                    {data.account?.cbu ? <CopyRow label="CBU / CVU" value={data.account.cbu} /> : null}
                    {data.account?.holder ? (
                      <div className="py-2">
                        <p className="text-xs text-slate-500">Titular</p>
                        <p className="text-sm font-semibold text-slate-900">{data.account.holder}</p>
                      </div>
                    ) : null}
                    {data.account?.bank ? (
                      <div className="py-2">
                        <p className="text-xs text-slate-500">Banco o billetera</p>
                        <p className="text-sm font-semibold text-slate-900">{data.account.bank}</p>
                      </div>
                    ) : null}
                  </div>
                </section>

                <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-100">
                  <h2 className="text-base font-semibold text-slate-900">Subí el comprobante</h2>
                  <p className="mt-1 text-pretty text-sm text-slate-600">
                    Transferí desde tu banco o billetera y subí la captura. El hotel lo revisa y te confirma la reserva.
                  </p>
                  <form
                    className="mt-4 space-y-3"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setSent(false);
                      upload.mutate();
                    }}
                  >
                    <label className="block text-sm font-medium text-slate-700">
                      Monto que transferiste
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        value={amount ?? String(Number(data.amount_due))}
                        onChange={(event) => setAmount(event.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base tabular-nums"
                      />
                    </label>
                    <label className="block text-sm font-medium text-slate-700">
                      Foto o captura del comprobante
                      <input
                        key={fileInputKey}
                        type="file"
                        accept="image/*"
                        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                        className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:min-h-10 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:text-sm file:font-semibold"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={upload.isPending || !file}
                      className="min-h-12 w-full rounded-lg bg-brand-600 px-4 text-base font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {upload.isPending ? "Enviando…" : "Enviar comprobante"}
                    </button>
                    {upload.isError ? (
                      <p className="text-pretty text-sm text-rose-700" role="alert">
                        {upload.error instanceof Error ? upload.error.message : "No se pudo enviar. Probá de nuevo."}
                      </p>
                    ) : null}
                    {sent ? (
                      <p className="text-pretty text-sm font-medium text-emerald-800" role="status">
                        ¡Listo! Recibimos tu comprobante. El hotel lo revisa y te confirma la reserva.
                      </p>
                    ) : null}
                  </form>
                </section>
              </>
            )}

            {data.proofs.length > 0 ? (
              <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-100">
                <h2 className="text-base font-semibold text-slate-900">Comprobantes enviados</h2>
                <ul className="mt-2 divide-y divide-slate-100">
                  {data.proofs.map((proof) => (
                    <li key={proof.created_at} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <span className="tabular-nums text-slate-900">{money(proof.amount)}</span>
                      <span className="text-right text-slate-600">{proofStatusLabel[proof.status]}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
