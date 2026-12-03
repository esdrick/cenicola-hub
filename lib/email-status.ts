export type EmailStatusValue =
  | "sent"
  | "delivered"
  | "delivery_delayed"
  | "bounced"
  | "complained"
  | "quota_exceeded"
  | "failed"
  | "simulated";

export type EmailTypeValue =
  | "payment_verified"
  | "order_shipped"
  | "order_created"
  | "welcome"
  | "verification_pin"
  | "other";

export const EMAIL_STATUS_META: Record<
  EmailStatusValue,
  {
    label: string;
    shortLabel: string;
    badgeCls: string;
    dotCls: string;
    isProblem: boolean;
  }
> = {
  delivered: {
    label: "Entregado",
    shortLabel: "Entregado",
    badgeCls: "bg-emerald-100 text-emerald-800 border-emerald-200",
    dotCls: "bg-emerald-500",
    isProblem: false,
  },
  sent: {
    label: "Enviado (en tránsito)",
    shortLabel: "Enviado",
    badgeCls: "bg-sky-100 text-sky-800 border-sky-200",
    dotCls: "bg-sky-500",
    isProblem: false,
  },
  delivery_delayed: {
    label: "Entrega retrasada",
    shortLabel: "Retrasado",
    badgeCls: "bg-amber-100 text-amber-800 border-amber-200",
    dotCls: "bg-amber-500",
    isProblem: true,
  },
  bounced: {
    label: "Rebotado",
    shortLabel: "Rebotado",
    badgeCls: "bg-red-100 text-red-800 border-red-200",
    dotCls: "bg-red-500",
    isProblem: true,
  },
  complained: {
    label: "Marcado como spam",
    shortLabel: "Spam",
    badgeCls: "bg-rose-100 text-rose-800 border-rose-200",
    dotCls: "bg-rose-500",
    isProblem: true,
  },
  quota_exceeded: {
    label: "Límite agotado",
    shortLabel: "Límite agotado",
    badgeCls: "bg-orange-100 text-orange-900 border-orange-300",
    dotCls: "bg-orange-500",
    isProblem: true,
  },
  failed: {
    label: "Error de envío",
    shortLabel: "Fallido",
    badgeCls: "bg-red-100 text-red-800 border-red-200",
    dotCls: "bg-red-500",
    isProblem: true,
  },
  simulated: {
    label: "Simulado (dev)",
    shortLabel: "Simulado",
    badgeCls: "bg-gray-100 text-gray-700 border-gray-200",
    dotCls: "bg-gray-400",
    isProblem: false,
  },
};

export const EMAIL_TYPE_LABELS: Record<EmailTypeValue, string> = {
  payment_verified: "Pago verificado",
  order_shipped: "Guía de envío",
  order_created: "Confirmación de pedido",
  welcome: "Bienvenida",
  verification_pin: "PIN de verificación",
  other: "Otro",
};

export function canResendEmailType(type: EmailTypeValue): boolean {
  return type === "payment_verified" || type === "order_shipped";
}

/**
 * Marcador interno para contabilizar envíos externos (tienda web) en la cuota diaria
 * sin almacenar correo del cliente, asunto ni códigos PIN.
 */
export const EXTERNAL_WEB_EMAIL_MARKER = "[web-externo]";
