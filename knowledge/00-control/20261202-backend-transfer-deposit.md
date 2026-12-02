---
kind: checkpoint
scope: project
status: confirmed
agent: backend-engineer
created_at: 2026-12-02T18:00:00Z
project: hotel-chipre-pms
code_sha: 11686c7f
---

# Seña por transferencia con comprobante del huésped

## Decisión

El dueño pidió reducir la dependencia de Mercado Pago para cobrar señas. La seña por transferencia queda como camino principal: el huésped transfiere desde su banco o billetera al alias/CBU del hotel y sube el comprobante. El PMS nunca cobra, retiene ni mueve dinero; registra el pago recién cuando recepción aprueba el comprobante con el flujo existente de `PaymentProof`.

## Cambio

- `hotel_configuration` suma `bank_transfer_alias`, `bank_transfer_cbu`, `bank_transfer_holder` y `bank_transfer_bank` (migración `20261202_bank_transfer_deposit`, sobre `20261202_reservation_reconfirmation`). Se editan en Configuración del hotel cuando Transferencia está activa. El CBU/CVU valida 22 dígitos, sin dígito verificador.
- `app/services/transfer_deposit_service.py`: link firmado con HMAC (hotel, reserva, vence en el check-out), monto pendiente (seña o saldo) y texto de WhatsApp.
- `app/api/transfer_deposits.py`: `POST /api/reservations/{id}/transfer-deposit-link` (permiso `cash:operate`), `GET /api/public/transfer-deposits/{token}` y `POST /api/public/transfer-deposits/{token}/proof` (límite de 5 comprobantes por hora y reserva). La cuenta bancaria solo se muestra mientras haya saldo por pagar.
- Frontend: página pública `/pagar-sena#t=...`, panel en la ficha de la reserva (preparar mensaje, ver, aprobar o rechazar comprobantes) y campos en `SettingsHotelPage`.

## Validación

- `tests/test_transfer_deposit.py`: 8 pruebas (validación de cuenta, token adulterado o vencido, link del personal, cuenta sin configurar, aislamiento entre hoteles, subida del huésped y aprobación con registro del pago, sobrepago e imagen inválida, reserva cerrada).
- Migración up/down/up en PostgreSQL 16.15 aislado (perfil `hcpms-codex-qa`).
- Frontend: typecheck, lint, 189 pruebas de nodo y build.
- Navegador local (Playwright, 1440 y 390 px): cuenta cargada desde Configuración, mensaje preparado, comprobante subido desde la página del huésped y aprobado desde la ficha; el saldo pasó de 45.000 de seña a 105.000 restantes.
- Suite backend completa: 69 fallos antes de declarar las rutas públicas; los mismos 69 corridos sobre `main` limpio (`53038292`) dan 68 fallos, todos preexistentes. El único nuevo era `test_route_security_guardrail`, resuelto agregando `/api/public/transfer-deposits/*` (y la misma línea de reconfirmación que trae `feat/reconfirmacion-72h`) a la lista de rutas públicas.

## Límites

- Sin aviso al personal cuando llega un comprobante: se ve al abrir la reserva.
- Firma HMAC duplicada con la de la reconfirmación; unificar cuando ambas ramas estén en `main`.
- `needs-verification`: retest en cloud después de integrar; confirmar con el contador si conviene ofrecer descuento por pago con transferencia.
