export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import type { EmailStatus, Prisma } from "@/app/generated/prisma";
import {
  Mail,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Send,
  ExternalLink,
} from "lucide-react";
import {
  EmailLogsClient,
  type EmailMonitorRow,
} from "@/components/shared/correos/EmailLogsClient";
import { EXTERNAL_WEB_EMAIL_MARKER } from "@/lib/email-status";

const PAGE_SIZE = 25;

const VALID_STATUSES = new Set<EmailStatus>([
  "sent",
  "delivered",
  "delivery_delayed",
  "bounced",
  "complained",
  "quota_exceeded",
  "failed",
  "simulated",
]);

export default async function CorreosPage({
  searchParams,
}: {
  searchParams: { page?: string; status?: string; q?: string };
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin") redirect("/dashboard");

  const rawStatus = searchParams.status ?? "all";
  const activeStatus: EmailStatus | null = VALID_STATUSES.has(rawStatus as EmailStatus)
    ? (rawStatus as EmailStatus)
    : null;
  const query = (searchParams.q ?? "").trim();

  const where: Prisma.EmailLogWhereInput = {
    to_email: { not: EXTERNAL_WEB_EMAIL_MARKER },
  };
  if (activeStatus) {
    where.status = activeStatus;
  }
  if (query) {
    where.OR = [
      { to_email: { contains: query, mode: "insensitive" } },
      { subject: { contains: query, mode: "insensitive" } },
      { error_message: { contains: query, mode: "insensitive" } },
      { order: { order_number: { contains: query, mode: "insensitive" } } },
      { order: { customer_name: { contains: query, mode: "insensitive" } } },
      { order: { customer_lastname: { contains: query, mode: "insensitive" } } },
    ];
  }

  const now = new Date();
  // Resend daily quota resets at 00:00 UTC (8:00 p. m. Venezuela)
  const startOfUtcDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const last30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const requestedPage = Math.max(1, Number.parseInt(searchParams.page ?? "1", 10) || 1);

  const [
    total,
    sentTodayHub,
    sentTodayWeb,
    delivered30d,
    bouncedOrComplained30d,
    failedOrQuota30d,
    recentQuotaErrors,
  ] = await Promise.all([
    prisma.emailLog.count({ where }),
    prisma.emailLog.count({
      where: {
        created_at: { gte: startOfUtcDay },
        to_email: { not: EXTERNAL_WEB_EMAIL_MARKER },
        status: { in: ["sent", "delivered", "delivery_delayed", "bounced", "complained"] },
      },
    }),
    prisma.emailLog.count({
      where: {
        created_at: { gte: startOfUtcDay },
        to_email: EXTERNAL_WEB_EMAIL_MARKER,
        status: "sent",
      },
    }),
    prisma.emailLog.count({
      where: {
        created_at: { gte: last30d },
        to_email: { not: EXTERNAL_WEB_EMAIL_MARKER },
        status: "delivered",
      },
    }),
    prisma.emailLog.count({
      where: {
        created_at: { gte: last30d },
        to_email: { not: EXTERNAL_WEB_EMAIL_MARKER },
        status: { in: ["bounced", "complained"] },
      },
    }),
    prisma.emailLog.count({
      where: {
        created_at: { gte: last30d },
        to_email: { not: EXTERNAL_WEB_EMAIL_MARKER },
        status: { in: ["quota_exceeded", "failed"] },
      },
    }),
    prisma.emailLog.count({
      where: {
        created_at: { gte: last24h },
        to_email: { not: EXTERNAL_WEB_EMAIL_MARKER },
        status: "quota_exceeded",
      },
    }),
  ]);

  const sentTodayCount = sentTodayHub + sentTodayWeb;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(requestedPage, totalPages);

  const logs = await prisma.emailLog.findMany({
    where,
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
    orderBy: { created_at: "desc" },
    include: {
      order: {
        select: {
          id: true,
          order_number: true,
          customer_name: true,
          customer_lastname: true,
        },
      },
      sender: { select: { name: true } },
    },
  });

  const webhookConfigured = Boolean(process.env.RESEND_WEBHOOK_SECRET);

  const rows: EmailMonitorRow[] = logs.map((l) => ({
    id: l.id,
    order_id: l.order_id,
    order_number: l.order?.order_number ?? null,
    customer_name: l.order
      ? `${l.order.customer_name} ${l.order.customer_lastname}`.trim()
      : null,
    type: l.type,
    to_email: l.to_email,
    subject: l.subject,
    status: l.status,
    error_code: l.error_code,
    error_message: l.error_message,
    delivered_at: l.delivered_at?.toISOString() ?? null,
    bounced_at: l.bounced_at?.toISOString() ?? null,
    created_at: l.created_at.toISOString(),
    sender_name: l.sender?.name ?? null,
  }));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
            <Mail size={22} />
            Monitor de Correos
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Estado de entregas, rebotes y límite diario de correos enviados a clientes.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span
            className={
              webhookConfigured
                ? "inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-medium text-emerald-700"
                : "inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 font-medium text-amber-800"
            }
          >
            <span
              className={
                webhookConfigured
                  ? "h-2 w-2 rounded-full bg-emerald-500"
                  : "h-2 w-2 rounded-full bg-amber-500"
              }
            />
            {webhookConfigured
              ? "Seguimiento de entregas activo"
              : "Seguimiento de entregas inactivo"}
          </span>
        </div>
      </div>

      {/* Quota exceeded alert */}
      {recentQuotaErrors > 0 && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-orange-300 bg-orange-50 px-4 py-3.5 text-sm text-orange-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-orange-600" />
            <div>
              <p className="font-semibold">
                Límite diario de correos alcanzado ({recentQuotaErrors}{" "}
                {recentQuotaErrors === 1 ? "correo bloqueado" : "correos bloqueados"} en las
                últimas 24h)
              </p>
              <p className="mt-0.5 text-xs text-orange-800">
                El proveedor de correo rechazó los envíos por cuota excedida. Puedes reenviarlos
                desde esta tabla cuando se reinicie el límite (8:00 p. m. hora Venezuela) o después
                de ampliar el plan.
              </p>
            </div>
          </div>
          <a
            href="https://resend.com/settings/billing"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100"
          >
            Gestionar plan
            <ExternalLink size={12} />
          </a>
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Enviados hoy</span>
            <Send size={14} className="text-sky-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-gray-900">{sentTodayCount}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">
            {sentTodayWeb > 0
              ? `Hub: ${sentTodayHub} · Web: ${sentTodayWeb} · Límite 100 / día`
              : "Límite 100 / día"}
          </p>
        </div>

        <div className="rounded-xl border bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Entregados (30d)</span>
            <CheckCircle2 size={14} className="text-emerald-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-emerald-700">{delivered30d}</p>
          <p className="mt-0.5 text-[11px] text-gray-400">Llegaron al destinatario</p>
        </div>

        <div className="rounded-xl border bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Rebotados / Spam (30d)</span>
            <AlertTriangle size={14} className="text-red-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-red-700">
            {bouncedOrComplained30d}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-400">
            Correos inválidos o rechazados
          </p>
        </div>

        <div className="rounded-xl border bg-white p-4">
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>Fallidos / Cuota (30d)</span>
            <XCircle size={14} className="text-orange-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold text-orange-700">
            {failedOrQuota30d}
          </p>
          <p className="mt-0.5 text-[11px] text-gray-400">
            Pendientes de reenvío
          </p>
        </div>
      </div>

      {/* Table + Pagination */}
      <EmailLogsClient
        rows={rows}
        page={page}
        totalPages={totalPages}
        total={total}
        initialStatus={activeStatus ?? "all"}
        initialQuery={query}
      />
    </div>
  );
}
