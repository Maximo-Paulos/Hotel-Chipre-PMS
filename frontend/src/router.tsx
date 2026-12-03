import { lazy, useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { createBrowserRouter, Navigate, useLocation, useRouteError } from "react-router-dom";

import { isAppHostname, resolveAppLocation, resolveSiteLocation } from "./config/publicUrls";
import { useOnboardingStatus } from "./hooks/useOnboardingStatus";
import { useSession } from "./state/session";
import { PermissionGate } from "./components/PermissionGate";
import { createCacheBustedReloadUrl, isStaleBundleLoadError } from "./utils/routeLoadError.mjs";

function RouteLoadError() {
  const error = useRouteError();
  const { t } = useTranslation("common");
  const staleBundle = isStaleBundleLoadError(error);

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 px-6 py-12 text-slate-900">
      <div role="alert" aria-live="assertive">
        <h1 className="text-2xl font-semibold">
          {t(staleBundle ? "routeLoadError.staleBundle.title" : "routeLoadError.generic.title")}
        </h1>
        <p className="mt-2 text-sm text-slate-700">
          {t(staleBundle ? "routeLoadError.staleBundle.description" : "routeLoadError.generic.description")}
        </p>
      </div>
      <button
        type="button"
        onClick={() => window.location.replace(createCacheBustedReloadUrl(window.location.href))}
        className="min-h-11 w-fit rounded-lg bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {t("routeLoadError.reload")}
      </button>
    </main>
  );
}

const AppShell = lazy(() =>
  import("./ui/AppShell").then((module) => ({ default: module.AppShell }))
);
const ContactPage = lazy(() =>
  import("./views/public/ContactPage").then((module) => ({ default: module.ContactPage }))
);
const FaqPage = lazy(() =>
  import("./views/public/FaqPage").then((module) => ({ default: module.FaqPage }))
);
const FunctionsPage = lazy(() =>
  import("./views/public/FunctionsPage").then((module) => ({ default: module.FunctionsPage }))
);
const MarketingHomePage = lazy(() =>
  import("./views/public/MarketingHomePage").then((module) => ({ default: module.MarketingHomePage }))
);
const MarketingNotFoundPage = lazy(() =>
  import("./views/public/MarketingNotFoundPage").then((module) => ({ default: module.MarketingNotFoundPage }))
);
const PmsHoteleroPage = lazy(() =>
  import("./views/public/PmsHoteleroPage").then((module) => ({ default: module.PmsHoteleroPage }))
);
const PricingPageView = lazy(() =>
  import("./views/public/PricingPage").then((module) => ({ default: module.PricingPage }))
);
const PrivacyPage = lazy(() =>
  import("./views/public/PrivacyPage").then((module) => ({ default: module.PrivacyPage }))
);
const SoftwareParaHotelesPage = lazy(() =>
  import("./views/public/SoftwareParaHotelesPage").then((module) => ({ default: module.SoftwareParaHotelesPage }))
);
const TermsPage = lazy(() =>
  import("./views/public/TermsPage").then((module) => ({ default: module.TermsPage }))
);
const ThankYouPage = lazy(() =>
  import("./views/public/ThankYouPage").then((module) => ({ default: module.ThankYouPage }))
);
const MasterAdminProtectedShell = lazy(() =>
  import("./master_admin/layout").then((module) => ({ default: module.MasterAdminProtectedShell }))
);
const MasterAdminRoot = lazy(() =>
  import("./master_admin/layout").then((module) => ({ default: module.MasterAdminRoot }))
);

// Marketing pages load on demand; the build plugin still emits route metadata
// into each marketing HTML document.

// Auth/public app-host pages: no SEO need, safe to lazy-load.
const LoginPage = lazy(() => import("./views/public/LoginPage").then((m) => ({ default: m.LoginPage })));
const RegisterOwnerPage = lazy(() =>
  import("./views/public/RegisterOwnerPage").then((m) => ({ default: m.RegisterOwnerPage }))
);
const ForgotPasswordPage = lazy(() =>
  import("./views/public/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage }))
);
const ResetPasswordPage = lazy(() =>
  import("./views/public/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage }))
);
const AcceptInvitationPage = lazy(() =>
  import("./views/public/AcceptInvitationPage").then((m) => ({ default: m.AcceptInvitationPage }))
);
const VerifyEmailPage = lazy(() =>
  import("./views/public/VerifyEmailPage").then((m) => ({ default: m.VerifyEmailPage }))
);
const ReconfirmationPage = lazy(() =>
  import("./views/public/ReconfirmationPage").then((m) => ({ default: m.ReconfirmationPage }))
);
const TransferDepositPage = lazy(() =>
  import("./views/public/TransferDepositPage").then((m) => ({ default: m.TransferDepositPage }))
);

// Protected app pages.
const CashRegisterPage = lazy(() =>
  import("./views/protected/CashRegisterPage").then((m) => ({ default: m.CashRegisterPage }))
);
const CompaniesPage = lazy(() =>
  import("./views/protected/CompaniesPage").then((m) => ({ default: m.CompaniesPage }))
);
const DashboardPage = lazy(() =>
  import("./views/protected/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const GuestsPage = lazy(() => import("./views/protected/GuestsPage").then((m) => ({ default: m.GuestsPage })));
const LaundryPage = lazy(() => import("./views/protected/LaundryPage").then((m) => ({ default: m.LaundryPage })));
const OccupancyPlanningPage = lazy(() =>
  import("./views/protected/OccupancyPlanningPage").then((m) => ({ default: m.OccupancyPlanningPage }))
);
const AllocationPage = lazy(() =>
  import("./views/protected/AllocationPage").then((m) => ({ default: m.AllocationPage }))
);
const RateCalendarPage = lazy(() =>
  import("./views/protected/RateCalendarPage").then((m) => ({ default: m.RateCalendarPage }))
);
const PromotionsPage = lazy(() =>
  import("./views/protected/PromotionsPage").then((m) => ({ default: m.PromotionsPage }))
);
const ReservationsPage = lazy(() =>
  import("./views/protected/ReservationsPage").then((m) => ({ default: m.ReservationsPage }))
);
const ReportsPage = lazy(() => import("./views/protected/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const OperationalAuditPage = lazy(() => import("./views/protected/OperationalAuditPage").then((m) => ({ default: m.OperationalAuditPage })));
const OperationalTasksPage = lazy(() => import("./views/protected/OperationalTasksPage").then((m) => ({ default: m.OperationalTasksPage })));
const WhatsAppInboxPage = lazy(() => import("./views/protected/WhatsAppInboxPage").then((m) => ({ default: m.WhatsAppInboxPage })));
const RoomsPage = lazy(() => import("./views/protected/RoomsPage").then((m) => ({ default: m.RoomsPage })));
const HousekeepingTodayPage = lazy(() => import("./views/protected/HousekeepingTodayPage").then((m) => ({ default: m.HousekeepingTodayPage })));
const SettingsAssistantPage = lazy(() => import("./views/protected/SettingsAssistantPage"));
const SettingsSubscriptionPage = lazy(() => import("./views/protected/SettingsSubscriptionPage"));
const SettingsConnectionsPage = lazy(() =>
  import("./views/protected/SettingsConnectionsPage").then((m) => ({ default: m.SettingsConnectionsPage }))
);
const SettingsWhatsAppPage = lazy(() =>
  import("./views/protected/SettingsWhatsAppPage").then((m) => ({ default: m.SettingsWhatsAppPage }))
);
const SettingsHotelPage = lazy(() => import("./views/protected/SettingsHotelPage"));
const SettingsNotificationsPage = lazy(() => import("./views/protected/SettingsNotificationsPage"));
const SettingsSecurityPage = lazy(() =>
  import("./views/protected/SettingsSecurityPage").then((m) => ({ default: m.SettingsSecurityPage }))
);
const SettingsMySecurityPage = lazy(() =>
  import("./views/protected/SettingsMySecurityPage").then((m) => ({ default: m.SettingsMySecurityPage }))
);
const SettingsSessionsPage = lazy(() =>
  import("./views/protected/SettingsSessionsPage").then((m) => ({ default: m.SettingsSessionsPage }))
);
const SettingsTestsPage = lazy(() => import("./views/protected/SettingsTestsPage"));
const SettingsUsersPage = lazy(() =>
  import("./views/protected/SettingsUsersPage").then((m) => ({ default: m.SettingsUsersPage }))
);
const SettingsApiKeysPage = lazy(() =>
  import("./views/protected/SettingsApiKeysPage").then((m) => ({ default: m.SettingsApiKeysPage }))
);
const SettingsPermissionsPage = lazy(() =>
  import("./views/protected/SettingsPermissionsPage").then((m) => ({ default: m.SettingsPermissionsPage }))
);
const StockPage = lazy(() => import("./views/protected/StockPage").then((m) => ({ default: m.StockPage })));
const WaitlistPage = lazy(() => import("./views/protected/WaitlistPage").then((m) => ({ default: m.WaitlistPage })));
const OnboardingWizard = lazy(() =>
  import("./views/onboarding/OnboardingWizard").then((m) => ({ default: m.OnboardingWizard }))
);

// Analytics pages all live in one file; Vite splits it into a single shared chunk
// loaded once on first visit to any /analytics/* route.
const AnalyticsHomePage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsHomePage }))
);
const AnalyticsRoomsPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsRoomsPage }))
);
const AnalyticsRoomDetailPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsRoomDetailPage }))
);
const AnalyticsCategoryDetailPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsCategoryDetailPage }))
);
const AnalyticsSegmentsPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsSegmentsPage }))
);
const AnalyticsCompanyDetailPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsCompanyDetailPage }))
);
const AnalyticsChannelsPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsChannelsPage }))
);
const AnalyticsOperationsPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsOperationsPage }))
);
const AnalyticsAIChatPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.AnalyticsAIChatPage }))
);
const RoomStateEventsPage = lazy(() =>
  import("./views/protected/analytics/AnalyticsPages").then((m) => ({ default: m.RoomStateEventsPage }))
);

// Master admin pages.
const MasterAdminAuditPage = lazy(() =>
  import("./master_admin/pages/AuditPage").then((m) => ({ default: m.MasterAdminAuditPage }))
);
const MasterAdminPrivacyRetentionPage = lazy(() =>
  import("./master_admin/pages/PrivacyRetentionPage").then((m) => ({ default: m.MasterAdminPrivacyRetentionPage }))
);
const MasterAdminBillingPage = lazy(() =>
  import("./master_admin/pages/BillingPage").then((m) => ({ default: m.MasterAdminBillingPage }))
);
const MasterAdminDashboardPage = lazy(() =>
  import("./master_admin/pages/DashboardPage").then((m) => ({ default: m.MasterAdminDashboardPage }))
);
const MasterAdminEmailPage = lazy(() =>
  import("./master_admin/pages/EmailPage").then((m) => ({ default: m.MasterAdminEmailPage }))
);
const MasterAdminPricingPage = lazy(() =>
  import("./master_admin/pages/PricingPage").then((m) => ({ default: m.MasterAdminPricingPage }))
);
const MasterAdminLeadsPage = lazy(() =>
  import("./master_admin/pages/LeadsPage").then((m) => ({ default: m.MasterAdminLeadsPage }))
);
const MasterAdminLoginPage = lazy(() =>
  import("./master_admin/pages/LoginPage").then((m) => ({ default: m.MasterAdminLoginPage }))
);
const MasterAdminStripePage = lazy(() =>
  import("./master_admin/pages/StripePage").then((m) => ({ default: m.MasterAdminStripePage }))
);

const APP_HOST = isAppHostname();

function HostRedirect({ target, children }: { target: string; children: ReactNode }) {
  useEffect(() => {
    if (import.meta.env.DEV) return;
    if (typeof window !== "undefined" && window.location.href !== target) {
      window.location.replace(target);
    }
  }, [target]);

  return import.meta.env.DEV ? <>{children}</> : null;
}

function MarketingRedirect({ children }: { children: ReactNode }) {
  const location = useLocation();

  if (APP_HOST) {
    return (
      <HostRedirect
        target={resolveSiteLocation(location.pathname, location.search, location.hash)}
      >
        {children}
      </HostRedirect>
    );
  }
  return <>{children}</>;
}

function AppHostOnly({ children }: { children: ReactNode }) {
  const location = useLocation();

  if (!APP_HOST) {
    return (
      <HostRedirect
        target={resolveAppLocation(location.pathname, location.search, location.hash)}
      >
        {children}
      </HostRedirect>
    );
  }

  return <>{children}</>;
}

function OnboardingGate() {
  const { session } = useSession();
  const { data, isFetching } = useOnboardingStatus({ enabled: Boolean(session.accessToken) });
  // Keep the wizard mounted during mutation-triggered status refetches so
  // local form state and delivery feedback survive navigation between steps.
  if (isFetching && !data) return null;
  if (data?.completed) return <Navigate to="/dashboard" replace />;
  return <OnboardingWizard />;
}

const appRoutes = APP_HOST
  ? [
      {
        path: "/",
        element: <AppShell />,
        errorElement: <RouteLoadError />,
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },
          { path: "analytics", element: <PermissionGate anyPermission={["analytics:view"]}><AnalyticsHomePage /></PermissionGate> },
          { path: "analytics/rooms", element: <PermissionGate anyPermission={["analytics:advanced:view"]}><AnalyticsRoomsPage /></PermissionGate> },
          { path: "analytics/rooms/:roomId", element: <PermissionGate anyPermission={["analytics:advanced:view"]}><AnalyticsRoomDetailPage /></PermissionGate> },
          { path: "analytics/categories/:categoryId", element: <PermissionGate anyPermission={["analytics:advanced:view"]}><AnalyticsCategoryDetailPage /></PermissionGate> },
          { path: "analytics/segments", element: <PermissionGate anyPermission={["analytics:advanced:view"]}><AnalyticsSegmentsPage /></PermissionGate> },
          { path: "analytics/companies/:companyId", element: <PermissionGate anyPermission={["analytics:advanced:view"]}><AnalyticsCompanyDetailPage /></PermissionGate> },
          { path: "analytics/channels", element: <PermissionGate anyPermission={["analytics:advanced:view"]}><AnalyticsChannelsPage /></PermissionGate> },
          { path: "analytics/operations", element: <PermissionGate anyPermission={["reports:operational:view"]}><AnalyticsOperationsPage /></PermissionGate> },
          { path: "operacion/auditoria", element: <PermissionGate anyPermission={["operations:audit:view"]}><OperationalAuditPage /></PermissionGate> },
          { path: "operacion/tareas", element: <PermissionGate anyPermission={["operations:tasks:view", "operations:tasks:report", "operations:tasks:manage"]}><OperationalTasksPage /></PermissionGate> },
          { path: "operacion/limpieza-hoy", element: <PermissionGate anyPermission={["housekeeping:board_view"]}><HousekeepingTodayPage /></PermissionGate> },
          { path: "operacion/whatsapp", element: <PermissionGate anyPermission={["whatsapp:inbox:view"]}><WhatsAppInboxPage /></PermissionGate> },
          { path: "analytics/ai-chat", element: <PermissionGate anyPermission={["analytics:ai:view"]}><AnalyticsAIChatPage /></PermissionGate> },
          { path: "settings/companies", element: <PermissionGate anyPermission={["company:view"]}><CompaniesPage /></PermissionGate> },
          { path: "operacion/room-state-events", element: <PermissionGate anyPermission={["reports:operational:view"]}><RoomStateEventsPage /></PermissionGate> },
          { path: "dashboard", element: <PermissionGate anyPermission={["dashboard:view"]}><DashboardPage /></PermissionGate> },
          { path: "huespedes", element: <PermissionGate anyPermission={["guest:read"]}><GuestsPage /></PermissionGate> },
          { path: "reservas", element: <PermissionGate anyPermission={["reservation:read"]}><ReservationsPage /></PermissionGate> },
          { path: "operacion/planilla", element: <PermissionGate anyPermission={["occupancy:view"]}><OccupancyPlanningPage /></PermissionGate> },
          { path: "habitaciones", element: <PermissionGate anyPermission={["room:read"]}><RoomsPage /></PermissionGate> },
          { path: "caja", element: <PermissionGate anyPermission={["cash:view"]}><CashRegisterPage /></PermissionGate> },
          { path: "reportes", element: <PermissionGate anyPermission={["reports:operational:view"]}><ReportsPage /></PermissionGate> },
          { path: "operacion/asignacion", element: <PermissionGate anyPermission={["reservation:move"]}><AllocationPage /></PermissionGate> },
          { path: "operacion/lista-espera", element: <PermissionGate anyPermission={["waitlist:view"]}><WaitlistPage /></PermissionGate> },
          { path: "operacion/lavanderia", element: <PermissionGate anyPermission={["laundry:read", "laundry:discrepancy_approve"]}><LaundryPage /></PermissionGate> },
          { path: "operacion/stock", element: <PermissionGate anyPermission={["stock:read"]}><StockPage /></PermissionGate> },
          { path: "operacion/tarifas", element: <PermissionGate anyPermission={["rates:read"]}><RateCalendarPage /></PermissionGate> },
          { path: "operacion/promociones", element: <PermissionGate anyPermission={["promotions:read"]}><PromotionsPage /></PermissionGate> },
          { path: "onboarding/*", element: <PermissionGate anyPermission={["hotel_settings:update"]}><OnboardingGate /></PermissionGate> },
          { path: "settings", element: <PermissionGate anyPermission={["settings:users:view"]}><Navigate to="/settings/users" replace /></PermissionGate> },
          { path: "settings/users", element: <PermissionGate anyPermission={["settings:users:view"]}><SettingsUsersPage /></PermissionGate> },
          { path: "settings/api-keys", element: <PermissionGate anyPermission={["apikey:manage"]}><SettingsApiKeysPage /></PermissionGate> },
          { path: "settings/permissions", element: <PermissionGate anyPermission={["permissions:manage"]}><SettingsPermissionsPage /></PermissionGate> },
          { path: "settings/whatsapp", element: <PermissionGate anyPermission={["settings:integrations:view"]}><SettingsWhatsAppPage /></PermissionGate> },
          { path: "settings/assistant", element: <PermissionGate anyPermission={["settings:assistant:view"]}><SettingsAssistantPage /></PermissionGate> },
          { path: "settings/subscription", element: <PermissionGate anyPermission={["settings:subscription:view"]}><SettingsSubscriptionPage /></PermissionGate> },
          { path: "settings/connections", element: <PermissionGate anyPermission={["settings:integrations:view"]}><SettingsConnectionsPage /></PermissionGate> },
          { path: "settings/tests", element: <PermissionGate anyPermission={["settings:tests:view"]}><SettingsTestsPage /></PermissionGate> },
          { path: "settings/hotel", element: <PermissionGate anyPermission={["hotel_settings:read"]}><SettingsHotelPage /></PermissionGate> },
          { path: "settings/security", element: <PermissionGate anyPermission={["settings:security:view"]}><SettingsSecurityPage /></PermissionGate> },
          { path: "settings/my-security", element: <SettingsMySecurityPage /> },
          { path: "settings/sessions", element: <SettingsSessionsPage /> },
          { path: "settings/notifications", element: <PermissionGate anyPermission={["settings:notifications:view"]}><SettingsNotificationsPage /></PermissionGate> }
        ]
      },
      {
        path: "/adminpmsmaster",
        element: <MasterAdminRoot />,
        children: [
          { index: true, element: <MasterAdminLoginPage /> },
          { path: "login", element: <MasterAdminLoginPage /> },
          {
            element: <MasterAdminProtectedShell />,
            children: [
              { path: "dashboard", element: <MasterAdminDashboardPage /> },
              { path: "billing", element: <MasterAdminBillingPage /> },
              { path: "pricing", element: <MasterAdminPricingPage /> },
              { path: "leads", element: <MasterAdminLeadsPage /> },
              { path: "email", element: <MasterAdminEmailPage /> },
              { path: "stripe", element: <MasterAdminStripePage /> },
              { path: "audit", element: <MasterAdminAuditPage /> },
              { path: "privacy-retention", element: <MasterAdminPrivacyRetentionPage /> }
            ]
          }
        ]
      }
    ]
  : [];

const publicRoutes = [
  ...(APP_HOST
    ? []
    : [
        {
          path: "/",
          element: <MarketingHomePage />
        }
      ]),
  {
    path: "/precios",
    element: (
      <MarketingRedirect>
      <PricingPageView />
      </MarketingRedirect>
    )
  },
  {
    path: "/funciones",
    element: (
      <MarketingRedirect>
        <FunctionsPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/pms-hotelero",
    element: (
      <MarketingRedirect>
        <PmsHoteleroPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/software-para-hoteles",
    element: (
      <MarketingRedirect>
        <SoftwareParaHotelesPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/faq",
    element: (
      <MarketingRedirect>
        <FaqPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/contacto",
    element: (
      <MarketingRedirect>
        <ContactPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/gracias",
    element: (
      <MarketingRedirect>
        <ThankYouPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/terms",
    element: (
      <MarketingRedirect>
        <TermsPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/privacy",
    element: (
      <MarketingRedirect>
        <PrivacyPage />
      </MarketingRedirect>
    )
  },
  {
    path: "/login",
    element: (
      <AppHostOnly>
        <LoginPage />
      </AppHostOnly>
    )
  },
  {
    path: "/register-owner",
    element: (
      <AppHostOnly>
        <RegisterOwnerPage />
      </AppHostOnly>
    )
  },
  {
    path: "/forgot-password",
    element: (
      <AppHostOnly>
        <ForgotPasswordPage />
      </AppHostOnly>
    )
  },
  {
    path: "/pagar-sena",
    element: (
      <AppHostOnly>
        <TransferDepositPage />
      </AppHostOnly>
    )
  },
  {
    path: "/reset-password",
    element: (
      <AppHostOnly>
        <ResetPasswordPage />
      </AppHostOnly>
    )
  },
  {
    path: "/invitations/accept",
    element: (
      <AppHostOnly>
        <AcceptInvitationPage />
      </AppHostOnly>
    )
  },
  {
    path: "/accept-invitation",
    element: (
      <AppHostOnly>
        <AcceptInvitationPage />
      </AppHostOnly>
    )
  },
  {
    path: "/verify-email",
    element: (
      <AppHostOnly>
        <VerifyEmailPage />
      </AppHostOnly>
    )
  },
  {
    path: "/reconfirmar",
    element: (
      <AppHostOnly>
        <ReconfirmationPage />
      </AppHostOnly>
    )
  }
];

export const router = createBrowserRouter([
  ...appRoutes,
  ...(!APP_HOST
    ? [
        {
          path: "/dashboard",
          element: (
            <AppHostOnly>
              <Navigate to="/dashboard" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/huespedes",
          element: (
            <AppHostOnly>
              <Navigate to="/huespedes" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/reservas",
          element: (
            <AppHostOnly>
              <Navigate to="/reservas" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/habitaciones",
          element: (
            <AppHostOnly>
              <Navigate to="/habitaciones" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/caja",
          element: (
            <AppHostOnly>
              <Navigate to="/caja" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/reportes",
          element: (
            <AppHostOnly>
              <Navigate to="/reportes" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/operacion/tarifas",
          element: (
            <AppHostOnly>
              <Navigate to="/operacion/tarifas" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/operacion/planilla",
          element: (
            <AppHostOnly>
              <Navigate to="/operacion/planilla" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/operacion/lista-espera",
          element: (
            <AppHostOnly>
              <Navigate to="/operacion/lista-espera" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/operacion/lavanderia",
          element: (
            <AppHostOnly>
              <Navigate to="/operacion/lavanderia" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/operacion/stock",
          element: (
            <AppHostOnly>
              <Navigate to="/operacion/stock" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/onboarding/*",
          element: (
            <AppHostOnly>
              <Navigate to="/onboarding" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/settings/*",
          element: (
            <AppHostOnly>
              <Navigate to="/settings/users" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/adminpmsmaster/*",
          element: (
            <AppHostOnly>
              <Navigate to="/adminpmsmaster" replace />
            </AppHostOnly>
          )
        },
        {
          path: "/accept-invitation",
          element: (
            <AppHostOnly>
              <Navigate to="/accept-invitation" replace />
            </AppHostOnly>
          )
        }
      ]
    : []),
  ...publicRoutes,
  { path: "*", element: APP_HOST ? <Navigate to="/dashboard" replace /> : <MarketingNotFoundPage /> }
]);
