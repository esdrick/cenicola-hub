"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, RefreshCw, AlertTriangle, CheckCircle2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  EMAIL_STATUS_META,
  EMAIL_TYPE_LABELS,
  canResendEmailType,
  type EmailStatusValue,
  type EmailTypeValue,
} from "@/lib/email-status";
import { cn } from "@/lib/utils";

export interface SerializedEmailLog {
  id: string;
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

function formatDateVE(iso: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const period = get("dayPeriod").toLowerCase().replace(/[^ap]/g, "") === "p" ? "p.m." : "a.m.";
  return `${get("day")}/${get("month")}/${get("year")}, ${get("hour")}:${get("minute")} ${period}`;
}

export function OrderEmailsSection({ logs }: { logs: SerializedEmailLog[] }) {
  const router = useRouter();
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editEmail, setEditEmail] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function handleResend(log: SerializedEmailLog, customEmail?: string) {
    setResendingId(log.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/emails/${log.id}/reenviar`, {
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
          text: `Correo reenviado a ${customEmail?.trim() || log.to_email}.`,
        });
        setEditingId(null);
      }
      router.refresh();
    } catch {
      setFeedback({ type: "error", text: "Error de conexión al reenviar el correo." });
    } finally {
      setResendingId(null);
    }
  }

  return (
    <div className="rounded-xl border bg-white overflow-hidden">
      <div className="border-b px-5 py-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-700">
          <Mail size={14} />
          Notificaciones por Correo ({logs.length})
        </h2>
      </div>

      {feedback && (
        <div
          className={cn(
            "mx-5 mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-orange-300 bg-orange-50 text-orange-900"
          )}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-orange-600" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {logs.length === 0 ? (
        <div className="px-5 py-4 text-xs text-gray-400">
          No se han registrado envíos de correo para esta orden todavía.
        </div>
      ) : (
        <div className="divide-y">
          {logs.map((log) => {
            const meta = EMAIL_STATUS_META[log.status] ?? EMAIL_STATUS_META.failed;
            const resendable = canResendEmailType(log.type);
            const isEditing = editingId === log.id;
            const isResending = resendingId === log.id;

            return (
              <div key={log.id} className="px-5 py-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-gray-900">
                        {EMAIL_TYPE_LABELS[log.type] ?? log.type}
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                          meta.badgeCls
                        )}
                      >
                        <span className={cn("h-1.5 w-1.5 rounded-full", meta.dotCls)} />
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-gray-600 break-all">
                      Para: <span className="font-mono text-gray-800">{log.to_email}</span>
                    </p>
                    <p className="text-[11px] text-gray-400" suppressHydrationWarning>
                      Enviado: {formatDateVE(log.created_at)}
                      {log.delivered_at && ` · Entregado: ${formatDateVE(log.delivered_at)}`}
                      {log.bounced_at && ` · Rebotó: ${formatDateVE(log.bounced_at)}`}
                      {log.sender_name && ` · Por: ${log.sender_name}`}
                    </p>
                  </div>

                  {resendable && !isEditing && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {meta.isProblem && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] gap-1"
                          disabled={isResending}
                          onClick={() => {
                            setEditingId(log.id);
                            setEditEmail(log.to_email);
                          }}
                        >
                          <Pencil size={11} />
                          Corregir correo
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant={meta.isProblem ? "default" : "outline"}
                        className="h-7 px-2.5 text-[11px] gap-1"
                        disabled={isResending}
                        onClick={() => handleResend(log)}
                      >
                        <RefreshCw
                          size={11}
                          className={isResending ? "animate-spin" : ""}
                        />
                        {isResending ? "Enviando..." : "Reenviar"}
                      </Button>
                    </div>
                  )}
                </div>

                {log.error_message && meta.isProblem && (
                  <div className="flex items-start gap-1.5 rounded-md border border-red-200 bg-red-50/70 px-2.5 py-1.5 text-[11px] text-red-800">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0 text-red-500" />
                    <span className="break-words">{log.error_message}</span>
                  </div>
                )}

                {isEditing && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border bg-gray-50 p-2">
                    <Input
                      type="email"
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      placeholder="nuevo@correo.com"
                      className="h-7 flex-1 min-w-[180px] bg-white text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      disabled={isResending || !editEmail.trim()}
                      onClick={() => handleResend(log, editEmail)}
                    >
                      {isResending ? "Enviando..." : "Enviar a este correo"}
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
