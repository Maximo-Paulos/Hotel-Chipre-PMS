import { apiFetch, type SessionLike } from "./client";
import type { DepositPolicyRules } from "./depositPolicy";

export type FxRoundingPolicy = "round_up" | "round_down" | "nearest_ten" | "exact" | "keep_remainder";

export type HotelConfig = {
  id: number;
  hotel_name: string;
  has_elevator?: boolean | null;
  fiscal_legal_name?: string | null;
  fiscal_tax_id?: string | null;
  fiscal_vat_condition?: "responsable_inscripto" | "monotributo" | "exento" | "consumidor_final" | "no_responsable" | "otro" | null;
  fiscal_address?: string | null;
  fiscal_point_of_sale?: number | null;
  hotel_timezone: string;
  check_in_time?: string | null;
  check_out_time?: string | null;
  default_currency: string;
  fx_conversion_rate_type: "oficial" | "blue";
  fx_usd_to_ars_rate_type: "oficial" | "blue";
  fx_ars_to_usd_rate_type: "oficial" | "blue";
  fx_usd_to_ars_rate_side: "compra" | "venta";
  fx_ars_to_usd_rate_side: "compra" | "venta";
  fx_rounding_policy: FxRoundingPolicy;
  fx_display_rate_types: Array<"oficial" | "blue">;
  deposit_percentage: number;
  deposit_policy_rules?: DepositPolicyRules | null;
  deposit_policy_configured: boolean;
  checkin_payment_policy: "deposit" | "total" | "free";
  checkin_reservation_status_policy: "partial_checkin" | "checked_in_on_first_guest";
  free_cancellation_hours: number;
  cancellation_penalty_percentage: number;
  enable_full_payment: boolean;
  enable_deposit_payment: boolean;
  enable_cash: boolean;
  enable_mercado_pago: boolean;
  enable_paypal: boolean;
  enable_credit_card: boolean;
  enable_debit_card: boolean;
  enable_bank_transfer: boolean;
  bank_transfer_alias?: string | null;
  bank_transfer_cbu?: string | null;
  bank_transfer_holder?: string | null;
  bank_transfer_bank?: string | null;
  enable_booking_sync: boolean;
  enable_expedia_sync: boolean;
  enable_despegar_sync: boolean;
  allow_cancellation_after_checkin: boolean;
  languages: string[];
  jurisdiction_code: string;
  interface_language: string;
  allow_overbooking?: boolean;
  no_show_cutoff_hours?: number;
  manual_rate_min_adjustment_pct?: string | number | null;
  manual_rate_max_adjustment_pct?: string | number | null;
  require_document_for_checkin: boolean;
  require_terms_acceptance: boolean;
  extra_policies?: string | null;
  updated_at?: string | null;
};

export type HotelConfigUpdate = Partial<HotelConfig>;

export type HotelInterfaceLanguage = {
  interface_language: "es" | "en";
};

export type BusinessClock = {
  hotel_id: number;
  business_date: string;
  hotel_timezone: string;
  simulation_enabled: boolean;
};

export const getHotelConfig = (session?: SessionLike) =>
  apiFetch<HotelConfig>("/api/config/", { session, method: "GET" });

export const getHotelInterfaceLanguage = (session?: SessionLike) =>
  apiFetch<HotelInterfaceLanguage>("/api/config/interface-language", { session, method: "GET" });

export const getBusinessClock = (session?: SessionLike) =>
  apiFetch<BusinessClock>("/api/config/business-clock", { session, method: "GET" });

export const advanceBusinessClock = (session?: SessionLike) =>
  apiFetch<BusinessClock>("/api/config/business-clock/advance", { session, method: "POST" });

export const updateHotelConfig = (payload: HotelConfigUpdate, session?: SessionLike) =>
  apiFetch<HotelConfig>("/api/config/", { session, method: "PATCH", data: payload });
