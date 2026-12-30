import { prisma } from "@/lib/prisma";
import { notifyStorePromoRevalidate } from "@/lib/promotions";
import {
  DEFAULT_STORE_PAUSE_CONFIG,
  STORE_PAUSE_SETTING_KEY,
  dateInputToVenezuelaIso,
  evaluateStorePauseWindow,
  type EvaluatedStorePause,
  type StorePauseConfig,
} from "./store-pause-client";

export * from "./store-pause-client";

export type StorePauseInput = {
  isPaused: boolean;
  title?: string;
  message?: string;
  startsAt?: string | null;
  endsAt?: string | null;
};

export function parseStorePauseJson(rawValue: string | null | undefined): StorePauseConfig {
  if (!rawValue) return { ...DEFAULT_STORE_PAUSE_CONFIG };
  try {
    const parsed = JSON.parse(rawValue) as Partial<StorePauseConfig>;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_STORE_PAUSE_CONFIG };
    }
    return {
      isPaused: Boolean(parsed.isPaused),
      title:
        typeof parsed.title === "string" && parsed.title.trim()
          ? parsed.title.trim()
          : DEFAULT_STORE_PAUSE_CONFIG.title,
      message:
        typeof parsed.message === "string" && parsed.message.trim()
          ? parsed.message.trim()
          : DEFAULT_STORE_PAUSE_CONFIG.message,
      startsAt: typeof parsed.startsAt === "string" && parsed.startsAt.trim() ? parsed.startsAt : null,
      endsAt: typeof parsed.endsAt === "string" && parsed.endsAt.trim() ? parsed.endsAt : null,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      updatedBy: typeof parsed.updatedBy === "string" ? parsed.updatedBy : null,
    };
  } catch {
    return { ...DEFAULT_STORE_PAUSE_CONFIG };
  }
}

export async function getStorePauseConfig(): Promise<StorePauseConfig> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: STORE_PAUSE_SETTING_KEY },
  });
  if (!row) return { ...DEFAULT_STORE_PAUSE_CONFIG };
  const parsed = parseStorePauseJson(row.value);
  return {
    ...parsed,
    updatedAt: parsed.updatedAt ?? row.updated_at.toISOString(),
  };
}

export async function getEvaluatedStorePause(now?: Date): Promise<EvaluatedStorePause> {
  const config = await getStorePauseConfig();
  return evaluateStorePauseWindow(config, now ?? new Date());
}

export function validateStorePauseInput(
  input: unknown
): { ok: true; sanitized: Omit<StorePauseConfig, "updatedAt" | "updatedBy"> } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Datos de configuración inválidos." };
  }

  const raw = input as Record<string, unknown>;
  if (typeof raw.isPaused !== "boolean") {
    return { ok: false, error: "El estado de pausa debe ser booleano." };
  }

  const title =
    typeof raw.title === "string" && raw.title.trim()
      ? raw.title.trim()
      : DEFAULT_STORE_PAUSE_CONFIG.title;

  if (title.length > 120) {
    return { ok: false, error: "El título no puede superar los 120 caracteres." };
  }

  const message =
    typeof raw.message === "string" && raw.message.trim()
      ? raw.message.trim()
      : DEFAULT_STORE_PAUSE_CONFIG.message;

  if (message.length > 400) {
    return { ok: false, error: "El mensaje no puede superar los 400 caracteres." };
  }

  const rawStartsAt = typeof raw.startsAt === "string" ? raw.startsAt.trim() : "";
  const rawEndsAt = typeof raw.endsAt === "string" ? raw.endsAt.trim() : "";

  const startsAt = rawStartsAt ? dateInputToVenezuelaIso(rawStartsAt, "start") : null;
  if (rawStartsAt && !startsAt) {
    return { ok: false, error: "La fecha de inicio no es válida." };
  }

  const endsAt = rawEndsAt ? dateInputToVenezuelaIso(rawEndsAt, "end") : null;
  if (rawEndsAt && !endsAt) {
    return { ok: false, error: "La fecha de finalización no es válida." };
  }

  if (startsAt && endsAt) {
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      return {
        ok: false,
        error: "La fecha de finalización debe ser igual o posterior a la fecha de inicio.",
      };
    }
  }

  if (raw.isPaused && endsAt && new Date(endsAt).getTime() <= Date.now()) {
    return {
      ok: false,
      error: "La fecha de finalización ya pasó. Cámbiala o bórrala para activar la pausa.",
    };
  }

  return {
    ok: true,
    sanitized: {
      isPaused: raw.isPaused,
      title,
      message,
      startsAt,
      endsAt,
    },
  };
}

/**
 * Reuses the existing storefront revalidation endpoint (/api/revalidate-promo),
 * which invalidates both "promo" and "store-pause" cache tags plus the root layout.
 */
export async function notifyStorePauseRevalidate() {
  return notifyStorePromoRevalidate();
}
