---
kind: checkpoint
scope: project
status: confirmed
agent: claude
created_at: 2026-12-02T17:30:00Z
project: hotel-chipre-pms
code_sha: 11686c7f
---

# Reconfirmación de llegada (72 h antes)

## Qué hace

Recepción abre la ficha de una reserva pendiente, señada o pagada y toca «Preparar mensaje». El PMS arma un link firmado (`/reconfirmar#t=<token>`) y el texto de WhatsApp; el envío lo hace recepción con su propio WhatsApp (`wa.me`), así que el PMS no llama a ningún tercero. El huésped elige «Llego» (con hora opcional, que va a `arrival_time_hint`), «Necesito cambiar la fecha» o «Cancelo» (nota opcional). Cambio y cancelación son **pedidos**: no se cancela ni se mueve nada solo; recepción usa los flujos de siempre y la política de cancelación sigue aplicando. La ficha muestra la respuesta, la hora y la nota.

## Diseño

- Token: `hotel_id.reservation_id.vencimiento.HMAC-SHA256` (16 bytes, base64url), válido hasta el día de salida. Sin tabla de tokens; el contexto RLS se fija desde el `hotel_id` verificado. El token va en el fragmento para no quedar en logs.
- Columnas nuevas en `reservations`: `reconfirmation_sent_at`, `reconfirmation_response`, `reconfirmation_responded_at`, `reconfirmation_note`; CHECK de valores en PostgreSQL (`20261202_reservation_reconfirmation`).
- La respuesta del huésped sube `version` de la reserva y deja auditoría con `source = guest_reconfirmation`. Límite: 10 respuestas cada 15 min por reserva.
- La página `/reconfirmar` no restaura la sesión del personal al montar (evita un 401 inútil).

## Validación (2026-12-02)

- `tests/test_reservation_reconfirmation.py`: 7 tests (firma alterada, vencimiento, otro hotel → 404, pedido de cancelación sin cancelar, reserva cerrada → 409, entradas inválidas → 422).
- Migración: up/down/up en PostgreSQL 16 (contenedor temporal, ya borrado); constraint presente.
- Frontend: typecheck, lint, `npm test` (189/189) y build en verde.
- Punta a punta con Playwright contra backend local + PostgreSQL 16: panel en la ficha (preparar, link `wa.me` con el mensaje), página del huésped con «Llego 18:30» y cambio a «Cancelo» con nota, la ficha muestra «Pidió cancelar» y la nota, link adulterado → mensaje de link inválido. Escritorio 1440 px y celular 390 px, sin desborde horizontal.

## Pendiente / límites

- `needs-verification`: QA cloud en preview después del despliegue; RLS en PostgreSQL se probó por diseño (mismo patrón que la API pública de reservas), no con un rol sin bypass.
- No hay evento en tiempo real: recepción ve la respuesta al reabrir la ficha.
- No hay recordatorio automático a las 72 h: hoy recepción decide cuándo enviar. Un aviso en el dashboard («llegan en 3 días sin reconfirmar») es el próximo paso natural.
- Preexistente en `main`: `20261104_cash_change_settlement` falla en una base SQLite nueva.
