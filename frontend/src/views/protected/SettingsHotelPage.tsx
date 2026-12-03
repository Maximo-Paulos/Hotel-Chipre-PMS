import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { getHotelConfig, updateHotelConfig, type FxRoundingPolicy, type HotelConfig } from "../../api/config";
import { createFxSnapshot, getFxRates, type FxSnapshotResult } from "../../api/fxRates";
import {
  createRoomCategory,
  updateRoomCategory,
  createRoom,
  updateRoom,
  deleteRoom,
  type RoomDeleteBlockedDetail,
  type RoomDeleteBlockingReservation,
  type RoomCategory,
  type AllocationPriorityChannelGroup,
  type RoomStatus
} from "../../api/rooms";
import { listCompanyOptions, type CompanyOption } from "../../api/companies";
import { moveReservationRoom } from "../../api/reservations";
import { useSession } from "../../state/session";
import { ApiError, hasValidSession } from "../../api/client";
import { useTimezones } from "../../hooks/useTimezones";
import { useCountries } from "../../hooks/useCountries";
import { useRooms } from "../../hooks/useRooms";
import { refreshAfterMutation, refreshRoomState } from "../../api/queryInvalidation";
import { usePaymentSurcharges, usePaymentSurchargeMutations } from "../../hooks/usePaymentSurcharges";
import { type PaymentSurchargeType } from "../../api/paymentSurcharges";
import { useEffectivePermissions } from "../../hooks/usePermissions";
import { useGuardedMutation } from "../../hooks/useGuardedMutation";
import { useCollaborativeResource } from "../../hooks/useCollaborativeResource";
import { moveBlockedReason, requiredMovePermission } from "../../utils/roomMove";
import { DepositPolicyRulesEditor } from "../../components/DepositPolicyRulesEditor";

import { TaxPoliciesCard } from "./TaxPoliciesCard";
import { LocalBusinessClockCard } from "./LocalBusinessClockCard";

const roomStatuses: RoomStatus[] = ["available", "occupied", "maintenance", "blocked", "cleaning"];
const allocationChannelGroups: Array<{ value: AllocationPriorityChannelGroup; label: string }> = [
  { value: "direct", label: "Venta directa" },
  { value: "ota", label: "OTA" },
  { value: "company", label: "Empresas" }
];

type RoomDeleteState = {
  roomId: number;
  blockingReservations: RoomDeleteBlockingReservation[];
  requiresFinalConfirmation: boolean;
};

type RoomMovePermissionBlocker = {
  confirmationCode: string;
  missingPermissions: Array<{ code: string; reason: string }>;
};

function isRoomDeleteBlockedDetail(value: unknown): value is RoomDeleteBlockedDetail {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<RoomDeleteBlockedDetail>;
  return (
    typeof candidate.message === "string" &&
    Array.isArray(candidate.reservations) &&
    candidate.reservations.every(
      (reservation) =>
        reservation &&
        typeof reservation.id === "number" &&
        typeof reservation.confirmation_code === "string" &&
        typeof reservation.guest_name === "string" &&
        typeof reservation.check_in_date === "string" &&
        typeof reservation.check_out_date === "string" &&
        typeof reservation.status === "string" &&
        typeof reservation.category_id === "number"
    )
  );
}

function getRoomDeleteBlockedDetail(error: unknown): RoomDeleteBlockedDetail | null {
  if (!(error instanceof ApiError) || error.status !== 400 || !error.payload || typeof error.payload !== "object") {
    return null;
  }
  const detail = (error.payload as { detail?: unknown }).detail;
  return isRoomDeleteBlockedDetail(detail) ? detail : null;
}

const paymentMethodConfigOptions: Array<{ key: keyof HotelConfig; label: string; helper: string }> = [
  { key: "enable_cash", label: "Efectivo", helper: "Se registra en caja." },
  { key: "enable_debit_card", label: "Tarjeta de débito", helper: "Cobro manual con cupón de posnet obligatorio." },
  { key: "enable_credit_card", label: "Tarjeta de crédito", helper: "Cobro manual con cupón de posnet obligatorio." },
  { key: "enable_mercado_pago", label: "Mercado Pago", helper: "Links y confirmación por webhook." },
  { key: "enable_bank_transfer", label: "Transferencia", helper: "Comprobante pendiente de aprobación o registro manual de operación verificada." },
  { key: "enable_paypal", label: "PayPal", helper: "Gateway externo." }
];

const surchargeMethodOptions: { value: string; label: string }[] = [
  { value: "cash", label: "Efectivo" },
  { value: "mercado_pago", label: "MercadoPago" },
  { value: "credit_card", label: "Tarjeta de crédito" },
  { value: "debit_card", label: "Tarjeta de débito" },
  { value: "bank_transfer", label: "Transferencia" },
  { value: "paypal", label: "PayPal" }
];
const surchargeMethodLabel = (value: string) =>
  surchargeMethodOptions.find((o) => o.value === value)?.label ?? value;

export function SettingsHotelPage() {
  const { session } = useSession();
  const { hasPermission, permissionsKnown } = useEffectivePermissions();
  const qc = useQueryClient();
  const timezonesQuery = useTimezones();
  const countriesQuery = useCountries();
  const { categoriesQuery, roomsQuery } = useRooms({ includeCategories: true });
  const companiesQuery = useQuery<CompanyOption[]>({
    queryKey: ["company-options", session.hotelId],
    queryFn: () => listCompanyOptions(session),
    enabled: hasValidSession(session) && permissionsKnown && hasPermission("company:read"),
    staleTime: 60_000
  });
  const [form, setForm] = useState<Partial<HotelConfig>>({});
  const [error, setError] = useState<string | null>(null);
  const [fxSnapshotMessage, setFxSnapshotMessage] = useState<string | null>(null);
  const [fiscalPreviewOpen, setFiscalPreviewOpen] = useState(false);

  const [categoryForm, setCategoryForm] = useState<Omit<RoomCategory, "id">>({
    name: "",
    code: "",
    description: "",
    base_price_per_night: 0,
    max_occupancy: 1,
    amenities: ""
  });
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null);
  const [categoryEdit, setCategoryEdit] = useState<Partial<Omit<RoomCategory, "id">>>({});

  const [roomForm, setRoomForm] = useState<{
    room_number: string;
    floor: number;
    category_id: number;
    notes?: string;
    allocation_priority_channel_groups: AllocationPriorityChannelGroup[];
    allocation_priority_company_ids: number[];
  }>(
    { room_number: "", floor: 1, category_id: 0, notes: "", allocation_priority_channel_groups: [], allocation_priority_company_ids: [] }
  );
  const [editingRoomId, setEditingRoomId] = useState<number | null>(null);
  const [roomEdit, setRoomEdit] = useState<Partial<{
    room_number: string;
    floor: number;
    category_id: number;
    status: RoomStatus;
    is_active: boolean;
    notes?: string;
    allocation_priority_channel_groups: AllocationPriorityChannelGroup[];
    allocation_priority_company_ids: number[];
  }>>({});
  const [roomDeleteState, setRoomDeleteState] = useState<RoomDeleteState | null>(null);
  const [roomMoveDestinations, setRoomMoveDestinations] = useState<Record<number, string>>({});
  const [movingReservationId, setMovingReservationId] = useState<number | null>(null);
  const editingRoom = useMemo(
    () => (roomsQuery.data ?? []).find((room) => room.id === editingRoomId) ?? null,
    [editingRoomId, roomsQuery.data]
  );
  const collaborativeRoom = useCollaborativeResource({
    resourceType: "room",
    resourceId: editingRoom?.id,
    initialValues: editingRoom
      ? {
          room_number: editingRoom.room_number,
          floor: editingRoom.floor,
          category_id: editingRoom.category_id,
          notes: editingRoom.notes ?? null
        }
      : null,
    enabled: Boolean(editingRoom && hasPermission("room:status_update"))
  });

  const invalidateRoomAndReservationQueries = () =>
    refreshAfterMutation(qc, session.hotelId, ["rooms", "reservations", "analytics"]);

  const configQuery = useQuery({
    queryKey: ["hotel-config", session.hotelId],
    enabled: hasValidSession(session),
    queryFn: () => getHotelConfig(session)
  });
  const fxRatesQuery = useQuery({
    queryKey: ["fx-rates", session.hotelId],
    enabled: hasValidSession(session) && permissionsKnown && hasPermission("settings:fx:manage"),
    queryFn: () => getFxRates(session),
    staleTime: 5 * 60 * 1000
  });

  useEffect(() => {
    if (configQuery.data) setForm(configQuery.data);
  }, [configQuery.data]);

  const updateConfigMutation = useGuardedMutation({
    mutationFn: (payload: Partial<HotelConfig>) => updateHotelConfig(payload, session),
    onSuccess: async (data) => {
      setForm(data);
      setError(null);
      await refreshAfterMutation(qc, session.hotelId, ["settings", "reservations", "rooms", "analytics"]);
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "No se pudo guardar la configuración")
  });

  const createFxSnapshotMutation = useGuardedMutation<FxSnapshotResult>({
    mutationFn: () => createFxSnapshot(session),
    onSuccess: async (result) => {
      setError(null);
      setFxSnapshotMessage(
        `Cotización guardada: ${result.selected_side} ${result.selected_market} a ${result.applied_rate} ARS por USD.`
      );
      await qc.invalidateQueries({ queryKey: ["tariff-recommendation-settings", session.hotelId ?? null] });
    },
    onError: (cause: unknown) => {
      setFxSnapshotMessage(null);
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la cotización de DolarAPI.");
    }
  });

  const createCategoryMutation = useGuardedMutation({
    mutationFn: (payload: Omit<RoomCategory, "id">) => createRoomCategory(payload, session),
    onSuccess: async () => {
      await refreshRoomState(qc, session.hotelId);
      setCategoryForm({ name: "", code: "", description: "", base_price_per_night: 0, max_occupancy: 1, amenities: "" });
      setError(null);
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "No se pudo crear la categoría")
  });

  const updateCategoryMutation = useGuardedMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Partial<Omit<RoomCategory, "id">> }) => updateRoomCategory(id, payload, session),
    onSuccess: async () => {
      await refreshRoomState(qc, session.hotelId);
      setEditingCategoryId(null);
      setCategoryEdit({});
      setError(null);
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "No se pudo actualizar la categoría")
  });

  const createRoomMutation = useGuardedMutation({
    mutationFn: (payload: {
      room_number: string;
      floor: number;
      category_id: number;
      notes?: string;
      allocation_priority_channel_groups: AllocationPriorityChannelGroup[];
      allocation_priority_company_ids: number[];
    }) =>
      createRoom({ ...payload, status: "available", is_active: true }, session),
    onSuccess: async () => {
      await refreshRoomState(qc, session.hotelId);
      setRoomForm({ room_number: "", floor: 1, category_id: 0, notes: "", allocation_priority_channel_groups: [], allocation_priority_company_ids: [] });
      setError(null);
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "No se pudo crear la habitación")
  });

  const updateRoomMutation = useGuardedMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Partial<{
      room_number: string;
      floor: number;
      category_id: number;
      status: RoomStatus;
      is_active: boolean;
      notes?: string;
      allocation_priority_channel_groups: AllocationPriorityChannelGroup[];
      allocation_priority_company_ids: number[];
    }> }) =>
      updateRoom(id, payload, session),
    onSuccess: async () => {
      await refreshRoomState(qc, session.hotelId);
      setEditingRoomId(null);
      setRoomEdit({});
      setError(null);
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : "No se pudo actualizar la habitación")
  });

  const deleteRoomMutation = useGuardedMutation<void, unknown, number>({
    mutationFn: (roomId) => deleteRoom(roomId, session),
    onSuccess: async () => {
      await invalidateRoomAndReservationQueries();
      setRoomDeleteState(null);
      setRoomMoveDestinations({});
      setError(null);
    },
    onError: (err: unknown) => {
      const blocked = getRoomDeleteBlockedDetail(err);
      if (blocked) {
        setRoomDeleteState((current) =>
          current
            ? {
                ...current,
                blockingReservations: blocked.reservations,
                requiresFinalConfirmation: true
              }
            : current
        );
        setRoomMoveDestinations({});
        setError(null);
        return;
      }
      setError(err instanceof Error ? err.message : "No se pudo eliminar la habitación");
    }
  });

  const moveBlockingReservationMutation = useGuardedMutation<
    unknown,
    unknown,
    { reservationId: number; reservationVersion: number; toRoomId: number }
  >({
    mutationFn: ({ reservationId, reservationVersion, toRoomId }) =>
      moveReservationRoom(reservationId, { client_version: reservationVersion, to_room_id: toRoomId, reason_code: "operational" }, session),
    onMutate: ({ reservationId }) => {
      setMovingReservationId(reservationId);
      setError(null);
    },
    onSuccess: async (_result, { reservationId }) => {
      await invalidateRoomAndReservationQueries();
      setRoomDeleteState((current) =>
        current
          ? {
              ...current,
              blockingReservations: current.blockingReservations.filter(
                (reservation) => reservation.id !== reservationId
              )
            }
          : current
      );
      setRoomMoveDestinations((current) => {
        const { [reservationId]: movedReservation, ...remaining } = current;
        void movedReservation;
        return remaining;
      });
    },
    onError: (err: unknown) =>
      setError(err instanceof Error ? err.message : "No se pudo reubicar la reserva"),
    onSettled: () => setMovingReservationId(null)
  });

  const roomDeleteMoveDestinations = useMemo(() => {
    if (!roomDeleteState) return [];
    return (roomsQuery.data ?? []).filter(
      (room) =>
        room.id !== roomDeleteState.roomId &&
        room.is_active &&
        room.status !== "maintenance" &&
        room.status !== "blocked"
    );
  }, [roomDeleteState, roomsQuery.data]);

  const roomCategoryById = useMemo(() => {
    const categories = new Map<number, { id: number; max_occupancy: number }>();
    (categoriesQuery.data ?? []).forEach((category) => {
      categories.set(category.id, { id: category.id, max_occupancy: category.max_occupancy });
    });
    return categories;
  }, [categoriesQuery.data]);

  const roomMovePermissionBlockers = useMemo<RoomMovePermissionBlocker[]>(() => {
    if (!roomDeleteState?.requiresFinalConfirmation) return [];

    return roomDeleteState.blockingReservations.flatMap((reservation) => {
      const from = roomCategoryById.get(reservation.category_id);
      const missingPermissions = roomDeleteMoveDestinations.flatMap((destination) => {
        const to = roomCategoryById.get(destination.category_id);
        const reason = moveBlockedReason(from, to, hasPermission);
        if (!reason || !from || !to) return [];
        return [{ code: requiredMovePermission(from, to), reason }];
      });
      const everyDestinationIsBlocked =
        roomDeleteMoveDestinations.length > 0 && missingPermissions.length === roomDeleteMoveDestinations.length;
      if (!everyDestinationIsBlocked) return [];
      const uniquePermissions = Array.from(
        new Map(missingPermissions.map((permission) => [permission.code, permission])).values()
      );
      return [{ confirmationCode: reservation.confirmation_code, missingPermissions: uniquePermissions }];
    });
  }, [hasPermission, roomCategoryById, roomDeleteMoveDestinations, roomDeleteState]);

  const handleChange = (key: keyof HotelConfig, value: unknown) =>
    setForm((prev) => ({
      ...prev,
      [key]: value,
      ...(key === "deposit_percentage" ||
      key === "deposit_policy_rules" ||
      key === "free_cancellation_hours" ||
      key === "cancellation_penalty_percentage"
        ? { deposit_policy_configured: false }
        : {})
    }));
  const depositPolicyRules = form.deposit_policy_rules?.length
    ? form.deposit_policy_rules
    : [{ max_nights: null, calculation: "percentage" as const, value: Number(form.deposit_percentage ?? 30) }];
  const handleRoomEditField = (field: "room_number" | "floor" | "category_id" | "notes", value: unknown) => {
    setRoomEdit((current) => ({ ...current, [field]: value }));
    collaborativeRoom.setField(field, value);
  };
  const handleSaveRoom = async (roomId: number) => {
    if (editingRoomId !== roomId) return;
    if (Object.keys(collaborativeRoom.conflicts).length > 0) {
      setError("Hay conflictos en la habitación. Elegí qué valor conservar antes de guardar.");
      return;
    }
    try {
      const collaborationActive = collaborativeRoom.status !== "idle";
      if (collaborationActive && collaborativeRoom.isDirty) {
        await collaborativeRoom.save();
        const operationalChanges: typeof roomEdit = {};
        if (roomEdit.status !== undefined && roomEdit.status !== editingRoom?.status) {
          operationalChanges.status = roomEdit.status;
        }
        if (roomEdit.is_active !== undefined && roomEdit.is_active !== editingRoom?.is_active) {
          operationalChanges.is_active = roomEdit.is_active;
        }
        if (roomEdit.allocation_priority_channel_groups !== undefined) {
          operationalChanges.allocation_priority_channel_groups = roomEdit.allocation_priority_channel_groups;
        }
        if (roomEdit.allocation_priority_company_ids !== undefined) {
          operationalChanges.allocation_priority_company_ids = roomEdit.allocation_priority_company_ids;
        }
        if (Object.keys(operationalChanges).length > 0) {
          await updateRoomMutation.mutateAsync({ id: roomId, payload: operationalChanges });
        } else {
          setEditingRoomId(null);
          setRoomEdit({});
          setError(null);
        }
        return;
      }
      if (collaborationActive) {
        // Editable metadata is owned by the collaboration resource. If this
        // editor is clean, sending the stale local fallback would overwrite a
        // remote change that arrived after the form was opened. Only persist
        // the intentionally non-mergeable operational fields here.
        const operationalChanges: typeof roomEdit = {};
        if (roomEdit.status !== undefined && roomEdit.status !== editingRoom?.status) {
          operationalChanges.status = roomEdit.status;
        }
        if (roomEdit.is_active !== undefined && roomEdit.is_active !== editingRoom?.is_active) {
          operationalChanges.is_active = roomEdit.is_active;
        }
        if (roomEdit.allocation_priority_channel_groups !== undefined) {
          operationalChanges.allocation_priority_channel_groups = roomEdit.allocation_priority_channel_groups;
        }
        if (roomEdit.allocation_priority_company_ids !== undefined) {
          operationalChanges.allocation_priority_company_ids = roomEdit.allocation_priority_company_ids;
        }
        if (Object.keys(operationalChanges).length > 0) {
          await updateRoomMutation.mutateAsync({ id: roomId, payload: operationalChanges });
        } else {
          setEditingRoomId(null);
          setRoomEdit({});
          setError(null);
        }
        return;
      }
      await updateRoomMutation.mutateAsync({ id: roomId, payload: roomEdit });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo actualizar la habitación");
    }
  };
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const minAdjustment = form.manual_rate_min_adjustment_pct == null || form.manual_rate_min_adjustment_pct === ""
      ? null
      : Number(form.manual_rate_min_adjustment_pct);
    const maxAdjustment = form.manual_rate_max_adjustment_pct == null || form.manual_rate_max_adjustment_pct === ""
      ? null
      : Number(form.manual_rate_max_adjustment_pct);
    if ((minAdjustment === null) !== (maxAdjustment === null)) {
      setError("Definí ambos límites de tarifa manual o dejá ambos vacíos.");
      return;
    }
    if (minAdjustment !== null && maxAdjustment !== null) {
      if (!Number.isFinite(minAdjustment) || !Number.isFinite(maxAdjustment) || minAdjustment < -100 || minAdjustment > maxAdjustment) {
        setError("Revisá los límites: el mínimo debe ser al menos -100% y no puede superar al máximo.");
        return;
      }
    }
    try {
      await updateConfigMutation.mutateAsync(form);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la configuración");
    }
  };

  const ownerOnly = session.baseRole === "owner";
  const canManageFxSettings = permissionsKnown && hasPermission("settings:fx:manage");
  const fxRecommendationConfigSaved =
    form.fx_ars_to_usd_rate_type === configQuery.data?.fx_ars_to_usd_rate_type &&
    form.fx_ars_to_usd_rate_side === configQuery.data?.fx_ars_to_usd_rate_side;
  const canDeleteRooms = permissionsKnown && hasPermission("hotel_settings:update");
  const canManageManualRatePolicy = permissionsKnown && hasPermission("reservation:manual_rate_policy_manage");
  const canManageFiscalProfile = permissionsKnown && hasPermission("config:manage");

  if (!hasValidSession(session)) return <p className="text-sm text-slate-600">Iniciá sesión con un hotel activo para editar la configuración.</p>;

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs uppercase tracking-wide text-slate-500">Configuración</p>
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Hotel</h1>
        <p className="text-sm text-slate-600">Hotel ID {session.hotelId}</p>
      </header>
      <LocalBusinessClockCard ownerOnly={ownerOnly} />
      {error && <p className="rounded-md bg-rose-50 p-2 text-sm text-rose-700">{error}</p>}

      {configQuery.isLoading ? (
        <p className="text-sm text-slate-600">Cargando configuración...</p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm font-semibold text-slate-700">
              Nombre del hotel
              <input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={form.hotel_name ?? ""} onChange={(e) => handleChange("hotel_name", e.target.value)} />
            </label>
            <label className="text-sm font-semibold text-slate-700">
              ¿El hotel tiene ascensor?
              <select
                value={form.has_elevator == null ? "unknown" : form.has_elevator ? "yes" : "no"}
                onChange={(event) => handleChange(
                  "has_elevator",
                  event.target.value === "unknown" ? null : event.target.value === "yes"
                )}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="unknown">Sin configurar</option>
                <option value="yes">Sí</option>
                <option value="no">No</option>
              </select>
              <span className="mt-1 block text-xs font-normal text-slate-500">
                Solo si elegís “No”, el motor puede preferir pisos bajos para reservas con restricción de movilidad. La accesibilidad compatible sigue siendo obligatoria.
              </span>
            </label>
            <label className="text-sm font-semibold text-slate-700">
              País (define la zona horaria)
              <select
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                value={(countriesQuery.data ?? []).find((c) => c.timezone === form.hotel_timezone)?.code ?? ""}
                onChange={(e) => {
                  const country = (countriesQuery.data ?? []).find((c) => c.code === e.target.value);
                  if (country) handleChange("hotel_timezone", country.timezone);
                }}
              >
                <option value="">Elegí un país</option>
                {(countriesQuery.data ?? []).map((country) => (
                  <option key={country.code} value={country.code}>{country.name}</option>
                ))}
              </select>
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Zona horaria (avanzado)
              <input
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                value={form.hotel_timezone ?? ""}
                onChange={(e) => handleChange("hotel_timezone", e.target.value)}
                list="hotel-timezones"
              />
              <datalist id="hotel-timezones">
                {(timezonesQuery.data ?? []).map((timezone) => (
                  <option key={timezone} value={timezone} />
                ))}
              </datalist>
            </label>
          </div>
          <div className="rounded-lg border border-slate-200 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Horarios habituales</h3>
            <p className="mt-1 text-xs text-slate-500">Se guardan en la zona horaria del hotel. Dejá un campo vacío si todavía no definiste ese horario.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold text-slate-700">
                Check-in desde
                <input
                  type="time"
                  value={form.check_in_time ?? ""}
                  onChange={(event) => handleChange("check_in_time", event.target.value || null)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
              <label className="text-sm font-semibold text-slate-700">
                Check-out hasta
                <input
                  type="time"
                  value={form.check_out_time ?? ""}
                  onChange={(event) => handleChange("check_out_time", event.target.value || null)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </label>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-sm font-semibold text-slate-700">
              Moneda
              <select className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={form.default_currency ?? "ARS"} onChange={(e) => handleChange("default_currency", e.target.value)}>
                {["ARS", "USD", "EUR", "BRL", "CLP", "UYU"].map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Idioma de la interfaz
              <select className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={form.interface_language ?? "es"} onChange={(e) => handleChange("interface_language", e.target.value)}>
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
            </label>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-semibold">Ingreso a la habitación</p>
              <p className="mt-1 text-xs">Las reservas particulares requieren el pago total antes del check-in. Las cuentas diferidas se autorizan por empresa.</p>
            </div>
            <label className="text-sm font-semibold text-slate-700">
              Estado de la reserva durante llegadas individuales
              <select
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                value={form.checkin_reservation_status_policy ?? "partial_checkin"}
                onChange={(event) =>
                  handleChange(
                    "checkin_reservation_status_policy",
                    event.target.value as HotelConfig["checkin_reservation_status_policy"]
                  )
                }
                data-testid="hotel-checkin-status-policy"
              >
                <option value="partial_checkin">Mantener check-in parcial hasta que llegue todo el grupo</option>
                <option value="checked_in_on_first_guest">Marcar check-in al llegar la primera persona</option>
              </select>
              <span className="mt-1 block text-xs font-normal text-slate-500">
                Los perfiles y horarios de llegada se registran por persona; esta opción solo define el estado general de la reserva.
              </span>
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Cancelación gratis (horas)
              <input type="number" min={0} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={form.free_cancellation_hours ?? 0} onChange={(e) => handleChange("free_cancellation_hours", parseInt(e.target.value || "0", 10))} />
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Penalidad por cancelación (%)
              <input type="number" min={0} max={100} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={form.cancellation_penalty_percentage ?? 0} onChange={(e) => handleChange("cancellation_penalty_percentage", parseFloat(e.target.value || "0"))} />
            </label>
            <section
              className={`rounded-lg border p-4 ${form.deposit_policy_configured ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}
              data-testid="deposit-policy-confirmation"
            >
              <p className="text-sm font-semibold text-slate-800">Confirmación de depósito y cancelación</p>
              <p className="mt-1 text-xs text-slate-600">
                El valor guardado por defecto no cuenta como una decisión del hotel. Confirmá estos valores antes de cotizar o crear reservas.
              </p>
              <label className="mt-3 flex items-start gap-2 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(form.deposit_policy_configured)}
                  onChange={(event) => handleChange("deposit_policy_configured", event.target.checked)}
                  className="mt-1"
                />
                Confirmo que las reglas mostradas fueron definidas por este hotel.
              </label>
              {!form.deposit_policy_configured && (
                <p className="mt-2 text-xs font-semibold text-amber-800">
                  Las cotizaciones y reservas nuevas estarán bloqueadas hasta guardar la confirmación.
                </p>
              )}
            </section>
            <label className="text-sm font-semibold text-slate-700">
              Idiomas (separados por coma)
              <input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={(form.languages ?? []).join(", ")} onChange={(e) => handleChange("languages", e.target.value.split(",").map((item) => item.trim()).filter(Boolean))} />
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Jurisdicción
              <input maxLength={3} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm uppercase" value={form.jurisdiction_code ?? "AR"} onChange={(e) => handleChange("jurisdiction_code", e.target.value.toUpperCase())} />
            </label>
          </div>
          <div className="mt-4 rounded-xl border border-slate-200 p-4">
            <DepositPolicyRulesEditor
              rules={depositPolicyRules}
              onChange={(rules) => handleChange("deposit_policy_rules", rules)}
              testId="settings-deposit-policy-rules"
            />
          </div>

          {canManageFiscalProfile && (
            <section className="rounded-lg border border-slate-200 p-4" data-testid="hotel-fiscal-profile">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-800">Perfil fiscal informativo</h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Guardá los datos del emisor para preparar comprobantes. Esta etapa no conecta con ARCA y no emite facturas fiscales.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFiscalPreviewOpen((open) => !open)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  data-testid="hotel-fiscal-preview-toggle"
                >
                  {fiscalPreviewOpen ? "Ocultar vista previa" : "Ver vista previa no fiscal"}
                </button>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">
                  Razón social
                  <input
                    maxLength={200}
                    value={form.fiscal_legal_name ?? ""}
                    onChange={(event) => handleChange("fiscal_legal_name", event.target.value || null)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  CUIT / identificador fiscal
                  <input
                    maxLength={20}
                    value={form.fiscal_tax_id ?? ""}
                    onChange={(event) => handleChange("fiscal_tax_id", event.target.value || null)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    inputMode="numeric"
                  />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  Condición frente al IVA
                  <select
                    value={form.fiscal_vat_condition ?? ""}
                    onChange={(event) => handleChange("fiscal_vat_condition", (event.target.value || null) as HotelConfig["fiscal_vat_condition"])}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="">Sin especificar</option>
                    <option value="responsable_inscripto">Responsable inscripto</option>
                    <option value="monotributo">Monotributo</option>
                    <option value="exento">Exento</option>
                    <option value="consumidor_final">Consumidor final</option>
                    <option value="no_responsable">No responsable</option>
                    <option value="otro">Otra</option>
                  </select>
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  Punto de venta (referencial)
                  <input
                    type="number"
                    min={1}
                    max={99999}
                    value={form.fiscal_point_of_sale ?? ""}
                    onChange={(event) => handleChange("fiscal_point_of_sale", event.target.value === "" ? null : Number(event.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-sm font-semibold text-slate-700 md:col-span-2">
                  Domicilio fiscal
                  <input
                    maxLength={300}
                    value={form.fiscal_address ?? ""}
                    onChange={(event) => handleChange("fiscal_address", event.target.value || null)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
              {fiscalPreviewOpen && (
                <div className="relative mt-4 overflow-hidden rounded-lg border-2 border-dashed border-rose-300 bg-white p-5" data-testid="hotel-fiscal-preview">
                  <div className="pointer-events-none absolute inset-0 grid place-items-center overflow-hidden" aria-hidden="true">
                    <span className="rotate-[-24deg] whitespace-nowrap text-5xl font-black tracking-[0.25em] text-rose-100 sm:text-7xl">NO FISCAL</span>
                  </div>
                  <div className="relative">
                    <p className="text-center text-xs font-bold tracking-widest text-rose-700">VISTA PREVIA · DOCUMENTO NO FISCAL</p>
                    <h4 className="mt-4 text-lg font-semibold text-slate-900">{form.fiscal_legal_name || form.hotel_name || "Razón social sin cargar"}</h4>
                    <dl className="mt-3 grid gap-2 text-sm text-slate-700 sm:grid-cols-2">
                      <div><dt className="text-xs text-slate-500">CUIT / identificador</dt><dd>{form.fiscal_tax_id || "Sin cargar"}</dd></div>
                      <div><dt className="text-xs text-slate-500">Condición IVA</dt><dd>{form.fiscal_vat_condition || "Sin especificar"}</dd></div>
                      <div><dt className="text-xs text-slate-500">Punto de venta</dt><dd>{form.fiscal_point_of_sale || "Sin definir"}</dd></div>
                      <div><dt className="text-xs text-slate-500">Domicilio</dt><dd>{form.fiscal_address || "Sin cargar"}</dd></div>
                    </dl>
                    <p className="mt-4 border-t border-slate-200 pt-3 text-xs text-rose-800">
                      Vista informativa para revisar los datos del hotel. No es una factura, no tiene validez fiscal y no fue emitida por ARCA.
                    </p>
                  </div>
                </div>
              )}
            </section>
          )}

          {canManageFxSettings && (
            <section className="rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-800">Cotizaciones y conversiones</h3>
              <p className="mt-1 text-xs text-slate-600">
                Solo se usan mercados oficial y blue, sin dólar tarjeta, MEP, CCL ni otras variantes. Para USD elegí mercado y Compra/Venta por separado en cada sentido. La referencia global aplica a EUR, BRL, CLP y UYU: usa su cotización oficial directa o un equivalente blue derivado de la relación USD blue/oficial, identificado como estimado. Los pagos se conservan en la moneda recibida; si hace falta convertir, también se aplica el spread de la política FX. Si falta una cotización fresca, el cálculo se detiene sin cambiar de mercado.
              </p>
              <p className="mt-1 text-xs text-slate-600">Si tu cuenta tiene MFA activado, necesitás una verificación reciente para cambiar estas preferencias.</p>
              <div className="mt-3 grid gap-4 lg:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">
                  Mercado de referencia para otras monedas
                  <select
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    value={form.fx_conversion_rate_type ?? "oficial"}
                    onChange={(event) => handleChange("fx_conversion_rate_type", event.target.value as "oficial" | "blue")}
                  >
                    <option value="oficial">Oficial como referencia</option>
                    <option value="blue">Blue como referencia</option>
                  </select>
                </label>
                <fieldset className="lg:col-span-2" data-testid="fx-direction-settings">
                  <legend className="text-sm font-semibold text-slate-700">Cotización USD por sentido de conversión</legend>
                  <p className="mt-1 text-xs font-normal text-slate-600">
                    Oficial y Venta quedan seleccionados como valores iniciales en ambas direcciones.
                  </p>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-sm font-semibold text-slate-700">Al convertir de USD a ARS</p>
                      <label className="mt-2 block text-xs font-medium text-slate-600">
                        Mercado
                        <select
                          aria-label="Mercado al convertir de USD a ARS"
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
                          value={form.fx_usd_to_ars_rate_type ?? "oficial"}
                          onChange={(event) => handleChange("fx_usd_to_ars_rate_type", event.target.value as "oficial" | "blue")}
                          data-testid="fx-usd-to-ars-rate-type"
                        >
                          <option value="oficial">Oficial</option>
                          <option value="blue">Blue</option>
                        </select>
                      </label>
                      <label className="mt-2 block text-xs font-medium text-slate-600">
                        Compra o Venta
                        <select
                          aria-label="Tipo al convertir de USD a ARS"
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
                          value={form.fx_usd_to_ars_rate_side ?? "venta"}
                          onChange={(event) => handleChange("fx_usd_to_ars_rate_side", event.target.value as "compra" | "venta")}
                          data-testid="fx-usd-to-ars-rate-side"
                        >
                          <option value="compra">Compra</option>
                          <option value="venta">Venta</option>
                        </select>
                      </label>
                      <span className="mt-1 block text-xs font-normal text-slate-500">
                        Cotización del USD que se aplica al pasar un importe de dólares a pesos.
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3">
                      <p className="text-sm font-semibold text-slate-700">Al convertir de ARS a USD</p>
                      <label className="mt-2 block text-xs font-medium text-slate-600">
                        Mercado
                        <select
                          aria-label="Mercado al convertir de ARS a USD"
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
                          value={form.fx_ars_to_usd_rate_type ?? "oficial"}
                          onChange={(event) => handleChange("fx_ars_to_usd_rate_type", event.target.value as "oficial" | "blue")}
                          data-testid="fx-ars-to-usd-rate-type"
                        >
                          <option value="oficial">Oficial</option>
                          <option value="blue">Blue</option>
                        </select>
                      </label>
                      <label className="mt-2 block text-xs font-medium text-slate-600">
                        Compra o Venta
                        <select
                          aria-label="Tipo al convertir de ARS a USD"
                          className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
                          value={form.fx_ars_to_usd_rate_side ?? "venta"}
                          onChange={(event) => handleChange("fx_ars_to_usd_rate_side", event.target.value as "compra" | "venta")}
                          data-testid="fx-ars-to-usd-rate-side"
                        >
                          <option value="compra">Compra</option>
                          <option value="venta">Venta</option>
                        </select>
                      </label>
                      <span className="mt-1 block text-xs font-normal text-slate-500">
                        Cotización del USD que se aplica al pasar un importe de pesos a dólares.
                      </span>
                    </div>
                  </div>
                </fieldset>
                <div className="lg:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-800">Cotización para sugerencias de tarifas</p>
                  <p className="mt-1 text-xs text-slate-600">
                    Al solicitarla, se consulta una cotización en vivo de DolarAPI y se guarda el valor Compra/Venta del mercado configurado para convertir ARS a USD. La acción es manual y no se ejecuta automáticamente.
                  </p>
                  {!fxRecommendationConfigSaved && (
                    <p className="mt-2 text-xs text-amber-700">Guardá primero la configuración del mercado y del lado para usar esos valores.</p>
                  )}
                  <button
                    type="button"
                    className="mt-3 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={!fxRecommendationConfigSaved || createFxSnapshotMutation.isPending}
                    onClick={() => {
                      setError(null);
                      setFxSnapshotMessage(null);
                      createFxSnapshotMutation.mutate();
                    }}
                    data-testid="create-fx-snapshot"
                  >
                    {createFxSnapshotMutation.isPending ? "Consultando DolarAPI…" : "Guardar cotización seleccionada"}
                  </button>
                  {fxSnapshotMessage && <p className="mt-2 text-xs text-emerald-700" role="status">{fxSnapshotMessage}</p>}
                </div>
                <label className="text-sm font-semibold text-slate-700" data-testid="fx-rounding-setting">
                  Política de conversión de pagos
                  <select
                    aria-label="Política de conversión de pagos"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800"
                    value={form.fx_rounding_policy ?? "keep_remainder"}
                    onChange={(event) => handleChange("fx_rounding_policy", event.target.value as FxRoundingPolicy)}
                    data-testid="fx-rounding-policy"
                  >
                    <option value="round_up">Sugerir efectivo al entero superior</option>
                    <option value="round_down">Sugerir efectivo al entero inferior</option>
                    <option value="nearest_ten">Sugerir efectivo a la decena más cercana</option>
                    <option value="exact">Pedir el importe exacto con centavos, sin sugerir redondeo</option>
                    <option value="keep_remainder">Mostrar cualquier saldo restante para cobrarlo aparte</option>
                  </select>
                  <span className="mt-1 block text-xs font-normal text-slate-500">
                    Esta configuración solo orienta cuánto efectivo entregar: no cambia el importe aplicado ni perdona el saldo.
                    El excedente se devuelve como vuelto, salvo que el huésped lo deje expresamente como propina. Tarjeta y
                    transferencia siempre usan el importe exacto. El servidor confirma la conversión al registrar el cobro.
                  </span>
                </label>
                <fieldset>
                  <legend className="text-sm font-semibold text-slate-700">Mercados visibles en cotizaciones</legend>
                  <div className="mt-1 grid gap-2 sm:grid-cols-2">
                    {([
                      ["oficial", "Oficial"],
                      ["blue", "Blue"]
                    ] as const).map(([rateType, label]) => {
                      const quote = fxRatesQuery.data?.find((item) => item.type === rateType);
                      const selected = (form.fx_display_rate_types ?? ["oficial"]).includes(rateType);
                      return (
                        <label key={rateType} className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={(event) => {
                              const current = form.fx_display_rate_types ?? ["oficial"];
                              const next = event.target.checked
                                ? Array.from(new Set([...current, rateType]))
                                : current.filter((item) => item !== rateType);
                              if (next.length === 0) {
                                setError("Dejá visible al menos un mercado de cotización.");
                                return;
                              }
                              handleChange("fx_display_rate_types", next);
                              setError(null);
                            }}
                            className="mt-0.5"
                          />
                          <span className="min-w-0">
                              <span className="block font-semibold text-slate-800">{label}</span>
                            {selected && quote ? (
                              <span className="mt-1 block text-xs font-normal text-slate-500">
                                Compra {quote.compra ?? "—"} · Venta {quote.venta ?? "—"}{quote.fechaActualizacion ? ` · ${quote.fechaActualizacion}` : ""}
                              </span>
                            ) : selected ? (
                              <span className="mt-1 block text-xs font-normal text-slate-500">Cotización no disponible ahora.</span>
                            ) : (
                              <span className="mt-1 block text-xs font-normal text-slate-500">Oculta según la preferencia del hotel.</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
              <div className="mt-3 rounded-lg bg-slate-50 p-3">
                <p className="text-xs font-semibold text-slate-700">Cotizaciones de EUR, BRL, CLP y UYU</p>
                <p className="mt-1 text-xs text-slate-500">
                  DolarAPI publica estas monedas en mercado oficial. El equivalente blue se deriva con la relación entre dólar blue y oficial, y se identifica como estimado.
                </p>
                {fxRatesQuery.isLoading ? (
                  <p className="mt-1 text-xs text-slate-500">Cargando cotizaciones de DolarAPI...</p>
                ) : fxRatesQuery.isError ? (
                  <p className="mt-1 text-xs text-amber-700">No se pudieron actualizar las cotizaciones ahora. Las conversiones requieren una cotización fresca o un snapshot válido.</p>
                ) : (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {(["EUR", "BRL", "CLP", "UYU"] as const).map((currency) => {
                      const marketLabels: Record<"oficial" | "blue", string> = {
                        oficial: "Oficial",
                        blue: "Blue derivado",
                      };
                      return (
                        <p key={currency} className="text-xs text-slate-600">
                          <span className="font-semibold text-slate-800">{currency}:</span>{" "}
                          {(form.fx_display_rate_types ?? ["oficial"]).map((market) => {
                            const quoteType = market === "blue" ? `${currency.toLowerCase()}_blue` : currency.toLowerCase();
                            const quote = fxRatesQuery.data?.find((item) => item.type === quoteType);
                            return (
                              <span key={market} className="block">
                                {marketLabels[market]} · compra {quote?.compra ?? "—"} · venta {quote?.venta ?? "—"}
                              </span>
                            );
                          })}
                        </p>
                      );
                    })}
                  </div>
                )}
              </div>
              <p className="mt-2 text-xs text-slate-500">
                Las tarifas y reservas ya creadas conservan sus importes. USD usa el mercado y Compra/Venta elegidos para su sentido de conversión; la referencia global aplica a las conversiones con otras monedas. Las cotizaciones blue de EUR, BRL, CLP y UYU son equivalentes derivadas de la relación blue/oficial del USD. Las políticas FX aportan el spread.
              </p>
            </section>
          )}

          {canManageManualRatePolicy && (
            <div className="rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-800">Límites de tarifa manual directa</h3>
              <p className="mt-1 text-xs text-slate-500">
                Se comparan con la cotización automática de la estadía. El equipo autorizado debe indicar el motivo; estos límites no modifican Tarifas. Dejá ambos campos vacíos para deshabilitar tarifas manuales limitadas. Guardar este cambio requiere revalidación y queda auditado.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">
                  Ajuste mínimo (%)
                  <input
                    type="number"
                    min={-100}
                    step="0.01"
                    value={form.manual_rate_min_adjustment_pct ?? ""}
                    onChange={(event) => handleChange("manual_rate_min_adjustment_pct", event.target.value === "" ? null : Number(event.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  Ajuste máximo (%)
                  <input
                    type="number"
                    step="0.01"
                    value={form.manual_rate_max_adjustment_pct ?? ""}
                    onChange={(event) => handleChange("manual_rate_max_adjustment_pct", event.target.value === "" ? null : Number(event.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>
            </div>
          )}

          {ownerOnly && (
            <div className="rounded-lg border border-slate-200 p-4">
              <h3 className="text-sm font-semibold text-slate-800">Medios de pago habilitados</h3>
              <p className="mt-1 text-xs text-slate-500">
                Solo se muestran en reservas y cobros los medios activos. Transferencia exige comprobante; Mercado Pago se confirma por webhook.
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {paymentMethodConfigOptions.map((option) => (
                  <label key={option.key} className="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(form[option.key])}
                      onChange={(event) => handleChange(option.key, event.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block font-semibold text-slate-800">{option.label}</span>
                      <span className="block text-xs text-slate-500">{option.helper}</span>
                    </span>
                  </label>
                ))}
              </div>
              {form.enable_bank_transfer ? (
                <div className="mt-4 border-t border-slate-200 pt-4" data-testid="bank-transfer-account">
                  <h4 className="text-sm font-semibold text-slate-800">Cuenta para recibir transferencias</h4>
                  <p className="mt-1 text-pretty text-xs text-slate-500">
                    Se muestra al huésped en el link de seña por transferencia. Con el alias o el CBU/CVU alcanza.
                  </p>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <label className="text-sm font-semibold text-slate-700">
                      Alias
                      <input
                        maxLength={20}
                        value={form.bank_transfer_alias ?? ""}
                        onChange={(event) => handleChange("bank_transfer_alias", event.target.value || null)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                    </label>
                    <label className="text-sm font-semibold text-slate-700">
                      CBU / CVU
                      <input
                        maxLength={26}
                        value={form.bank_transfer_cbu ?? ""}
                        onChange={(event) => handleChange("bank_transfer_cbu", event.target.value || null)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
                        inputMode="numeric"
                      />
                    </label>
                    <label className="text-sm font-semibold text-slate-700">
                      Titular de la cuenta
                      <input
                        maxLength={120}
                        value={form.bank_transfer_holder ?? ""}
                        onChange={(event) => handleChange("bank_transfer_holder", event.target.value || null)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-sm font-semibold text-slate-700">
                      Banco o billetera
                      <input
                        maxLength={80}
                        value={form.bank_transfer_bank ?? ""}
                        onChange={(event) => handleChange("bank_transfer_bank", event.target.value || null)}
                        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {ownerOnly && (
            <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-slate-700">
              <input type="checkbox" checked={Boolean(form.allow_overbooking)} onChange={(event) => handleChange("allow_overbooking", event.target.checked)} className="mt-0.5" />
              <span><span className="block font-semibold text-amber-900">Permitir sobreventa</span><span className="block text-xs text-amber-800">Si no hay habitaciones libres, la reserva queda explícitamente en lista de espera.</span></span>
            </label>
          )}

          {/* Categorías */}
          <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-800">Categorías de habitación</h3>
                <p className="text-xs text-slate-500">Agregar y editar categorías para este hotel. El precio efectivo prioriza tarifa diaria, luego precio por temporada y finalmente precio base.</p>
              </div>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <input className="rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="Nombre" value={categoryForm.name} onChange={(e) => setCategoryForm((p) => ({ ...p, name: e.target.value }))} />
              <input className="rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="Código" value={categoryForm.code} onChange={(e) => setCategoryForm((p) => ({ ...p, code: e.target.value }))} />
              <label className="block space-y-1 text-xs font-medium text-slate-600">
                Precio base por noche
                <input type="number" min={1} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal text-slate-900" value={categoryForm.base_price_per_night} onChange={(e) => setCategoryForm((p) => ({ ...p, base_price_per_night: parseFloat(e.target.value || "0") }))} />
              </label>
              <label className="block space-y-1 text-xs font-medium text-slate-600">
                Ocupación máxima
                <input type="number" min={1} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal text-slate-900" value={categoryForm.max_occupancy} onChange={(e) => setCategoryForm((p) => ({ ...p, max_occupancy: parseInt(e.target.value || "1", 10) }))} />
              </label>
              <input className="rounded-lg border border-slate-200 px-3 py-2 text-sm md:col-span-2" placeholder="Amenidades" value={categoryForm.amenities ?? ""} onChange={(e) => setCategoryForm((p) => ({ ...p, amenities: e.target.value }))} />
              <input className="rounded-lg border border-slate-200 px-3 py-2 text-sm md:col-span-3" placeholder="Descripción" value={categoryForm.description ?? ""} onChange={(e) => setCategoryForm((p) => ({ ...p, description: e.target.value }))} />
              <button type="button" className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60" disabled={createCategoryMutation.isPending || !categoryForm.name || !categoryForm.code || categoryForm.base_price_per_night <= 0 || categoryForm.max_occupancy <= 0} onClick={() => void createCategoryMutation.mutateAsync(categoryForm).catch(() => undefined)}>
                {createCategoryMutation.isPending ? "Guardando..." : "Agregar categoría"}
              </button>
            </div>
            <div className="mt-4 grid gap-2 md:grid-cols-2">
              {(categoriesQuery.data ?? []).map((c) => (
                <div key={c.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  {editingCategoryId === c.id ? (
                    <div className="space-y-2">
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" value={categoryEdit.name ?? c.name} onChange={(e) => setCategoryEdit((p) => ({ ...p, name: e.target.value }))} />
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" value={categoryEdit.code ?? c.code} onChange={(e) => setCategoryEdit((p) => ({ ...p, code: e.target.value }))} />
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs text-slate-600">
                          Precio base por noche
                          <input aria-label={`Precio base por noche de ${c.name}`} type="number" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1 text-sm text-slate-900" value={categoryEdit.base_price_per_night ?? c.base_price_per_night} onChange={(e) => setCategoryEdit((p) => ({ ...p, base_price_per_night: parseFloat(e.target.value || "0") }))} />
                        </label>
                        <label className="text-xs text-slate-600">
                          Ocupación máxima
                          <input aria-label={`Ocupación máxima de ${c.name}`} type="number" className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-1 text-sm text-slate-900" value={categoryEdit.max_occupancy ?? c.max_occupancy} onChange={(e) => setCategoryEdit((p) => ({ ...p, max_occupancy: parseInt(e.target.value || "1", 10) }))} />
                        </label>
                      </div>
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" placeholder="Amenidades" value={categoryEdit.amenities ?? c.amenities ?? ""} onChange={(e) => setCategoryEdit((p) => ({ ...p, amenities: e.target.value }))} />
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" placeholder="Descripción" value={categoryEdit.description ?? c.description ?? ""} onChange={(e) => setCategoryEdit((p) => ({ ...p, description: e.target.value }))} />
                      <div className="flex gap-2">
                        <button type="button" className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white" onClick={() => void updateCategoryMutation.mutateAsync({ id: c.id, payload: categoryEdit }).catch(() => undefined)}>Guardar</button>
                        <button type="button" className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700" onClick={() => { setEditingCategoryId(null); setCategoryEdit({}); }}>Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-semibold text-slate-900">{c.name} ({c.code})</p>
                        <p className="text-xs text-slate-600">Ocupación: {c.max_occupancy} · Precio base: {c.base_price_per_night}</p>
                        <p className="text-xs font-medium text-emerald-700">Precio efectivo hoy: {c.current_rate ?? c.base_price_per_night} · gana {c.current_rate_source === "daily_rate" ? "tarifa diaria" : c.current_rate_source === "price_period" ? "precio por temporada" : "precio base"}</p>
                        {c.description && <p className="text-xs text-slate-600">{c.description}</p>}
                        {c.amenities && <p className="text-xs text-slate-500">Amenities: {c.amenities}</p>}
                      </div>
                      <button type="button" className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700" onClick={() => { setEditingCategoryId(c.id); setCategoryEdit({}); }}>Editar</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Habitaciones */}
          <div className="rounded-lg border border-slate-200 p-4">
            <h3 className="text-sm font-semibold text-slate-800">Habitaciones</h3>
            <div className="mt-3 grid gap-3 md:grid-cols-4">
              <input className="rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="Número" value={roomForm.room_number} onChange={(e) => setRoomForm((p) => ({ ...p, room_number: e.target.value }))} />
              <input type="number" className="rounded-lg border border-slate-200 px-3 py-2 text-sm" placeholder="Piso" value={roomForm.floor} onChange={(e) => setRoomForm((p) => ({ ...p, floor: parseInt(e.target.value || "1", 10) }))} />
              <select className="rounded-lg border border-slate-200 px-3 py-2 text-sm" value={roomForm.category_id || ""} onChange={(e) => setRoomForm((p) => ({ ...p, category_id: parseInt(e.target.value || "0", 10) }))}>
                <option value="">Categoría</option>
                {(categoriesQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <input className="rounded-lg border border-slate-200 px-3 py-2 text-sm md:col-span-2" placeholder="Notas" value={roomForm.notes ?? ""} onChange={(e) => setRoomForm((p) => ({ ...p, notes: e.target.value }))} />
              <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3 md:col-span-4">
                <legend className="px-1 text-xs font-semibold text-slate-700">Prioridad blanda de asignación</legend>
                <p className="text-xs text-slate-500">Estas preferencias solo desempatan después de ocupación y continuidad; no bloquean la habitación para otros huéspedes.</p>
                <div className="flex flex-wrap gap-3">
                  {allocationChannelGroups.map((option) => (
                    <label key={option.value} className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={roomForm.allocation_priority_channel_groups.includes(option.value)}
                        onChange={(event) => setRoomForm((current) => ({
                          ...current,
                          allocation_priority_channel_groups: event.target.checked
                            ? [...new Set([...current.allocation_priority_channel_groups, option.value])]
                            : current.allocation_priority_channel_groups.filter((group) => group !== option.value)
                        }))}
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
                {permissionsKnown && hasPermission("company:read") && (
                  <div className="flex max-h-24 flex-wrap gap-3 overflow-auto border-t border-slate-100 pt-2">
                    {(companiesQuery.data ?? []).map((company) => (
                      <label key={company.id} className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={roomForm.allocation_priority_company_ids.includes(company.id)}
                          onChange={(event) => setRoomForm((current) => ({
                            ...current,
                            allocation_priority_company_ids: event.target.checked
                              ? [...new Set([...current.allocation_priority_company_ids, company.id])]
                              : current.allocation_priority_company_ids.filter((id) => id !== company.id)
                          }))}
                        />
                        {company.display_name}
                      </label>
                    ))}
                    {companiesQuery.isError && <p className="text-xs text-rose-700">No se pudieron cargar las empresas.</p>}
                  </div>
                )}
              </fieldset>
              <button type="button" className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60 md:col-span-2" disabled={createRoomMutation.isPending || !roomForm.room_number || !roomForm.category_id} onClick={() => void createRoomMutation.mutateAsync(roomForm).catch(() => undefined)}>
                {createRoomMutation.isPending ? "Guardando..." : "Agregar habitación"}
              </button>
            </div>
            <div className="mt-4 grid gap-2 md:grid-cols-3">
              {(roomsQuery.data ?? []).map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                  {editingRoomId === r.id ? (
                    <div className="space-y-2">
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" value={String(collaborativeRoom.draftValues.room_number ?? roomEdit.room_number ?? r.room_number)} onChange={(e) => handleRoomEditField("room_number", e.target.value)} onFocus={() => collaborativeRoom.focusField("room_number")} onBlur={() => collaborativeRoom.blurField("room_number")} />
                      <div className="grid grid-cols-2 gap-2">
                        <input type="number" className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" value={Number(collaborativeRoom.draftValues.floor ?? roomEdit.floor ?? r.floor)} onChange={(e) => handleRoomEditField("floor", parseInt(e.target.value || "1", 10))} onFocus={() => collaborativeRoom.focusField("floor")} onBlur={() => collaborativeRoom.blurField("floor")} />
                        <select className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" value={Number(collaborativeRoom.draftValues.category_id ?? roomEdit.category_id ?? r.category_id)} onChange={(e) => handleRoomEditField("category_id", parseInt(e.target.value, 10))} onFocus={() => collaborativeRoom.focusField("category_id")} onBlur={() => collaborativeRoom.blurField("category_id")}>
                          {(categoriesQuery.data ?? []).map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <select className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" value={roomEdit.status ?? r.status} onChange={(e) => setRoomEdit((p) => ({ ...p, status: e.target.value as RoomStatus }))}>
                          {roomStatuses.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                        <label className="flex items-center gap-2 text-xs text-slate-700">
                          <input type="checkbox" checked={roomEdit.is_active ?? r.is_active} onChange={(e) => setRoomEdit((p) => ({ ...p, is_active: e.target.checked }))} />
                          Activa
                        </label>
                      </div>
                      <fieldset className="space-y-2 rounded-lg border border-slate-200 p-2">
                        <legend className="px-1 text-xs font-semibold text-slate-700">Prioridad blanda</legend>
                        <div className="flex flex-wrap gap-3">
                          {allocationChannelGroups.map((option) => (
                            <label key={option.value} className="flex items-center gap-2 text-xs text-slate-700">
                              <input
                                type="checkbox"
                                checked={(roomEdit.allocation_priority_channel_groups ?? r.allocation_priority_channel_groups ?? []).includes(option.value)}
                                onChange={(event) => setRoomEdit((current) => {
                                  const groups = current.allocation_priority_channel_groups ?? r.allocation_priority_channel_groups ?? [];
                                  return {
                                    ...current,
                                    allocation_priority_channel_groups: event.target.checked
                                      ? [...new Set([...groups, option.value])]
                                      : groups.filter((group) => group !== option.value)
                                  };
                                })}
                              />
                              {option.label}
                            </label>
                          ))}
                        </div>
                        {permissionsKnown && hasPermission("company:read") && (
                          <div className="flex max-h-24 flex-wrap gap-3 overflow-auto border-t border-slate-100 pt-2">
                            {(companiesQuery.data ?? []).map((company) => (
                              <label key={company.id} className="flex items-center gap-2 text-xs text-slate-700">
                                <input
                                  type="checkbox"
                                  checked={(roomEdit.allocation_priority_company_ids ?? r.allocation_priority_company_ids ?? []).includes(company.id)}
                                  onChange={(event) => setRoomEdit((current) => {
                                    const ids = current.allocation_priority_company_ids ?? r.allocation_priority_company_ids ?? [];
                                    return {
                                      ...current,
                                      allocation_priority_company_ids: event.target.checked
                                        ? [...new Set([...ids, company.id])]
                                        : ids.filter((id) => id !== company.id)
                                    };
                                  })}
                                />
                                {company.display_name}
                              </label>
                            ))}
                          </div>
                        )}
                      </fieldset>
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" placeholder="Notas" value={String(collaborativeRoom.draftValues.notes ?? roomEdit.notes ?? r.notes ?? "")} onChange={(e) => handleRoomEditField("notes", e.target.value || null)} onFocus={() => collaborativeRoom.focusField("notes")} onBlur={() => collaborativeRoom.blurField("notes")} />
                      {collaborativeRoom.status !== "idle" && (
                        <div className="rounded-lg border border-sky-200 bg-sky-50 p-2 text-xs text-sky-900" role="status">
                          <p>
                            {collaborativeRoom.status === "connected"
                              ? `Coedición conectada${collaborativeRoom.peers.length ? ` · ${collaborativeRoom.peers.length} usuario(s) más` : ""}`
                              : collaborativeRoom.status === "saving"
                                ? "Guardando cambios..."
                                : collaborativeRoom.status === "conflict"
                                  ? "Conflicto pendiente"
                                  : collaborativeRoom.status === "degraded"
                                    ? "Coedición degradada"
                                    : "Conectando..."}
                          </p>
                          {collaborativeRoom.peers.filter((peer) => peer.fields.length > 0).map((peer) => (
                            <p key={peer.connectionId} className="mt-1">Otro usuario está editando: {peer.fields.join(", ")}</p>
                          ))}
                        </div>
                      )}
                      {Object.values(collaborativeRoom.conflicts).map((conflict) => (
                        <div key={conflict.field} className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-950" data-testid={`room-conflict-${conflict.field}`}>
                          <p className="font-semibold">Conflicto en {conflict.field}</p>
                          <p>Propio: {String(conflict.localValue ?? "(vacío)")}</p>
                          <p>Remoto: {String(conflict.remoteValue ?? "(vacío)")}</p>
                          <div className="mt-1 flex gap-2">
                            <button type="button" className="rounded border border-amber-300 bg-white px-2 py-1 font-semibold" onClick={() => collaborativeRoom.keepMine(conflict.field)}>Conservar el mío</button>
                            <button type="button" className="rounded border border-amber-300 bg-white px-2 py-1 font-semibold" onClick={() => collaborativeRoom.useRemote(conflict.field)}>Usar remoto</button>
                          </div>
                        </div>
                      ))}
                      <div className="flex gap-2">
                        <button type="button" className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white" disabled={updateRoomMutation.isPending || collaborativeRoom.isSaving} onClick={() => void handleSaveRoom(r.id)}>Guardar</button>
                        <button type="button" className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700" onClick={() => { setEditingRoomId(null); setRoomEdit({}); }}>Cancelar</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-semibold text-slate-900">Hab {r.room_number} · Piso {r.floor}</p>
                          {r.category && <p className="text-xs text-slate-600">Categoría: {r.category.name}</p>}
                          <p className="text-xs text-slate-500">Estado: {r.status}</p>
                          {(r.allocation_priority_channel_groups.length > 0 || r.allocation_priority_company_ids.length > 0) && (
                            <p className="text-xs text-indigo-700">
                              Prioridad de reserva: {[...r.allocation_priority_channel_groups, ...r.allocation_priority_company_ids.map((id) => (companiesQuery.data ?? []).find((company) => company.id === id)?.display_name).filter((name): name is string => Boolean(name))].join(", ")}
                            </p>
                          )}
                          {r.notes && <p className="text-xs text-slate-500">Notas: {r.notes}</p>}
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <button type="button" className="rounded-lg border border-slate-200 px-3 py-1 text-xs font-semibold text-slate-700" onClick={() => { setEditingRoomId(r.id); setRoomEdit({}); }}>Editar</button>
                          {canDeleteRooms && (
                            <button
                              type="button"
                              className="rounded-lg border border-rose-200 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                              onClick={() => {
                                setRoomDeleteState({ roomId: r.id, blockingReservations: [], requiresFinalConfirmation: false });
                                setRoomMoveDestinations({});
                                setError(null);
                              }}
                            >
                              Eliminar
                            </button>
                          )}
                        </div>
                      </div>

                      {roomDeleteState?.roomId === r.id && (
                        <div className="mt-3 space-y-3 rounded-lg border border-rose-200 bg-rose-50 p-3">
                          <div>
                            <p className="text-sm font-semibold text-rose-900">¿Eliminar la habitación {r.room_number}?</p>
                            <p className="mt-1 text-xs text-rose-800">El historial de reservas se conserva.</p>
                          </div>

                          {!roomDeleteState.requiresFinalConfirmation ? (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                                disabled={deleteRoomMutation.isPending}
                                onClick={() => void deleteRoomMutation.mutateAsync(r.id).catch(() => undefined)}
                              >
                                {deleteRoomMutation.isPending ? "Eliminando..." : "Sí, eliminar"}
                              </button>
                              <button
                                type="button"
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700"
                                onClick={() => {
                                  setRoomDeleteState(null);
                                  setRoomMoveDestinations({});
                                  setError(null);
                                }}
                              >
                                Cancelar
                              </button>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {roomDeleteState.blockingReservations.length > 0 ? (
                                <p className="text-xs text-rose-800">No se puede eliminar hasta reubicar las reservas activas o futuras.</p>
                              ) : (
                                /* Every blocker was relocated in this panel: saying "no se puede"
                                   next to an enabled delete button contradicts itself. */
                                <p className="text-xs text-emerald-800">Ya no quedan reservas en esta habitación. Podés eliminarla.</p>
                              )}

                              <div className="space-y-2">
                                {roomDeleteState.blockingReservations.map((reservation) => {
                                  const fromCategory = roomCategoryById.get(reservation.category_id);
                                  const selectedDestination = roomDeleteMoveDestinations.find(
                                    (destination) => destination.id === Number(roomMoveDestinations[reservation.id])
                                  );
                                  const selectedDestinationBlockedReason = selectedDestination
                                    ? moveBlockedReason(
                                        fromCategory,
                                        roomCategoryById.get(selectedDestination.category_id),
                                        hasPermission
                                      )
                                    : null;

                                  return (
                                    <div key={reservation.id} className="space-y-2 rounded-lg border border-rose-200 bg-white p-3">
                                      <div>
                                        <p className="text-sm font-semibold text-slate-900">{reservation.confirmation_code} · {reservation.guest_name}</p>
                                        <p className="text-xs text-slate-600">{reservation.check_in_date} al {reservation.check_out_date}</p>
                                      </div>
                                      <div className="flex flex-wrap gap-2">
                                        <select
                                          className="min-w-48 flex-1 rounded-lg border border-slate-200 px-3 py-1 text-xs"
                                          value={roomMoveDestinations[reservation.id] ?? ""}
                                          disabled={movingReservationId === reservation.id}
                                          onChange={(event) => setRoomMoveDestinations((current) => ({
                                            ...current,
                                            [reservation.id]: event.target.value
                                          }))}
                                        >
                                          <option value="">Elegí una habitación destino</option>
                                          {roomDeleteMoveDestinations.map((destination) => {
                                            const blockedReason = moveBlockedReason(
                                              fromCategory,
                                              roomCategoryById.get(destination.category_id),
                                              hasPermission
                                            );
                                            return (
                                              <option key={destination.id} value={destination.id} disabled={Boolean(blockedReason)}>
                                                Hab {destination.room_number} · Piso {destination.floor}{blockedReason ? ` — ${blockedReason}` : ""}
                                              </option>
                                            );
                                          })}
                                        </select>
                                        <button
                                          type="button"
                                          className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
                                          disabled={
                                            movingReservationId === reservation.id ||
                                            !selectedDestination ||
                                            Boolean(selectedDestinationBlockedReason)
                                          }
                                          onClick={() => {
                                            if (!selectedDestination) {
                                              setError("Elegí una habitación destino para reubicar la reserva.");
                                              return;
                                            }
                                            if (selectedDestinationBlockedReason) {
                                              setError(selectedDestinationBlockedReason);
                                              return;
                                            }
                                            void moveBlockingReservationMutation.mutateAsync({
                                              reservationId: reservation.id,
                                              reservationVersion: reservation.version,
                                              toRoomId: selectedDestination.id
                                            }).catch(() => undefined);
                                          }}
                                        >
                                          {movingReservationId === reservation.id ? "Reubicando..." : "Reubicar"}
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              {roomMovePermissionBlockers.length > 0 && (
                                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                                  <p className="font-semibold">No tenés permisos para reubicar algunas reservas.</p>
                                  <ul className="mt-1 list-disc space-y-1 pl-4">
                                    {roomMovePermissionBlockers.map((blocker) => (
                                      <li key={blocker.confirmationCode}>
                                        Reserva {blocker.confirmationCode}: {blocker.missingPermissions.map((permission) => `${permission.reason} (${permission.code})`).join(", ")}. Necesitás que alguien con ese permiso la reubique.
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {roomDeleteState.blockingReservations.length === 0 && (
                                <button
                                  type="button"
                                  className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                                  disabled={deleteRoomMutation.isPending}
                                  onClick={() => void deleteRoomMutation.mutateAsync(r.id).catch(() => undefined)}
                                >
                                  {deleteRoomMutation.isPending ? "Eliminando..." : "Eliminar habitación definitivamente"}
                                </button>
                              )}

                              <button
                                type="button"
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700"
                                onClick={() => {
                                  setRoomDeleteState(null);
                                  setRoomMoveDestinations({});
                                  setError(null);
                                }}
                              >
                                Cancelar
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-3">
            {updateConfigMutation.isError && <p className="text-sm text-rose-700">No se pudo guardar.</p>}
            {updateConfigMutation.isSuccess && <p className="text-sm text-emerald-700">Cambios guardados.</p>}
            <button
              type="submit"
              formNoValidate
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
              disabled={updateConfigMutation.isPending}
            >
              Guardar cambios
            </button>
          </div>
        </form>
      )}

      <TarifasPromocionesPagosSection />
    </div>
  );
}

function TarifasPromocionesPagosSection() {
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Tarifas, promociones y pagos</h2>
          <p className="text-sm text-slate-600">
            El calendario de tarifas y el generador de promociones sin código viven en pantallas propias; acá se
            configuran los recargos y descuentos por medio de pago que se aplican junto con ellas.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/operacion/tarifas"
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Ir a Tarifas
          </Link>
          <Link
            to="/operacion/promociones"
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          >
            Ir a Promociones
          </Link>
        </div>
      </div>
      <TaxPoliciesCard />
      <PaymentSurchargesCard />
    </section>
  );
}

function PaymentSurchargesCard() {
  const surchargesQuery = usePaymentSurcharges();
  const { createMutation, deactivateMutation } = usePaymentSurchargeMutations();
  const [method, setMethod] = useState<string>("mercado_pago");
  const [type, setType] = useState<PaymentSurchargeType>("percentage");
  const [amount, setAmount] = useState<string>("");
  const [formError, setFormError] = useState<string | null>(null);

  const active = (surchargesQuery.data ?? []).filter((s) => s.is_active);
  const formatAmount = (amount: string | number) => {
    const numericAmount = Number(amount);
    return Number.isFinite(numericAmount) ? String(numericAmount) : String(amount);
  };

  const handleAdd = async () => {
    setFormError(null);
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 0) {
      setFormError("Ingresá un valor válido.");
      return;
    }
    try {
      await createMutation.mutateAsync({ payment_method: method, surcharge_type: type, amount: value });
      setAmount("");
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "No se pudo guardar el recargo.");
    }
  };

  const handleDeactivate = async (id: number) => {
    try {
      await deactivateMutation.mutateAsync(id);
    } catch {
      // The shared mutation hook reports the API error to the surrounding UI.
    }
  };

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Recargos por medio de pago</h2>
        <p className="text-sm text-slate-600">
          Se aplican sobre el monto del cobro (fijo o porcentaje) y quedan como línea separada. El cobro en efectivo
          se registra en la caja por el monto bruto.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-4 sm:items-end">
        <label className="text-sm font-semibold text-slate-700">
          Medio
          <select className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={method} onChange={(e) => setMethod(e.target.value)}>
            {surchargeMethodOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Tipo
          <select className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={type} onChange={(e) => setType(e.target.value as PaymentSurchargeType)}>
            <option value="percentage">Porcentaje (%)</option>
            <option value="fixed">Monto fijo</option>
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700">
          {type === "percentage" ? "Porcentaje" : "Monto"}
          <input type="number" min={0} step="0.01" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={type === "percentage" ? "Ej. 10" : "Ej. 500"} />
        </label>
        <button type="button" onClick={handleAdd} disabled={createMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
          {createMutation.isPending ? "Guardando..." : "Agregar recargo"}
        </button>
      </div>
      {formError && <p className="text-sm text-rose-700">{formError}</p>}

      <div className="space-y-2">
        {surchargesQuery.isLoading ? (
          <p className="text-sm text-slate-600">Cargando recargos...</p>
        ) : active.length === 0 ? (
          <p className="text-sm text-slate-500">No hay recargos configurados.</p>
        ) : (
          active.map((s) => (
            <div key={s.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <span className="text-slate-800">
                <strong>{surchargeMethodLabel(s.payment_method)}</strong>:{" "}
                {s.surcharge_type === "percentage" ? `${formatAmount(s.amount)}%` : `$${formatAmount(s.amount)}`}
              </span>
              <button type="button" onClick={() => void handleDeactivate(s.id)} disabled={deactivateMutation.isPending} className="rounded-lg border border-rose-200 px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60">
                Quitar
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default SettingsHotelPage;
