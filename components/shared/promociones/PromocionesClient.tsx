"use client";

import { useState, useMemo, useEffect } from "react";
import {
  Sparkles,
  ExternalLink,
  Save,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Search,
  Check,
  AlertCircle,
  CheckCircle2,
  Info,
  Layers,
  Megaphone,
  DollarSign,
  Loader2,
  Eye,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  THEME_PRESETS,
  PromoThemePreset,
  getPromoStatusBadge,
  isPromoDiscountsActive,
  normalizePromoType,
  matchesPromoGroupTypes,
  type CategoryWithPricing,
  type PromoSettingsInput,
} from "@/lib/promotions-client";
import { formatVenezuelaDateTime } from "@/lib/date-utils";
import { cn } from "@/lib/utils";

// ─── Utilidades de zona horaria (America/Caracas UTC-4) ────────────────────────

function utcToCaracasInputValue(utcIsoString: string | null): string {
  if (!utcIsoString) return "";
  const d = new Date(utcIsoString);
  if (isNaN(d.getTime())) return "";
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function caracasInputValueToUtcIso(localInputVal: string): string | null {
  if (!localInputVal || !localInputVal.trim()) return null;
  const d = new Date(`${localInputVal}:00-04:00`);
  if (isNaN(d.getTime())) return null;
  return d.toISOString();
}

type ToastNotice = {
  type: "success" | "error" | "info";
  title: string;
  message: string;
};

type GroupFormState = {
  id?: string;
  name: string;
  categoryIds: string[];
  price3Divisa: string;
  price6Divisa: string;
  price3Bcv: string;
  price6Bcv: string;
};

export type SerializedPromoGroup = {
  id?: string;
  name: string;
  sortOrder?: number;
  price3Divisa?: number | null;
  price6Divisa?: number | null;
  price3Bcv?: number | null;
  price6Bcv?: number | null;
  categories: { id: string; groupId: string; categoryId: string }[];
};

export type SerializedPromoSettings = {
  id?: string;
  campaignName: string;
  themePreset: string;
  badgeText: string;
  bannerActive: boolean;
  bannerTitle: string;
  bannerSubtitle?: string | null;
  bannerCtaText?: string | null;
  discountsActive: boolean;
  applyToOnline?: boolean;
  applyToStore?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
  updatedAt?: string;
  updatedBy?: string | null;
  groups: SerializedPromoGroup[];
};

type Props = {
  initialSettings: SerializedPromoSettings | null;
  categories: CategoryWithPricing[];
  currentUserName: string;
};

export function PromocionesClient({
  initialSettings,
  categories,
  currentUserName,
}: Props) {
  // ─── Estados principales ───────────────────────────────────────────────────
  const [campaignName, setCampaignName] = useState<string>(
    initialSettings?.campaignName ?? "Black Friday 2026"
  );
  const [themePreset, setThemePreset] = useState<PromoThemePreset>(
    (initialSettings?.themePreset as PromoThemePreset) ?? "black_friday"
  );
  const [badgeText, setBadgeText] = useState<string>(
    initialSettings?.badgeText ?? "Black Friday"
  );
  const [bannerActive, setBannerActive] = useState<boolean>(
    initialSettings?.bannerActive ?? false
  );
  const [bannerTitle, setBannerTitle] = useState<string>(
    initialSettings?.bannerTitle ?? "¡Gran Temporada de Ofertas!"
  );
  const [bannerSubtitle, setBannerSubtitle] = useState<string>(
    initialSettings?.bannerSubtitle ?? "Aprovecha descuentos en piezas seleccionadas."
  );
  const [bannerCtaText, setBannerCtaText] = useState<string>(
    initialSettings?.bannerCtaText ?? "Ver ofertas"
  );
  const [discountsActive, setDiscountsActive] = useState<boolean>(
    initialSettings?.discountsActive ?? false
  );
  const [applyToOnline, setApplyToOnline] = useState<boolean>(
    initialSettings?.applyToOnline ?? true
  );
  const [applyToStore, setApplyToStore] = useState<boolean>(
    initialSettings?.applyToStore ?? false
  );
  const [startsAtLocal, setStartsAtLocal] = useState<string>(
    utcToCaracasInputValue(initialSettings?.startsAt ?? null)
  );
  const [endsAtLocal, setEndsAtLocal] = useState<string>(
    utcToCaracasInputValue(initialSettings?.endsAt ?? null)
  );

  const [groups, setGroups] = useState<GroupFormState[]>(() => {
    if (initialSettings?.groups && Array.isArray(initialSettings.groups)) {
      return initialSettings.groups.map((g: SerializedPromoGroup) => ({
        id: g.id,
        name: g.name ?? "",
        categoryIds: g.categories ? g.categories.map((c) => c.categoryId) : [],
        price3Divisa:
          g.price3Divisa !== null && g.price3Divisa !== undefined
            ? String(g.price3Divisa)
            : "",
        price6Divisa:
          g.price6Divisa !== null && g.price6Divisa !== undefined
            ? String(g.price6Divisa)
            : "",
        price3Bcv:
          g.price3Bcv !== null && g.price3Bcv !== undefined
            ? String(g.price3Bcv)
            : "",
        price6Bcv:
          g.price6Bcv !== null && g.price6Bcv !== undefined
            ? String(g.price6Bcv)
            : "",
      }));
    }
    return [];
  });

  const [lastSaved, setLastSaved] = useState<{
    updatedAt: string | null;
    updatedBy: string | null;
  }>({
    updatedAt: initialSettings?.updatedAt ?? null,
    updatedBy: initialSettings?.updatedBy ?? null,
  });

  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);

  // Registro de estado guardado inicial para comparar isDirty
  const [baselineSnapshot, setBaselineSnapshot] = useState<string>("");

  useEffect(() => {
    const currentSnapshot = JSON.stringify({
      campaignName,
      themePreset,
      badgeText,
      bannerActive,
      bannerTitle,
      bannerSubtitle,
      bannerCtaText,
      discountsActive,
      applyToOnline,
      applyToStore,
      startsAtLocal,
      endsAtLocal,
      groups,
    });
    if (!baselineSnapshot) {
      setBaselineSnapshot(currentSnapshot);
    } else {
      setIsDirty(currentSnapshot !== baselineSnapshot);
    }
  }, [
    campaignName,
    themePreset,
    badgeText,
    bannerActive,
    bannerTitle,
    bannerSubtitle,
    bannerCtaText,
    discountsActive,
    applyToOnline,
    applyToStore,
    startsAtLocal,
    endsAtLocal,
    groups,
    baselineSnapshot,
  ]);

  // Limpiar toast tras 6 segundos
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // ─── Mapa de categorías asignadas a otros grupos ───────────────────────────
  const categoryToGroupMap = useMemo(() => {
    const map = new Map<string, { groupIndex: number; groupName: string }>();
    groups.forEach((g, idx) => {
      g.categoryIds.forEach((catId) => {
        const key = normalizePromoType(catId);
        if (!key) return;
        map.set(key, {
          groupIndex: idx,
          groupName: g.name.trim() || `Grupo ${idx + 1}`,
        });
      });
    });
    return map;
  }, [groups]);

  // ─── Cálculo de estado actual según la regla de activación ─────────────────
  const statusBadge = useMemo(() => {
    const startsAtUtc = caracasInputValueToUtcIso(startsAtLocal);
    const endsAtUtc = caracasInputValueToUtcIso(endsAtLocal);
    return getPromoStatusBadge({
      bannerActive,
      discountsActive,
      startsAt: startsAtUtc,
      endsAt: endsAtUtc,
    });
  }, [bannerActive, discountsActive, startsAtLocal, endsAtLocal]);

  const currentTheme = THEME_PRESETS[themePreset] || THEME_PRESETS.generico;

  // ─── Manejo de Grupos ──────────────────────────────────────────────────────
  function addGroup() {
    setGroups((prev) => [
      ...prev,
      {
        name: `Grupo ${prev.length + 1}`,
        categoryIds: [],
        price3Divisa: "",
        price6Divisa: "",
        price3Bcv: "",
        price6Bcv: "",
      },
    ]);
  }

  function removeGroup(index: number) {
    setGroups((prev) => prev.filter((_, i) => i !== index));
  }

  function moveGroup(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= groups.length) return;
    setGroups((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }

  function updateGroup(
    index: number,
    field: keyof GroupFormState,
    value: string | string[]
  ) {
    setGroups((prev) =>
      prev.map((g, i) => (i === index ? { ...g, [field]: value } : g))
    );
  }

  function toggleCategoryInGroup(groupIndex: number, catId: string) {
    const trimmed = catId.trim();
    const targetKey = normalizePromoType(trimmed);
    if (!targetKey) return;

    setGroups((prev) =>
      prev.map((g, i) => {
        if (i !== groupIndex) return g;
        const exists = g.categoryIds.some(
          (id) => normalizePromoType(id) === targetKey
        );
        const next = exists
          ? g.categoryIds.filter((id) => normalizePromoType(id) !== targetKey)
          : [...g.categoryIds, trimmed];
        return { ...g, categoryIds: next };
      })
    );
  }

  // ─── Guardado y Confirmación ───────────────────────────────────────────────
  function handleSaveClick() {
    const startsAtUtc = caracasInputValueToUtcIso(startsAtLocal);
    const endsAtUtc = caracasInputValueToUtcIso(endsAtLocal);
    const willBeActiveNow = isPromoDiscountsActive({
      discountsActive,
      startsAt: startsAtUtc,
      endsAt: endsAtUtc,
    });

    const wasActivePreviously = isPromoDiscountsActive({
      discountsActive: initialSettings?.discountsActive ?? false,
      startsAt: initialSettings?.startsAt ?? null,
      endsAt: initialSettings?.endsAt ?? null,
    });

    if (willBeActiveNow && !wasActivePreviously) {
      setShowConfirmModal(true);
    } else {
      executeSave();
    }
  }

  async function executeSave() {
    setShowConfirmModal(false);
    setSaving(true);
    setToast(null);

    const startsAtUtc = caracasInputValueToUtcIso(startsAtLocal);
    const endsAtUtc = caracasInputValueToUtcIso(endsAtLocal);

    const payload: PromoSettingsInput = {
      campaignName,
      themePreset,
      badgeText,
      bannerActive,
      bannerTitle,
      bannerSubtitle: bannerSubtitle || null,
      bannerCtaText: bannerCtaText || null,
      discountsActive,
      applyToOnline,
      applyToStore,
      startsAt: startsAtUtc,
      endsAt: endsAtUtc,
      groups: groups.map((g, idx) => ({
        id: g.id,
        name: g.name,
        sortOrder: idx,
        categoryIds: g.categoryIds,
        price3Divisa: g.price3Divisa || null,
        price6Divisa: g.price6Divisa || null,
        price3Bcv: g.price3Bcv || null,
        price6Bcv: g.price6Bcv || null,
      })),
    };

    try {
      const res = await fetch("/api/promociones", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        setToast({
          type: "error",
          title: "Error de validación",
          message: data.error || "No se pudo guardar la configuración.",
        });
        return;
      }

      const newSnapshot = JSON.stringify({
        campaignName,
        themePreset,
        badgeText,
        bannerActive,
        bannerTitle,
        bannerSubtitle,
        bannerCtaText,
        discountsActive,
        applyToOnline,
        applyToStore,
        startsAtLocal,
        endsAtLocal,
        groups,
      });
      setBaselineSnapshot(newSnapshot);
      setIsDirty(false);
      setLastSaved({
        updatedAt: new Date().toISOString(),
        updatedBy: currentUserName,
      });

      const revalidateMsg =
        data.revalidateNotice?.message || "Guardado exitosamente.";

      setToast({
        type: "success",
        title: "Configuración guardada",
        message: revalidateMsg,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Error al comunicarse con el servidor.";
      setToast({
        type: "error",
        title: "Error de conexión",
        message,
      });
    } finally {
      setSaving(false);
    }
  }

  // ─── Vista previa en la tienda web ─────────────────────────────────────────
  async function handlePreviewClick() {
    if (isDirty) {
      setToast({
        type: "info",
        title: "Cambios pendientes",
        message: "Guarda primero para previsualizar los cambios en la tienda.",
      });
      return;
    }

    setPreviewLoading(true);
    try {
      const res = await fetch("/api/promociones/preview", {
        method: "POST",
      });
      const data = await res.json();

      if (!res.ok || !data.previewUrl) {
        throw new Error(data.error || "No se pudo generar la vista previa.");
      }

      window.open(data.previewUrl, "_blank", "noopener,noreferrer");
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Error al generar la URL de vista previa.";
      setToast({
        type: "error",
        title: "Error de vista previa",
        message,
      });
    } finally {
      setPreviewLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-24 sm:space-y-6">
      {/* ─── TOAST FLOTANTE ──────────────────────────────────────────────── */}
      {toast && (
        <div className="fixed bottom-20 left-4 right-4 z-50 flex items-start gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xl sm:bottom-6 sm:left-auto sm:right-6 sm:w-full sm:max-w-md">
          {toast.type === "success" && (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          )}
          {toast.type === "error" && (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          )}
          {toast.type === "info" && (
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
          )}
          <div className="min-w-0 flex-1 text-sm">
            <h4 className="font-semibold text-gray-900">{toast.title}</h4>
            <p className="mt-0.5 text-gray-600">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="rounded p-1 text-gray-400 hover:text-gray-600"
            aria-label="Cerrar aviso"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* ─── DIÁLOGO DE CONFIRMACIÓN DE ACTIVACIÓN ───────────────────────── */}
      <Dialog open={showConfirmModal} onOpenChange={setShowConfirmModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-gray-900">
              <AlertCircle className="h-5 w-5 text-amber-600" />
              ¿Activar descuentos ahora?
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-600">
            Los clientes verán los precios promocionales de inmediato. ¿Deseas
            continuar y guardar los cambios?
          </p>
          <DialogFooter className="mt-2 flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowConfirmModal(false)}
              className="w-full sm:w-auto"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={executeSave}
              disabled={saving}
              className="w-full bg-emerald-600 text-white hover:bg-emerald-700 sm:w-auto"
            >
              {saving ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Check className="mr-1.5 h-4 w-4" />
              )}
              Sí, activar y guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── A) CABECERA DE PÁGINA Y ESTADO ──────────────────────────────── */}
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-2xl font-bold text-gray-900">
            Promociones Web
          </h1>
          <span
            suppressHydrationWarning
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-0.5 text-[11px] font-bold uppercase tracking-wide",
              statusBadge.badgeClass
            )}
          >
            {statusBadge.label}
          </span>
        </div>
        <p suppressHydrationWarning className="text-sm text-gray-500">
          {statusBadge.description}
        </p>
        {lastSaved.updatedAt && (
          <p suppressHydrationWarning className="text-xs text-gray-400">
            Último guardado:{" "}
            {formatVenezuelaDateTime(lastSaved.updatedAt).replace(
              /[\u00a0\u202f]/g,
              " "
            )}{" "}
            {lastSaved.updatedBy ? `por ${lastSaved.updatedBy}` : ""}
          </p>
        )}
      </div>

      {isDirty && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 sm:text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle size={15} className="shrink-0 text-amber-600" />
            <span className="truncate">
              Tienes modificaciones sin guardar.
            </span>
          </div>
          <span className="shrink-0 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            Sin guardar
          </span>
        </div>
      )}

      {/* ─── GRID PRINCIPAL: CAMPAÑA + DESCUENTOS ────────────────────────── */}
      <div className="grid gap-5 lg:grid-cols-2 lg:gap-6">
        {/* ─── B) TARJETA "CAMPAÑA" ─────────────────────────────────────── */}
        <Card className="min-w-0">
          <CardHeader className="border-b border-gray-100 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-gray-600" />
              Campaña y tema visual
            </CardTitle>
            <CardDescription>
              Define el nombre interno, los colores de la campaña y la etiqueta
              en los productos.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="promo-campaign-name">Nombre de la campaña *</Label>
              <Input
                id="promo-campaign-name"
                value={campaignName}
                onChange={(e) => setCampaignName(e.target.value)}
                placeholder="Ej. Black Friday 2026"
              />
              <p className="text-xs text-gray-400">
                Se guarda en los pedidos para los reportes del Hub.
              </p>
            </div>

            <div className="space-y-2">
              <Label>Tema visual</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {Object.values(THEME_PRESETS).map((preset) => {
                  const isSelected = themePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setThemePreset(preset.id)}
                      className={cn(
                        "flex flex-col items-start rounded-lg border p-3 text-left transition-colors",
                        isSelected
                          ? "border-gray-900 bg-gray-50 ring-1 ring-gray-900"
                          : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50/50"
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-gray-900">
                          {preset.name}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {preset.swatchColors.map((hex, sIdx) => (
                            <span
                              key={sIdx}
                              className="h-3.5 w-3.5 rounded-full border border-black/15"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                      </div>
                      <span className="mt-1 line-clamp-2 text-xs text-gray-500">
                        {preset.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="promo-badge-text">
                Texto de la etiqueta en productos *
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  id="promo-badge-text"
                  value={badgeText}
                  onChange={(e) => setBadgeText(e.target.value)}
                  placeholder="Ej. Black Friday, Oferta"
                  className="flex-1"
                />
                <div className="flex items-center gap-2 sm:shrink-0">
                  <span className="text-xs text-gray-400 sm:hidden">
                    Vista previa:
                  </span>
                  <span
                    className={cn(
                      "inline-block rounded-md px-2.5 py-1 text-xs shadow-sm",
                      currentTheme.badgePreviewClass
                    )}
                  >
                    {badgeText || "Etiqueta"}
                  </span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ─── D) TARJETA "DESCUENTOS" ───────────────────────────────────── */}
        <Card className="min-w-0">
          <CardHeader className="border-b border-gray-100 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <DollarSign className="h-4 w-4 text-gray-600" />
              Vigencia y canales de descuento
            </CardTitle>
            <CardDescription>
              Controla cuándo y en qué canales aplican los precios
              promocionales.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Switch descuentosActive */}
            <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50/70 p-3.5">
              <div className="min-w-0 space-y-0.5">
                <Label
                  htmlFor="promo-discounts-switch"
                  className="cursor-pointer font-semibold text-gray-900"
                >
                  Descuentos activos
                </Label>
                <p className="text-xs text-gray-500">
                  Si está apagado, no aplica ningún descuento aunque las fechas
                  coincidan.
                </p>
              </div>
              <Switch
                id="promo-discounts-switch"
                checked={discountsActive}
                onCheckedChange={setDiscountsActive}
              />
            </div>

            {/* Canales donde aplica */}
            <div className="space-y-2.5 rounded-lg border border-gray-200 bg-white p-3.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Canales donde aplica
              </p>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-gray-900 text-white">
                      <Check size={11} />
                    </span>
                    <span className="font-medium text-gray-900">Tienda Web</span>
                  </div>
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                    Siempre incluido
                  </span>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={applyToOnline}
                    onChange={(e) => setApplyToOnline(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-gray-900 focus:ring-gray-900"
                  />
                  <div className="min-w-0">
                    <span className="font-medium text-gray-900">
                      Hub — Ventas Online / WhatsApp
                    </span>
                    <p className="text-[11px] text-gray-500">
                      Aplica al registrar pedidos de WhatsApp y carritos online.
                    </p>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={applyToStore}
                    onChange={(e) => setApplyToStore(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 text-gray-900 focus:ring-gray-900"
                  />
                  <div className="min-w-0">
                    <span className="font-medium text-gray-900">
                      Hub — Tienda Física
                    </span>
                    <p className="text-[11px] text-gray-500">
                      Aplica también en ventas presenciales (vendedora tienda).
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Fechas opcionales */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="promo-starts-at">
                  Inicio opcional (Caracas)
                </Label>
                <Input
                  id="promo-starts-at"
                  type="datetime-local"
                  value={startsAtLocal}
                  onChange={(e) => setStartsAtLocal(e.target.value)}
                  className="w-full max-w-full"
                />
                {startsAtLocal && (
                  <button
                    type="button"
                    onClick={() => setStartsAtLocal("")}
                    className="text-xs text-red-600 hover:underline"
                  >
                    Limpiar fecha de inicio
                  </button>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="promo-ends-at">Fin opcional (Caracas)</Label>
                <Input
                  id="promo-ends-at"
                  type="datetime-local"
                  value={endsAtLocal}
                  onChange={(e) => setEndsAtLocal(e.target.value)}
                  className="w-full max-w-full"
                />
                {endsAtLocal && (
                  <button
                    type="button"
                    onClick={() => setEndsAtLocal("")}
                    className="text-xs text-red-600 hover:underline"
                  >
                    Limpiar fecha de fin
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-blue-100 bg-blue-50/70 p-3 text-xs text-blue-800">
              <Info size={15} className="mt-0.5 shrink-0 text-blue-600" />
              <p>
                Si las dejas vacías, el interruptor manda. Si defines fechas,
                los descuentos aplican únicamente dentro de ese rango (hora de
                Venezuela, UTC-4).
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ─── C) TARJETA "BANNER WEB" Y PREVISUALIZACIÓN EN VIVO ──────────── */}
      <Card className="min-w-0">
        <CardHeader className="border-b border-gray-100 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-base">
                <Megaphone className="h-4 w-4 text-gray-600" />
                Banner web
              </CardTitle>
              <CardDescription>
                Anuncio superior visible en la tienda web.
              </CardDescription>
            </div>

            <div className="flex items-center gap-2.5">
              <Label
                htmlFor="promo-banner-switch"
                className="cursor-pointer text-xs font-medium text-gray-600"
              >
                {bannerActive ? "Banner activo" : "Banner oculto"}
              </Label>
              <Switch
                id="promo-banner-switch"
                checked={bannerActive}
                onCheckedChange={setBannerActive}
              />
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="promo-banner-title">
                Título del banner {bannerActive && "*"}
              </Label>
              <Input
                id="promo-banner-title"
                value={bannerTitle}
                onChange={(e) => setBannerTitle(e.target.value)}
                placeholder="Ej. ¡Semana Black Friday!"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="promo-banner-subtitle">Subtítulo (opcional)</Label>
              <Input
                id="promo-banner-subtitle"
                value={bannerSubtitle}
                onChange={(e) => setBannerSubtitle(e.target.value)}
                placeholder="Ej. Precios especiales desde 3 piezas"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="promo-banner-cta">Texto del botón (opcional)</Label>
              <Input
                id="promo-banner-cta"
                value={bannerCtaText}
                onChange={(e) => setBannerCtaText(e.target.value)}
                placeholder="Ej. Ver ofertas"
              />
            </div>
          </div>

          {/* Previsualización en vivo del banner */}
          <div className="space-y-2 border-t border-gray-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
              <span className="flex items-center gap-1.5 font-medium">
                <Eye size={14} />
                Previsualización en vivo
              </span>
              <span className="text-gray-400">Tema: {currentTheme.name}</span>
            </div>

            <div
              className={cn(
                "relative overflow-hidden rounded-xl border border-gray-200 bg-black p-5 sm:p-7 transition-all"
              )}
            >
              <div
                className={cn(
                  "pointer-events-none absolute inset-0 opacity-60",
                  currentTheme.bannerContainerClass
                )}
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-black/75 via-black/45 to-transparent" />

              <div className="relative z-10 max-w-xl space-y-2.5 text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      "inline-block shrink-0 rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider",
                      currentTheme.badgePreviewClass
                    )}
                  >
                    {badgeText || "OFERTA"}
                  </span>
                </div>

                <h3 className="text-xl sm:text-3xl font-normal uppercase tracking-tight leading-none text-white">
                  {bannerTitle || "Título del banner de promoción"}
                </h3>

                {bannerSubtitle && (
                  <p className="text-xs sm:text-sm text-neutral-200 leading-relaxed max-w-md">
                    {bannerSubtitle}
                  </p>
                )}

                <div className="pt-2 flex flex-wrap items-center gap-2.5">
                  <span
                    className={cn(
                      "inline-flex items-center px-5 py-2.5 text-[11px] font-semibold uppercase tracking-widest",
                      currentTheme.bannerButtonClass
                    )}
                  >
                    {bannerCtaText || "Ver ofertas"}
                  </span>
                  <span className="inline-flex items-center border border-white/60 px-4 py-2.5 text-[11px] font-normal uppercase tracking-widest text-white">
                    VER TIENDA
                  </span>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ─── E) TARJETA "GRUPOS DE DESCUENTO" ────────────────────────────── */}
      <Card className="min-w-0">
        <CardHeader className="border-b border-gray-100 pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-base">
                <Layers className="h-4 w-4 text-gray-600" />
                Grupos de descuento
              </CardTitle>
              <CardDescription>
                Asigna tipos de productos y define sus precios promocionales
                para 3+ y 6+ piezas.
              </CardDescription>
            </div>

            <Button
              type="button"
              size="sm"
              onClick={addGroup}
              className="w-full sm:w-auto"
            >
              <Plus size={15} className="mr-1.5" />
              Añadir grupo
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50/50 px-4 py-8 text-center">
              <Layers size={24} className="text-gray-400" />
              <p className="mt-2.5 text-sm font-semibold text-gray-900">
                No hay grupos de descuento
              </p>
              <p className="mt-1 max-w-sm text-xs text-gray-500">
                Crea al menos un grupo con sus categorías y precios para aplicar
                descuentos promocionales.
              </p>
              <Button
                type="button"
                size="sm"
                onClick={addGroup}
                className="mt-4"
              >
                <Plus size={14} className="mr-1.5" />
                Crear primer grupo
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              {groups.map((group, groupIdx) => {
                const groupCats = categories.filter((c) =>
                  matchesPromoGroupTypes(c.id, group.categoryIds)
                );

                const divMins = groupCats
                  .map((c) => c.minPriceDivisas)
                  .filter((v): v is number => v !== null);
                const divMaxs = groupCats
                  .map((c) => c.maxPriceDivisas)
                  .filter((v): v is number => v !== null);
                const minDivRef =
                  divMins.length > 0 ? Math.min(...divMins) : null;
                const maxDivRef =
                  divMaxs.length > 0 ? Math.max(...divMaxs) : null;

                const bcvMins = groupCats
                  .map((c) => c.minPriceBcv)
                  .filter((v): v is number => v !== null);
                const bcvMaxs = groupCats
                  .map((c) => c.maxPriceBcv)
                  .filter((v): v is number => v !== null);
                const minBcvRef =
                  bcvMins.length > 0 ? Math.min(...bcvMins) : null;
                const maxBcvRef =
                  bcvMaxs.length > 0 ? Math.max(...bcvMaxs) : null;

                const formatRef = (min: number | null, max: number | null) => {
                  if (min === null || max === null) return "Sin ref.";
                  if (min === max) return `$${min.toFixed(2)}`;
                  return `$${min.toFixed(2)} – $${max.toFixed(2)}`;
                };

                return (
                  <div
                    key={groupIdx}
                    className="min-w-0 rounded-xl border border-gray-200 bg-gray-50/60 p-3.5 sm:p-4"
                  >
                    {/* Cabecera del grupo */}
                    <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-900 text-xs font-semibold text-white">
                        {groupIdx + 1}
                      </span>
                      <Input
                        type="text"
                        value={group.name}
                        onChange={(e) =>
                          updateGroup(groupIdx, "name", e.target.value)
                        }
                        placeholder="Ej. Grupo 1 - Franelas"
                        className="min-w-0 flex-1 bg-white font-medium"
                      />

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-sm"
                          onClick={() => moveGroup(groupIdx, -1)}
                          disabled={groupIdx === 0}
                          title="Subir grupo"
                          aria-label="Subir grupo"
                        >
                          <ArrowUp size={14} />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-sm"
                          onClick={() => moveGroup(groupIdx, 1)}
                          disabled={groupIdx === groups.length - 1}
                          title="Bajar grupo"
                          aria-label="Bajar grupo"
                        >
                          <ArrowDown size={14} />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon-sm"
                          onClick={() => removeGroup(groupIdx)}
                          className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                          title="Eliminar grupo"
                          aria-label="Eliminar grupo"
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    </div>

                    <div className="mt-4 grid gap-5 lg:grid-cols-12">
                      {/* Selector múltiple de categorías */}
                      <div className="min-w-0 space-y-2 lg:col-span-5">
                        <Label className="text-xs font-semibold text-gray-700">
                          Tipos de producto ({group.categoryIds.length})
                        </Label>
                        <CategorySelector
                          allCategories={categories}
                          selectedCategoryIds={group.categoryIds}
                          currentGroupIndex={groupIdx}
                          categoryToGroupMap={categoryToGroupMap}
                          onToggleCategory={(catId) =>
                            toggleCategoryInGroup(groupIdx, catId)
                          }
                        />
                        <p className="text-[11px] leading-snug text-gray-500">
                          La promo se aplica según el campo Tipo de cada
                          producto. Si creas productos nuevos, usa exactamente
                          el mismo tipo.
                        </p>
                      </div>

                      {/* Precios 2x2: Cards en móvil, Tabla en desktop */}
                      <div className="min-w-0 space-y-2 lg:col-span-7">
                        <div className="flex items-center justify-between gap-2">
                          <Label className="text-xs font-semibold text-gray-700">
                            Precios promocionales (USD)
                          </Label>
                          <span className="text-[11px] text-gray-400">
                            6+ piezas ≤ 3+ piezas
                          </span>
                        </div>

                        {/* Vista móvil (< sm): 2 bloques apilados con inputs cómodos */}
                        <div className="space-y-2.5 sm:hidden">
                          {/* Bloque 3+ piezas */}
                          <div className="rounded-lg border border-gray-200 bg-white p-3">
                            <p className="mb-2 text-xs font-semibold text-gray-900">
                              3+ piezas (Paquete)
                            </p>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="block text-[11px] font-medium text-gray-600">
                                  Divisa
                                </label>
                                <div className="relative">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                                    $
                                  </span>
                                  <Input
                                    type="number"
                                    inputMode="decimal"
                                    step="0.01"
                                    min="0.01"
                                    value={group.price3Divisa}
                                    onChange={(e) =>
                                      updateGroup(
                                        groupIdx,
                                        "price3Divisa",
                                        e.target.value
                                      )
                                    }
                                    placeholder="0.00"
                                    className="h-9 pl-6 text-sm"
                                  />
                                </div>
                                <span className="block text-[10px] text-gray-400">
                                  Ref: {formatRef(minDivRef, maxDivRef)}
                                </span>
                              </div>

                              <div className="space-y-1">
                                <label className="block text-[11px] font-medium text-gray-600">
                                  BCV
                                </label>
                                <div className="relative">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                                    $
                                  </span>
                                  <Input
                                    type="number"
                                    inputMode="decimal"
                                    step="0.01"
                                    min="0.01"
                                    value={group.price3Bcv}
                                    onChange={(e) =>
                                      updateGroup(
                                        groupIdx,
                                        "price3Bcv",
                                        e.target.value
                                      )
                                    }
                                    placeholder="0.00"
                                    className="h-9 pl-6 text-sm"
                                  />
                                </div>
                                <span className="block text-[10px] text-gray-400">
                                  Ref: {formatRef(minBcvRef, maxBcvRef)}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Bloque 6+ piezas */}
                          <div className="rounded-lg border border-gray-200 bg-white p-3">
                            <p className="mb-2 text-xs font-semibold text-gray-900">
                              6+ piezas (Mayor)
                            </p>
                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="block text-[11px] font-medium text-gray-600">
                                  Divisa
                                </label>
                                <div className="relative">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                                    $
                                  </span>
                                  <Input
                                    type="number"
                                    inputMode="decimal"
                                    step="0.01"
                                    min="0.01"
                                    value={group.price6Divisa}
                                    onChange={(e) =>
                                      updateGroup(
                                        groupIdx,
                                        "price6Divisa",
                                        e.target.value
                                      )
                                    }
                                    placeholder="0.00"
                                    className="h-9 pl-6 text-sm"
                                  />
                                </div>
                                <span className="block text-[10px] text-gray-400">
                                  Ref: {formatRef(minDivRef, maxDivRef)}
                                </span>
                              </div>

                              <div className="space-y-1">
                                <label className="block text-[11px] font-medium text-gray-600">
                                  BCV
                                </label>
                                <div className="relative">
                                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-gray-400">
                                    $
                                  </span>
                                  <Input
                                    type="number"
                                    inputMode="decimal"
                                    step="0.01"
                                    min="0.01"
                                    value={group.price6Bcv}
                                    onChange={(e) =>
                                      updateGroup(
                                        groupIdx,
                                        "price6Bcv",
                                        e.target.value
                                      )
                                    }
                                    placeholder="0.00"
                                    className="h-9 pl-6 text-sm"
                                  />
                                </div>
                                <span className="block text-[10px] text-gray-400">
                                  Ref: {formatRef(minBcvRef, maxBcvRef)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Vista desktop (>= sm): Tabla 2x2 */}
                        <div className="hidden overflow-hidden rounded-lg border border-gray-200 bg-white sm:block">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-gray-200 bg-gray-50 text-gray-600">
                              <tr>
                                <th className="px-3 py-2.5 font-semibold">
                                  Escala
                                </th>
                                <th className="px-3 py-2.5 font-semibold">
                                  Divisa (USD)
                                </th>
                                <th className="px-3 py-2.5 font-semibold">
                                  BCV (Tasa oficial)
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              <tr>
                                <td className="px-3 py-2.5 font-semibold text-gray-900">
                                  3+ piezas
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="space-y-1">
                                    <div className="relative">
                                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">
                                        $
                                      </span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        value={group.price3Divisa}
                                        onChange={(e) =>
                                          updateGroup(
                                            groupIdx,
                                            "price3Divisa",
                                            e.target.value
                                          )
                                        }
                                        placeholder="0.00"
                                        className="h-8 pl-6 text-xs"
                                      />
                                    </div>
                                    <span className="block text-[11px] text-gray-400">
                                      Ref: {formatRef(minDivRef, maxDivRef)}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="space-y-1">
                                    <div className="relative">
                                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">
                                        $
                                      </span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        value={group.price3Bcv}
                                        onChange={(e) =>
                                          updateGroup(
                                            groupIdx,
                                            "price3Bcv",
                                            e.target.value
                                          )
                                        }
                                        placeholder="0.00"
                                        className="h-8 pl-6 text-xs"
                                      />
                                    </div>
                                    <span className="block text-[11px] text-gray-400">
                                      Ref: {formatRef(minBcvRef, maxBcvRef)}
                                    </span>
                                  </div>
                                </td>
                              </tr>

                              <tr>
                                <td className="px-3 py-2.5 font-semibold text-gray-900">
                                  6+ piezas
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="space-y-1">
                                    <div className="relative">
                                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">
                                        $
                                      </span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        value={group.price6Divisa}
                                        onChange={(e) =>
                                          updateGroup(
                                            groupIdx,
                                            "price6Divisa",
                                            e.target.value
                                          )
                                        }
                                        placeholder="0.00"
                                        className="h-8 pl-6 text-xs"
                                      />
                                    </div>
                                    <span className="block text-[11px] text-gray-400">
                                      Ref: {formatRef(minDivRef, maxDivRef)}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">
                                  <div className="space-y-1">
                                    <div className="relative">
                                      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">
                                        $
                                      </span>
                                      <Input
                                        type="number"
                                        step="0.01"
                                        min="0.01"
                                        value={group.price6Bcv}
                                        onChange={(e) =>
                                          updateGroup(
                                            groupIdx,
                                            "price6Bcv",
                                            e.target.value
                                          )
                                        }
                                        placeholder="0.00"
                                        className="h-8 pl-6 text-xs"
                                      />
                                    </div>
                                    <span className="block text-[11px] text-gray-400">
                                      Ref: {formatRef(minBcvRef, maxBcvRef)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ─── BARRA INFERIOR FIJA DE GUARDADO ─────────────────────────────── */}
      <div className="sticky bottom-3 z-20 flex flex-col gap-2.5 rounded-xl border border-gray-200 bg-white/95 p-3 shadow-lg backdrop-blur-md sm:bottom-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-3.5">
        <div className="flex items-center gap-2.5">
          <span
            className={cn(
              "h-2.5 w-2.5 shrink-0 rounded-full",
              isDirty ? "bg-amber-500" : "bg-emerald-500"
            )}
          />
          <span className="text-xs font-medium text-gray-600 sm:text-sm">
            {isDirty
              ? "Cambios pendientes de guardar"
              : "Configuración guardada"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handlePreviewClick}
            disabled={previewLoading}
            className={cn(
              "w-full sm:w-auto",
              isDirty &&
                "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 hover:text-amber-900"
            )}
            title={
              isDirty
                ? "Guarda primero para previsualizar los cambios"
                : "Abre la tienda web con vista previa de 2 horas"
            }
          >
            {previewLoading ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <ExternalLink size={14} className="mr-1.5" />
            )}
            Vista previa
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={handleSaveClick}
            disabled={saving}
            className="w-full sm:w-auto"
          >
            {saving ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save size={14} className="mr-1.5" />
            )}
            Guardar cambios
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── COMPONENTE SELECTOR MÚLTIPLE DE CATEGORÍAS CON BUSCADOR ─────────────────

function CategorySelector({
  allCategories,
  selectedCategoryIds,
  currentGroupIndex,
  categoryToGroupMap,
  onToggleCategory,
}: {
  allCategories: CategoryWithPricing[];
  selectedCategoryIds: string[];
  currentGroupIndex: number;
  categoryToGroupMap: Map<string, { groupIndex: number; groupName: string }>;
  onToggleCategory: (catId: string) => void;
}) {
  const [search, setSearch] = useState("");

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allCategories;
    return allCategories.filter(
      (c) =>
        c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q)
    );
  }, [allCategories, search]);

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-2.5 sm:p-3">
      {/* Buscador */}
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
        <Input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar tipo..."
          className="h-8 pl-8 pr-7 text-xs"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
            aria-label="Limpiar búsqueda"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Chips seleccionadas */}
      {selectedCategoryIds.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5 border-b border-gray-100 pb-2">
          {selectedCategoryIds.map((catId) => {
            const cat = allCategories.find(
              (c) => normalizePromoType(c.id) === normalizePromoType(catId)
            );
            return (
              <span
                key={catId}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-gray-900 px-2 py-0.5 text-[11px] font-medium text-white"
              >
                <span className="truncate">{cat?.name || catId.trim()}</span>
                <button
                  type="button"
                  onClick={() => onToggleCategory(catId)}
                  className="shrink-0 rounded hover:text-red-300"
                  aria-label={`Quitar ${cat?.name || catId}`}
                >
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      {/* Lista scrolleable */}
      <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
        {filteredCategories.length === 0 ? (
          <p className="py-3 text-center text-xs text-gray-400">
            No se encontraron tipos.
          </p>
        ) : (
          filteredCategories.map((cat) => {
            const isSelected = matchesPromoGroupTypes(
              cat.id,
              selectedCategoryIds
            );
            const assigned = categoryToGroupMap.get(normalizePromoType(cat.id));
            const isAssignedToOther =
              assigned && assigned.groupIndex !== currentGroupIndex;

            return (
              <button
                key={cat.id}
                type="button"
                disabled={Boolean(isAssignedToOther)}
                onClick={() => onToggleCategory(cat.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                  isSelected
                    ? "bg-gray-100 font-semibold text-gray-900"
                    : isAssignedToOther
                      ? "cursor-not-allowed bg-gray-50 text-gray-400"
                      : "text-gray-700 hover:bg-gray-50"
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <div
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                      isSelected
                        ? "border-gray-900 bg-gray-900 text-white"
                        : "border-gray-300 bg-white"
                    )}
                  >
                    {isSelected && <Check size={11} />}
                  </div>
                  <span className="truncate">{cat.name}</span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-[10px] text-gray-400">
                    {cat.productCount}{" "}
                    <span className="hidden sm:inline">
                      {cat.productCount === 1
                        ? "producto activo"
                        : "productos activos"}
                    </span>
                    <span className="sm:hidden">act.</span>
                  </span>
                  {isAssignedToOther && (
                    <span className="max-w-[90px] truncate rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                      en {assigned?.groupName}
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
