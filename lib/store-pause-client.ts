// Client-safe types, defaults, presets, and schedule evaluation for Store Pause (Vacation Mode)

export const STORE_PAUSE_SETTING_KEY = "store_pause_config";
export const VENEZUELA_TZ = "America/Caracas";
export const VENEZUELA_UTC_OFFSET = "-04:00";

export type StorePauseStatus = "inactive" | "scheduled" | "active" | "expired";

export type StorePauseConfig = {
  isPaused: boolean;
  title: string;
  message: string;
  startsAt: string | null;
  endsAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type EvaluatedStorePause = StorePauseConfig & {
  isEffectivelyPaused: boolean;
  status: StorePauseStatus;
  periodLabel: string | null;
};

export const DEFAULT_STORE_PAUSE_CONFIG: StorePauseConfig = {
  isPaused: false,
  title: "VOLVEMOS PRONTO",
  message:
    "Nuestra tienda online está en pausa temporal. Explora toda la colección y guarda tus prendas favoritas; reanudaremos los pedidos al finalizar este periodo.",
  startsAt: null,
  endsAt: null,
  updatedAt: null,
  updatedBy: null,
};

export const STORE_PAUSE_PRESETS = {
  volvemos_pronto: {
    label: "Volvemos pronto",
    title: "VOLVEMOS PRONTO",
    message:
      "Nuestra tienda online está en pausa temporal. Explora toda la colección y guarda tus prendas favoritas; reanudaremos los pedidos al finalizar este periodo.",
  },
  vacaciones: {
    label: "Vacaciones",
    title: "ESTAMOS DE VACACIONES",
    message:
      "Nuestro equipo se encuentra en periodo de vacaciones. Puedes seguir explorando el catálogo y guardar tus prendas favoritas; reanudaremos los pedidos y envíos al regresar.",
  },
  pausa_temporal: {
    label: "Pausa temporal",
    title: "COMPRAS PAUSADAS TEMPORALMENTE",
    message:
      "Estamos realizando ajustes de inventario para brindarte una mejor experiencia. Puedes seguir navegando por la colección y volver pronto para realizar tu pedido.",
  },
} as const;

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converts a YYYY-MM-DD date string (Venezuela local date) into an ISO timestamp.
 * - boundary "start": 00:00:00.000-04:00
 * - boundary "end":   23:59:59.999-04:00
 */
export function dateInputToVenezuelaIso(
  raw: string | null | undefined,
  boundary: "start" | "end"
): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (DATE_ONLY_REGEX.test(trimmed)) {
    const suffix = boundary === "start" ? "T00:00:00.000" : "T23:59:59.999";
    const parsed = new Date(`${trimmed}${suffix}${VENEZUELA_UTC_OFFSET}`);
    return isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  const parsed = new Date(trimmed);
  return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/**
 * Extracts YYYY-MM-DD in Venezuela timezone from an ISO string for <input type="date" />.
 */
export function isoToVenezuelaDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: VENEZUELA_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);

  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  if (!year || !month || !day) return "";
  return `${year}-${month}-${day}`;
}

function getVeDateParts(d: Date): { day: number; month: string; monthIndex: number; year: number } {
  const formatter = new Intl.DateTimeFormat("es-VE", {
    timeZone: VENEZUELA_TZ,
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const parts = formatter.formatToParts(d);
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  const month = (parts.find((p) => p.type === "month")?.value ?? "").toLowerCase();
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "2026");

  const numMonth = Number(
    new Intl.DateTimeFormat("en-CA", { timeZone: VENEZUELA_TZ, month: "2-digit" }).format(d)
  );
  return { day, month, monthIndex: numMonth, year };
}

/**
 * Formats the pause date window into a clean editorial Spanish string.
 * Examples:
 *  - "Del 24 de diciembre al 5 de enero"
 *  - "Del 10 al 15 de agosto"
 *  - "Hasta el 5 de enero"
 *  - "Desde el 24 de diciembre"
 */
export function formatStorePausePeriod(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined
): string | null {
  const startDate = startsAt ? new Date(startsAt) : null;
  const endDate = endsAt ? new Date(endsAt) : null;
  const hasStart = Boolean(startDate && !isNaN(startDate.getTime()));
  const hasEnd = Boolean(endDate && !isNaN(endDate.getTime()));

  if (!hasStart && !hasEnd) return null;

  if (hasStart && hasEnd && startDate && endDate) {
    const s = getVeDateParts(startDate);
    const e = getVeDateParts(endDate);

    if (s.year === e.year && s.monthIndex === e.monthIndex && s.day === e.day) {
      return `El ${s.day} de ${s.month}`;
    }
    if (s.year === e.year && s.monthIndex === e.monthIndex) {
      return `Del ${s.day} al ${e.day} de ${e.month}`;
    }
    return `Del ${s.day} de ${s.month} al ${e.day} de ${e.month}`;
  }

  if (hasEnd && endDate) {
    const e = getVeDateParts(endDate);
    return `Hasta el ${e.day} de ${e.month}`;
  }

  if (hasStart && startDate) {
    const s = getVeDateParts(startDate);
    return `Desde el ${s.day} de ${s.month}`;
  }

  return null;
}

/**
 * Pure evaluation of whether store purchases are effectively paused at `now`.
 */
export function evaluateStorePauseWindow(
  config: StorePauseConfig,
  now: Date | number = Date.now()
): EvaluatedStorePause {
  const nowMs = now instanceof Date ? now.getTime() : now;
  const periodLabel = formatStorePausePeriod(config.startsAt, config.endsAt);

  if (!config.isPaused) {
    return {
      ...config,
      isEffectivelyPaused: false,
      status: "inactive",
      periodLabel,
    };
  }

  const startMs = config.startsAt ? new Date(config.startsAt).getTime() : null;
  const endMs = config.endsAt ? new Date(config.endsAt).getTime() : null;

  if (endMs !== null && Number.isFinite(endMs) && nowMs >= endMs) {
    return {
      ...config,
      isEffectivelyPaused: false,
      status: "expired",
      periodLabel,
    };
  }

  if (startMs !== null && Number.isFinite(startMs) && nowMs < startMs) {
    return {
      ...config,
      isEffectivelyPaused: false,
      status: "scheduled",
      periodLabel,
    };
  }

  return {
    ...config,
    isEffectivelyPaused: true,
    status: "active",
    periodLabel,
  };
}
