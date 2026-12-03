export interface ParsedWhatsAppItem {
  quantity: number;
  productName: string;
  subtotalUsd: number;
  unitPriceUsd: number;
  size: string;
  color?: string | null;
  tierTag?: string | null; // ej: "Docena", "Mayor", "Detal"
}

export type WhatsAppPaymentMethod =
  | "efectivo_bs"
  | "efectivo_usd"
  | "transferencia"
  | "zelle"
  | "pago_movil"
  | "usdt";

export interface ParsedWhatsAppCustomer {
  customer_name: string;
  customer_lastname: string;
  doc_type: "V" | "P" | "J" | "E";
  doc_number: string;
  phone: string;
  address: string;
  shipping_company: string;
  payment_method: WhatsAppPaymentMethod | null;
  payment_reference?: string; // ej: "12345678"
  payment_photo?: string;
}

export interface ParsedWhatsAppOrder {
  items: ParsedWhatsAppItem[];
  customer: ParsedWhatsAppCustomer;
  totalUsd: number;
  rawText: string;
}

/**
 * Resuelve de forma determinista el método de pago de WhatsApp sin fallback:
 * - USDT y Binance tienen prioridad absoluta -> "usdt"
 * - "usd" solo cuenta como "efectivo_usd" cuando es palabra completa (\busd\b)
 * - Si no se reconoce (o viene vacío), devuelve null
 */
export function resolveWhatsAppPaymentType(
  raw?: string | null
): WhatsAppPaymentMethod | null {
  if (!raw) return null;

  // Quitar emoji de billete, formato markdown y sufijo "(Ref: ...)" que genera la tienda web
  const stripped = raw
    .replace(/^[\s💵\u{1F4B5}*_]+/u, "")
    .replace(/\(Ref:[\s\S]*$/i, "")
    .replace(/[*_]+$/g, "")
    .trim();

  if (!stripped) return null;

  const clean = stripped
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

  // 1. Valores exactos del enum
  if (clean === "usdt") return "usdt";
  if (clean === "zelle") return "zelle";
  if (clean === "pago_movil") return "pago_movil";
  if (clean === "transferencia") return "transferencia";
  if (clean === "efectivo_bs") return "efectivo_bs";
  if (clean === "efectivo_usd") return "efectivo_usd";

  // 2. USDT / Binance PRIMERO (antes de cualquier chequeo de usd o efectivo)
  if (clean.includes("usdt") || clean.includes("binance")) {
    return "usdt";
  }

  // 3. Zelle
  if (clean.includes("zelle")) {
    return "zelle";
  }

  // 4. Pago Móvil
  if (
    clean.includes("pago movil") ||
    clean.includes("pago_movil") ||
    /\bmovil\b/.test(clean)
  ) {
    return "pago_movil";
  }

  // 5. Transferencia / Banesco
  if (clean.includes("transferencia") || clean.includes("banesco")) {
    return "transferencia";
  }

  // 6. Efectivo en Bolívares
  if (
    clean.includes("efectivo") &&
    (/\bbs\b/.test(clean) || clean.includes("bolivar"))
  ) {
    return "efectivo_bs";
  }

  // 7. Efectivo USD / Divisas / "usd" como palabra completa
  if (
    clean.includes("efectivo") ||
    /\busd\b/.test(clean) ||
    /\bdivisas?\b/.test(clean) ||
    /\bdolar(?:es)?\b/.test(clean) ||
    clean === "$"
  ) {
    return "efectivo_usd";
  }

  return null;
}

export function parseWhatsAppOrderMessage(text: string): ParsedWhatsAppOrder {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);

  const items: ParsedWhatsAppItem[] = [];
  const customer: ParsedWhatsAppCustomer = {
    customer_name: "",
    customer_lastname: "",
    doc_type: "V",
    doc_number: "",
    phone: "",
    address: "",
    shipping_company: "",
    payment_method: null,
    payment_reference: "",
    payment_photo: "",
  };

  let totalUsd = 0;
  let inCustomerSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Detect separator lines
    if (line.includes("_________") || line.includes("----------")) {
      if (items.length > 0 || totalUsd > 0) {
        inCustomerSection = true;
      }
      continue;
    }

    // 1. Detect Total line
    const totalMatch = line.match(/\*?(?:🏺|Total USD:?)\s*(?:Total USD:?)?\s*\$?([\d.]+)\*?/i);
    if (totalMatch && totalMatch[1]) {
      totalUsd = parseFloat(totalMatch[1]);
      inCustomerSection = true;
      continue;
    }

    // 2. Parse Items section
    // Pattern: *_6x - Xoxo Garza Azul Rey dama ($19.98)_* or *6x - Xoxo Garza ($19.98)*
    const itemHeaderMatch = line.match(/^\*?_?(\d+)\s*x\s*-\s*(.+?)\s*\(\$([\d.]+)\)_?\*?$/i);
    if (itemHeaderMatch) {
      const quantity = parseInt(itemHeaderMatch[1], 10);
      const productName = itemHeaderMatch[2].trim();
      const subtotalUsd = parseFloat(itemHeaderMatch[3]);
      const unitPriceUsd = quantity > 0 ? parseFloat((subtotalUsd / quantity).toFixed(2)) : subtotalUsd;

      let size = "UNIQUE";
      let color: string | null = null;
      let tierTag: string | null = null;

      // Check next line for details (Talla: UNIQUE | Color: Azul [Docena])
      if (i + 1 < lines.length && lines[i + 1].includes("Talla:")) {
        const detailLine = lines[i + 1];
        i++; // skip next line in main loop

        // Talla
        const tallaMatch = detailLine.match(/Talla:\s*([^|\[]+)/i);
        if (tallaMatch) {
          size = tallaMatch[1].trim();
        }

        // Color
        const colorMatch = detailLine.match(/Color:\s*([^|\[]+)/i);
        if (colorMatch) {
          color = colorMatch[1].trim();
        }

        // Tier tag [Docena] or [Mayor] or [Detal]
        const tierMatch = detailLine.match(/\[(.*?)\]/);
        if (tierMatch) {
          tierTag = tierMatch[1].trim();
        }
      }

      items.push({
        quantity,
        productName,
        subtotalUsd,
        unitPriceUsd,
        size,
        color,
        tierTag,
      });
      continue;
    }

    // 3. Customer Info Section
    if (inCustomerSection || line.startsWith("📞") || line.startsWith("🆔") || line.startsWith("📍") || line.startsWith("💵")) {
      // Phone
      if (line.startsWith("📞")) {
        const rawPhone = line.replace("📞", "").trim();
        const digits = rawPhone.replace(/\D/g, "");
        if (digits.startsWith("58") && digits.length > 10) {
          customer.phone = `0${digits.slice(2)}`;
        } else if (digits.length === 9 || digits.length === 10) {
          customer.phone = digits.startsWith("0") ? digits : `0${digits}`;
        } else {
          customer.phone = digits;
        }
        continue;
      }

      // ID Doc
      if (line.startsWith("🆔")) {
        const idMatch = line.match(/🆔\s*([VPEJvpej])[\s\-]*(\d+)/i);
        if (idMatch) {
          customer.doc_type = idMatch[1].toUpperCase() as "V" | "P" | "J" | "E";
          customer.doc_number = idMatch[2].trim();
        }
        continue;
      }

      // Shipping & Address
      if (
        line.startsWith("📍") ||
        /^(?:env[ií]o|direcci[oó]n|destino|agencia|ubicaci[oó]n)\s*:/i.test(line)
      ) {
        const cleanShip = line.replace(/^(?:📍|\b(?:env[ií]o|direcci[oó]n|destino|agencia|ubicaci[oó]n)\s*:?)\s*/i, "").trim();
        if (cleanShip.includes(":")) {
          const parts = cleanShip.split(":");
          customer.shipping_company = parts[0].trim();
          customer.address = parts.slice(1).join(":").trim();
        } else if (cleanShip.includes("-")) {
          const parts = cleanShip.split("-");
          customer.shipping_company = parts[0].trim();
          customer.address = parts.slice(1).join("-").trim();
        } else {
          const companyMatch = cleanShip.match(/^(MRW|ZOOM|TEALCA|DOMESA|DHL|LIBERTY|SEREX|LAE)\s+(.+)$/i);
          if (companyMatch) {
            customer.shipping_company = companyMatch[1].toUpperCase();
            customer.address = companyMatch[2].trim();
          } else {
            customer.shipping_company = customer.shipping_company || "";
            customer.address = cleanShip;
          }
        }
        continue;
      }

      // Payment method (emoji 💵, explicit "Pago:/Método:" prefix, or bare handwritten payment line)
      const isExplicitPaymentLine =
        line.startsWith("💵") ||
        /^(?:m[eé]todo(?:\s+de\s+pago)?|forma\s+de\s+pago|pago)\s*:/i.test(line);
      const isBareCandidatePaymentLine =
        !isExplicitPaymentLine &&
        inCustomerSection &&
        line.length <= 50 &&
        !/^(?:📝|🖼|☝|🌐|🧾|💳|🔢|\bnota\s*:|\bref(?:\.|\b|erencia))/i.test(line);

      if (isExplicitPaymentLine || isBareCandidatePaymentLine) {
        const rawMethodPart = line.startsWith("💵")
          ? line
          : line.replace(/^(?:m[eé]todo(?:\s+de\s+pago)?|forma\s+de\s+pago|pago)\s*:/i, "");
        const detectedMethod = resolveWhatsAppPaymentType(rawMethodPart);

        if (isExplicitPaymentLine) {
          if (detectedMethod) {
            customer.payment_method = detectedMethod;
          }
          // Extract inline "(Ref: ...)" generated by cenicola-store-web on the same 💵 line
          const inlineRefMatch = line.match(/\(Ref:\s*([A-Za-z0-9\-_]{4,25})/i);
          if (
            inlineRefMatch &&
            !customer.payment_reference &&
            !/^efectivo$/i.test(inlineRefMatch[1].trim())
          ) {
            customer.payment_reference = inlineRefMatch[1].trim();
          }
          continue;
        } else if (detectedMethod) {
          customer.payment_method = detectedMethod;
          const inlineRefMatch = line.match(/\(Ref:\s*([A-Za-z0-9\-_]{4,25})/i);
          if (
            inlineRefMatch &&
            !customer.payment_reference &&
            !/^efectivo$/i.test(inlineRefMatch[1].trim())
          ) {
            customer.payment_reference = inlineRefMatch[1].trim();
          }
          continue;
        }
      }

      // Payment reference
      // Matches lines like: 🧾 Ref: 12345678, 💳 Referencia: 12345678, Ref: 12345678, Referencia: 12345678
      const refMatch = line.match(/(?:🧾|💳|🔢|\bRef(?:\.|\b|erencia)?:?\s*)\s*:?\s*([A-Za-z0-9\-_]{4,25})/i);
      if (
        refMatch &&
        !customer.payment_reference &&
        !/^efectivo$/i.test(refMatch[1].trim()) &&
        !line.includes("Resumen") &&
        !line.includes("Total") &&
        !line.includes("Q´ FRANELAS")
      ) {
        customer.payment_reference = refMatch[1].trim();
        continue;
      }

      // Name line (bold format *Nombre Apellido* without special characters/emojis)
      const nameMatch = line.match(/^\*?([A-Za-zÁÉÍÓÚáéíóúÑñ\s]{2,})\*?$/);
      if (
        nameMatch &&
        !customer.customer_name &&
        !line.includes("Resumen") &&
        !line.includes("Total") &&
        !line.includes("Q´ FRANELAS") &&
        !line.includes("Por favor")
      ) {
        const fullName = nameMatch[1].trim();
        const parts = fullName.split(/\s+/);
        customer.customer_name = parts[0] || "";
        customer.customer_lastname = parts.slice(1).join(" ") || "";
        continue;
      }
    }
  }

  // Efectivo (USD o Bs) nunca lleva referencia ni capture
  if (
    customer.payment_method === "efectivo_usd" ||
    customer.payment_method === "efectivo_bs"
  ) {
    customer.payment_reference = "";
    customer.payment_photo = "";
  }

  return {
    items,
    customer,
    totalUsd: totalUsd || items.reduce((sum, item) => sum + item.subtotalUsd, 0),
    rawText: text,
  };
}

export interface WhatsAppCustomerValidationErrors {
  customer_name?: string;
  customer_lastname?: string;
  doc_type?: string;
  doc_number?: string;
  phone?: string;
  shipping_company?: string;
  address?: string;
  payment_method?: string;
}

const VALID_DOC_TYPES = ["V", "P", "J", "E"] as const;
const NAME_CHARS_RE = /^[\p{L}\s.'-]+$/u;

export function validateWhatsAppCustomer(
  customer: Partial<ParsedWhatsAppCustomer> | null | undefined,
  channel: "online" | "tienda" = "online"
): {
  valid: boolean;
  errors: WhatsAppCustomerValidationErrors;
  missingLabels: string[];
  firstError: string | null;
} {
  const errors: WhatsAppCustomerValidationErrors = {};
  const missingLabels: string[] = [];

  if (!customer) {
    return {
      valid: false,
      errors: { customer_name: "Datos del cliente requeridos" },
      missingLabels: ["Datos del cliente"],
      firstError: "Datos del cliente requeridos",
    };
  }

  // 1. Nombre
  const name = (customer.customer_name ?? "").trim();
  if (!name) {
    errors.customer_name = "El nombre es obligatorio";
    missingLabels.push("Nombre");
  } else if (name.length < 2) {
    errors.customer_name = "Mínimo 2 caracteres";
    missingLabels.push("Nombre");
  } else if (!NAME_CHARS_RE.test(name)) {
    errors.customer_name = "Solo letras y espacios";
    missingLabels.push("Nombre");
  }

  // 2. Apellido
  const lastname = (customer.customer_lastname ?? "").trim();
  if (!lastname) {
    errors.customer_lastname = "El apellido es obligatorio";
    missingLabels.push("Apellido");
  } else if (lastname.length < 2) {
    errors.customer_lastname = "Mínimo 2 caracteres";
    missingLabels.push("Apellido");
  } else if (!NAME_CHARS_RE.test(lastname)) {
    errors.customer_lastname = "Solo letras y espacios";
    missingLabels.push("Apellido");
  }

  // 3. Cédula / Documento
  const docType = (customer.doc_type ?? "V").toUpperCase();
  if (!VALID_DOC_TYPES.includes(docType as (typeof VALID_DOC_TYPES)[number])) {
    errors.doc_type = "Tipo de documento inválido";
    missingLabels.push("Tipo de documento");
  }

  const docNumber = (customer.doc_number ?? "").trim();
  const maxDocLen = docType === "V" ? 9 : 15;
  if (!docNumber) {
    errors.doc_number = "La cédula es obligatoria";
    missingLabels.push("Cédula");
  } else if (!/^\d+$/.test(docNumber) || /^0+$/.test(docNumber)) {
    errors.doc_number = "Número de cédula inválido";
    missingLabels.push("Cédula");
  } else if (docNumber.length < 6) {
    errors.doc_number = "Mínimo 6 dígitos";
    missingLabels.push("Cédula");
  } else if (docNumber.length > maxDocLen) {
    errors.doc_number = `Máximo ${maxDocLen} dígitos`;
    missingLabels.push("Cédula");
  }

  // 4. Teléfono
  const rawPhone = (customer.phone ?? "").trim();
  const phoneDigits = rawPhone.replace(/\D/g, "");
  if (!rawPhone || !phoneDigits) {
    errors.phone = "El teléfono es obligatorio";
    missingLabels.push("Teléfono");
  } else if (
    phoneDigits.length < 10 ||
    phoneDigits.length > 15 ||
    /^0+$/.test(phoneDigits)
  ) {
    errors.phone = "Debe tener entre 10 y 15 dígitos";
    missingLabels.push("Teléfono");
  }

  // 5. Método de Pago
  const resolvedMethod = resolveWhatsAppPaymentType(customer.payment_method);
  if (!resolvedMethod) {
    errors.payment_method = "Selecciona un método de pago";
    missingLabels.push("Método de pago");
  }

  // 6. Empresa de Envío y Dirección (obligatorios en canal online)
  const shippingCompany = (customer.shipping_company ?? "").trim();
  if (channel === "online") {
    if (!shippingCompany) {
      errors.shipping_company = "La empresa de envío es obligatoria";
      missingLabels.push("Empresa de envío");
    } else if (shippingCompany.length < 2) {
      errors.shipping_company = "Mínimo 2 caracteres";
      missingLabels.push("Empresa de envío");
    }
  } else if (shippingCompany && shippingCompany.length < 2) {
    errors.shipping_company = "Mínimo 2 caracteres";
    missingLabels.push("Empresa de envío");
  }

  const address = (customer.address ?? "").trim();
  if (channel === "online") {
    if (!address) {
      errors.address = "La dirección o destino es obligatoria";
      missingLabels.push("Dirección");
    } else if (address.length < 5) {
      errors.address = "Mínimo 5 caracteres";
      missingLabels.push("Dirección");
    }
  } else if (address && address.length < 5) {
    errors.address = "Mínimo 5 caracteres";
    missingLabels.push("Dirección");
  }

  const errorMessages = Object.values(errors).filter(
    (msg): msg is string => Boolean(msg)
  );

  return {
    valid: errorMessages.length === 0,
    errors,
    missingLabels,
    firstError: errorMessages[0] ?? null,
  };
}
