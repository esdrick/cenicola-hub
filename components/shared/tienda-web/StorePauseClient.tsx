"use client";

import { useState, useMemo } from "react";
import {
  CheckCircle2,
  Loader2,
  AlertTriangle,
  ArrowRight,
  RotateCcw,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  DEFAULT_STORE_PAUSE_CONFIG,
  STORE_PAUSE_PRESETS,
  dateInputToVenezuelaIso,
  evaluateStorePauseWindow,
  isoToVenezuelaDateInput,
  type StorePauseConfig,
  type StorePauseStatus,
} from "@/lib/store-pause-client";

type StorePauseClientProps = {
  initialConfig: StorePauseConfig;
};

const STATUS_BADGE_MAP: Record<
  StorePauseStatus,
  { label: string; className: string }
> = {
  inactive: {
    label: "Activa",
    className: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  active: {
    label: "Pausada",
    className: "bg-amber-100 text-amber-900 border-amber-300",
  },
  scheduled: {
    label: "Programada",
    className: "bg-blue-100 text-blue-800 border-blue-200",
  },
  expired: {
    label: "Finalizada",
    className: "bg-gray-100 text-gray-700 border-gray-200",
  },
};

export function StorePauseClient({ initialConfig }: StorePauseClientProps) {
  const [isPaused, setIsPaused] = useState<boolean>(initialConfig.isPaused);
  const [title, setTitle] = useState<string>(
    initialConfig.title || DEFAULT_STORE_PAUSE_CONFIG.title
  );
  const [message, setMessage] = useState<string>(
    initialConfig.message || DEFAULT_STORE_PAUSE_CONFIG.message
  );
  const [startDate, setStartDate] = useState<string>(
    isoToVenezuelaDateInput(initialConfig.startsAt)
  );
  const [endDate, setEndDate] = useState<string>(
    isoToVenezuelaDateInput(initialConfig.endsAt)
  );
  const [updatedAt, setUpdatedAt] = useState<string | null>(initialConfig.updatedAt);
  const [updatedBy, setUpdatedBy] = useState<string | null>(initialConfig.updatedBy);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const previewEvaluated = useMemo(() => {
    const startsAt = startDate ? dateInputToVenezuelaIso(startDate, "start") : null;
    const endsAt = endDate ? dateInputToVenezuelaIso(endDate, "end") : null;
    return evaluateStorePauseWindow({
      isPaused,
      title: title.trim() || DEFAULT_STORE_PAUSE_CONFIG.title,
      message: message.trim() || DEFAULT_STORE_PAUSE_CONFIG.message,
      startsAt,
      endsAt,
      updatedAt,
      updatedBy,
    });
  }, [isPaused, title, message, startDate, endDate, updatedAt, updatedBy]);

  const statusBadge = STATUS_BADGE_MAP[previewEvaluated.status];

  const applyPreset = (key: keyof typeof STORE_PAUSE_PRESETS) => {
    const preset = STORE_PAUSE_PRESETS[key];
    setTitle(preset.title);
    setMessage(preset.message);
    setError(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/store-pause", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isPaused,
          title: title.trim(),
          message: message.trim(),
          startsAt: startDate || null,
          endsAt: endDate || null,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "No se pudo guardar la configuración.");
        return;
      }

      if (data.config) {
        setIsPaused(Boolean(data.config.isPaused));
        setTitle(data.config.title || DEFAULT_STORE_PAUSE_CONFIG.title);
        setMessage(data.config.message || DEFAULT_STORE_PAUSE_CONFIG.message);
        setStartDate(isoToVenezuelaDateInput(data.config.startsAt));
        setEndDate(isoToVenezuelaDateInput(data.config.endsAt));
        setUpdatedAt(data.config.updatedAt ?? null);
        setUpdatedBy(data.config.updatedBy ?? null);
      }

      setSuccessMsg(data?.revalidateNotice?.message || "Cambios guardados.");
    } catch {
      setError("Error de conexión al guardar.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900">Tienda Web</h1>
            <Badge className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusBadge.className}`}>
              {statusBadge.label}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs sm:text-sm text-gray-500">
            Control de compras en línea y aviso en la web.
          </p>
        </div>

        <Button
          onClick={handleSave}
          disabled={saving}
          size="sm"
          className="shrink-0 px-4"
        >
          {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          {saving ? "Guardando..." : "Guardar"}
        </Button>
      </div>

      {/* Feedback */}
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs sm:text-sm text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs sm:text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Estado principal */}
      <Card>
        <CardContent className="py-4 px-4 sm:px-6">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900">Pausar compras web</p>
              <p className="text-xs text-gray-500 mt-0.5">
                Bloquea compras y oculta el carrito. El catálogo sigue visible.
              </p>
            </div>
            <Switch
              id="store-pause-toggle"
              checked={isPaused}
              onCheckedChange={(checked) => {
                setIsPaused(checked);
                setError(null);
                setSuccessMsg(null);
              }}
            />
          </div>

          {updatedAt && (
            <p className="mt-3 pt-2.5 border-t border-gray-100 text-[11px] text-gray-400">
              Actualizado:{" "}
              {new Date(updatedAt).toLocaleString("es-VE", {
                timeZone: "America/Caracas",
                dateStyle: "medium",
                timeStyle: "short",
              })}
              {updatedBy ? ` · ${updatedBy}` : ""}
            </p>
          )}
        </CardContent>
      </Card>

      {/* Periodo + Mensaje */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Periodo */}
        <Card>
          <CardHeader className="py-3.5 px-4 sm:px-6 pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">Periodo (opcional)</CardTitle>
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate("");
                    setEndDate("");
                  }}
                  className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-900"
                >
                  <RotateCcw className="h-3 w-3" />
                  Limpiar
                </button>
              )}
            </div>
          </CardHeader>
          <CardContent className="px-4 sm:px-6 pb-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="pause-start-date" className="text-xs text-gray-600">
                  Desde
                </Label>
                <Input
                  id="pause-start-date"
                  type="date"
                  value={startDate}
                  className="w-full min-w-0 max-w-full appearance-none text-sm"
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    setError(null);
                  }}
                />
              </div>

              <div className="min-w-0 space-y-1">
                <Label htmlFor="pause-end-date" className="text-xs text-gray-600">
                  Hasta
                </Label>
                <Input
                  id="pause-end-date"
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  className="w-full min-w-0 max-w-full appearance-none text-sm"
                  onChange={(e) => {
                    setEndDate(e.target.value);
                    setError(null);
                  }}
                />
              </div>
            </div>

            <p className="text-[11px] text-gray-400">
              {previewEvaluated.periodLabel
                ? `Periodo: ${previewEvaluated.periodLabel} (hora Venezuela).`
                : "Sin fechas: pausa manual hasta desactivar."}
            </p>
          </CardContent>
        </Card>

        {/* Mensaje */}
        <Card>
          <CardHeader className="py-3.5 px-4 sm:px-6 pb-2">
            <CardTitle className="text-sm font-semibold">Mensaje</CardTitle>
          </CardHeader>
          <CardContent className="px-4 sm:px-6 pb-4 space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => applyPreset("volvemos_pronto")}
              >
                Volvemos pronto
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => applyPreset("vacaciones")}
              >
                Vacaciones
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => applyPreset("pausa_temporal")}
              >
                Pausa temporal
              </Button>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="pause-title" className="text-xs text-gray-600">
                  Título
                </Label>
                <span className="text-[11px] text-gray-400">{title.length}/120</span>
              </div>
              <Input
                id="pause-title"
                value={title}
                maxLength={120}
                placeholder="VOLVEMOS PRONTO"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="pause-message" className="text-xs text-gray-600">
                  Descripción
                </Label>
                <span className="text-[11px] text-gray-400">{message.length}/400</span>
              </div>
              <Textarea
                id="pause-message"
                value={message}
                maxLength={400}
                rows={4}
                className="min-h-[112px] text-sm leading-relaxed resize-y"
                onChange={(e) => setMessage(e.target.value)}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Vista previa */}
      <Card>
        <CardHeader className="py-3 px-4 sm:px-6 pb-2">
          <CardTitle className="text-sm font-semibold">Vista previa</CardTitle>
        </CardHeader>
        <CardContent className="px-4 sm:px-6 pb-4 space-y-3">
          <div className="overflow-hidden border border-gray-200">
            <section className="w-full bg-black text-white px-4 sm:px-8 py-6 sm:py-8">
              <div className="max-w-xl space-y-2.5 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-neutral-300">
                    <span className="w-1.5 h-1.5 bg-white inline-block" />
                    TIENDA ONLINE
                  </span>
                  {previewEvaluated.periodLabel && (
                    <span className="border border-white/40 px-2 py-0.5 text-[10px] uppercase tracking-[0.16em] text-white">
                      {previewEvaluated.periodLabel}
                    </span>
                  )}
                </div>

                <h3 className="font-sans text-xl sm:text-3xl font-normal uppercase tracking-tight leading-none text-white">
                  {title.trim() || DEFAULT_STORE_PAUSE_CONFIG.title}
                </h3>

                <p className="text-xs text-neutral-300 leading-relaxed max-w-md">
                  {message.trim() || DEFAULT_STORE_PAUSE_CONFIG.message}
                </p>

                <div className="pt-1">
                  <span className="inline-flex items-center gap-1.5 bg-white text-black px-5 py-2.5 text-[10px] uppercase tracking-widest">
                    EXPLORAR CATÁLOGO <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </div>
            </section>
          </div>

          <div className="w-full bg-neutral-100 text-black px-3 py-2 border border-neutral-200 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em]">
              <span className="w-1.5 h-1.5 bg-black inline-block" />
              {title.trim() || DEFAULT_STORE_PAUSE_CONFIG.title}
            </span>
            {previewEvaluated.periodLabel && (
              <>
                <span className="text-neutral-400">·</span>
                <span className="text-[10px] uppercase tracking-[0.14em] text-neutral-700">
                  {previewEvaluated.periodLabel}
                </span>
              </>
            )}
            <span className="text-neutral-400 hidden sm:inline">·</span>
            <span className="text-[10px] uppercase tracking-[0.14em] text-neutral-500 hidden sm:inline">
              SOLO CONSULTA DE CATÁLOGO
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
