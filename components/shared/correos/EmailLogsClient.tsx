"use client";

import { useState, useTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Search,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Pencil,
  ExternalLink,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/shared/Pagination";
import {
  EMAIL_STATUS_META,
  EMAIL_TYPE_LABELS,
  canResendEmailType,
  getFriendlyEmailError,
  type EmailStatusValue,
  type EmailTypeValue,
} from "@/lib/email-status";
import { shortOrderNumber } from "@/lib/order-utils";
import { cn } from "@/lib/utils";

export interface EmailMonitorRow {
  id: string;
  order_id: string | null;
  order_number: string | null;
  customer_name: string | null;
  type: EmailTypeValue;
  to_email: string;
  subject: string;
  status: EmailStatusValue;
  error_code: string | null;
  error_message: string | null;
  delivered_at: string | null;
  bounced_at: string | null;
  created_at: string;
  sender_name: string | null;
}

const STATUS_FILTERS: { value: "all" | EmailStatusValue; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "delivered", label: "Entregados" },
  { value: "sent", label: "Enviados" },
  { value: "bounced", label: "Rebotados" },
  { value: "quota_exceeded", label: "Límite agotado" },
  { value: "failed", label: "Fallidos" },
  { value: "complained", label: "Spam" },
];

function formatDateVE(iso: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const period =
    get("dayPeriod").toLowerCase().replace(/[^ap]/g, "") === "p" ? "p.m." : "a.m.";
  return `${get("day")}/${get("month")}/${get("year")}, ${get("hour")}:${get("minute")} ${period}`;
}

function buildUrl(params: { status?: string; q?: string; page?: number }) {
  const sp = new URLSearchParams();
  if (params.status && params.status !== "all") sp.set("status", params.status);
  if (params.q && params.q.trim()) sp.set("q", params.q.trim());
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  const qs = sp.toString();
  return qs ? `/dashboard/correos?${qs}` : "/dashboard/correos";
}

export function EmailLogsClient({
  rows,
  page,
  totalPages,
  total,
  initialStatus = "all",
  initialQuery = "",
}: {
  rows: EmailMonitorRow[];
  page: number;
  totalPages: number;
  total: number;
  initialStatus?: string;
  initialQuery?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [query, setQuery] = useState<string>(initialQuery);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editEmail, setEditEmail] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  // Debounced server-side search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === initialQuery.trim()) return;
    const timer = setTimeout(() => {
      startTransition(() => {
        router.push(buildUrl({ status: initialStatus, q: trimmed, page: 1 }));
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [query, initialQuery, initialStatus, router]);

  function handleStatusChange(nextStatus: string) {
    startTransition(() => {
      router.push(buildUrl({ status: nextStatus, q: query, page: 1 }));
    });
  }

  function handlePageChange(nextPage: number) {
    startTransition(() => {
      router.push(buildUrl({ status: initialStatus, q: query, page: nextPage }));
    });
  }

  async function handleResend(row: EmailMonitorRow, customEmail?: string) {
    setResendingId(row.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/emails/${row.id}/reenviar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          customEmail ? { to_email: customEmail.trim() } : {}
        ),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setFeedback({
          type: "error",
          text: data.error || "No se pudo reenviar el correo.",
        });
      } else if (data.emailSimulated) {
        setFeedback({
          type: "success",
          text: "Correo simulado en entorno de desarrollo.",
        });
      } else {
        setFeedback({
          type: "success",
          text: `Correo reenviado a ${customEmail?.trim() || row.to_email}.`,
        });
        setEditingId(null);
      }
      router.refresh();
    } catch {
      setFeedback({ type: "error", text: "Error de conexión al reenviar." });
    } finally {
      setResendingId(null);
    }
  }

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={cn(
            "flex items-start gap-2 rounded-xl border px-4 py-3 text-sm",
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-orange-300 bg-orange-50 text-orange-900"
          )}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-orange-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Filters bar — search first on mobile, horizontal scrollable pills */}
      <div className="flex flex-col-reverse gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              disabled={isPending}
              onClick={() => handleStatusChange(f.value)}
              className={cn(
                "shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-60",
                initialStatus === f.value
                  ? "border-gray-900 bg-gray-900 text-white"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72 shrink-0">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar correo, orden o cliente..."
            className="h-9 pl-8 text-xs bg-white"
          />
        </div>
      </div>

      {/* Results table */}
      <div
        className={cn(
          "rounded-xl border bg-white overflow-hidden transition-opacity",
          isPending && "opacity-60"
        )}
      >
        {rows.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-gray-400">
            No hay registros de correos que coincidan con el filtro seleccionado.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b bg-gray-50 text-[11px] uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold sm:px-4">Fecha</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold sm:px-4">Orden / Tipo</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold sm:px-4">Destinatario</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold sm:px-4">Estado</th>
                  <th className="whitespace-nowrap px-3 py-3 font-semibold text-right sm:px-4">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((row) => {
                  const meta =
                    EMAIL_STATUS_META[row.status] ?? EMAIL_STATUS_META.failed;
                  const canResend =
                    Boolean(row.order_id) && canResendEmailType(row.type);
                  const isEditing = editingId === row.id;
                  const isResending = resendingId === row.id;

                  return (
                    <tr key={row.id} className="hover:bg-gray-50/60 align-top">
                      <td className="whitespace-nowrap px-3 py-3 text-gray-500 sm:px-4">
                        <div>{formatDateVE(row.created_at)}</div>
                        {row.sender_name && (
                          <div className="text-[11px] text-gray-400">
                            {row.sender_name}
                          </div>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 sm:px-4">
                        <div className="font-medium text-gray-900">
                          {EMAIL_TYPE_LABELS[row.type] ?? row.type}
                        </div>
                        {row.order_id && row.order_number ? (
                          <Link
                            href={`/dashboard/ordenes/${row.order_id}`}
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-700 hover:underline mt-0.5"
                          >
                            {shortOrderNumber(row.order_number)}
                            <ExternalLink size={10} />
                          </Link>
                        ) : (
                          <span className="text-[11px] text-gray-400">—</span>
                        )}
                      </td>

                      <td className="px-3 py-3 sm:px-4">
                        <div className="whitespace-nowrap font-mono text-gray-800">
                          {row.to_email}
                        </div>
                        {row.customer_name && (
                          <div className="whitespace-nowrap text-[11px] text-gray-500">
                            {row.customer_name}
                          </div>
                        )}
                        {isEditing && (
                          <div className="mt-2 flex items-center gap-1.5">
                            <Input
                              type="email"
                              value={editEmail}
                              onChange={(e) => setEditEmail(e.target.value)}
                              placeholder="nuevo@correo.com"
                              className="h-7 w-48 text-xs bg-white"
                            />
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              disabled={isResending || !editEmail.trim()}
                              onClick={() => handleResend(row, editEmail)}
                            >
                              {isResending ? "Enviando..." : "Enviar"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => setEditingId(null)}
                            >
                              Cancelar
                            </Button>
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 sm:px-4">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            meta.badgeCls
                          )}
                        >
                          <span
                            className={cn("h-1.5 w-1.5 shrink-0 rounded-full", meta.dotCls)}
                          />
                          {meta.label}
                        </span>
                        {row.delivered_at && (
                          <div className="mt-1 whitespace-nowrap text-[11px] text-emerald-700">
                            Entregado: {formatDateVE(row.delivered_at)}
                          </div>
                        )}
                        {meta.isProblem && (() => {
                          const hint = getFriendlyEmailError(row.status, row.error_code);
                          return hint ? (
                            <div className="mt-1 whitespace-nowrap text-[11px] text-red-700">
                              {hint}
                            </div>
                          ) : null;
                        })()}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 text-right sm:px-4">
                        {canResend && !isEditing && (
                          <div className="inline-flex items-center gap-1.5">
                            {meta.isProblem && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px] gap-1"
                                disabled={isResending}
                                onClick={() => {
                                  setEditingId(row.id);
                                  setEditEmail(row.to_email);
                                }}
                                title="Corregir correo y reenviar"
                              >
                                <Pencil size={11} />
                                Editar
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant={meta.isProblem ? "default" : "outline"}
                              className="h-7 px-2.5 text-[11px] gap-1"
                              disabled={isResending}
                              onClick={() => handleResend(row)}
                            >
                              <RefreshCw
                                size={11}
                                className={isResending ? "animate-spin" : ""}
                              />
                              Reenviar
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        noun="correo"
        nounPlural="correos"
        isPending={isPending}
        onPrev={() => handlePageChange(Math.max(1, page - 1))}
        onNext={() => handlePageChange(Math.min(totalPages, page + 1))}
        onPageChange={handlePageChange}
      />
    </div>
  );
}
