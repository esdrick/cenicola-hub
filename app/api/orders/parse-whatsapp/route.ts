import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/app/generated/prisma";
import { withRole, getClientIp } from "@/lib/api-auth";
import {
  parseWhatsAppOrderMessage,
  resolveWhatsAppPaymentType,
  validateWhatsAppCustomer,
} from "@/lib/whatsapp-parser";
import {
  generateOrderNumber,
  normalizeReference,
  validatePaymentReference,
  PAYMENT_TYPE_LABELS,
  SerializationConflictError,
  isSerializationError,
  withSerializableRetry,
} from "@/lib/order-utils";
import { getVenezuelaDateString } from "@/lib/date-utils";
import { getTasa } from "@/lib/tasa-cambio";
import { getSetting } from "@/lib/settings";
import { paymentTypeToPricingMethod } from "@/lib/pricing";
import {
  getActivePromoForChannel,
  resolvePromoPriceForProduct,
  type ActivePromoContext,
} from "@/lib/promotions";
import type { PaymentType } from "@/app/generated/prisma/client";

class WhatsAppDuplicateError extends Error {
  code: "REF_DUP_SAME_METHOD" | "REF_DUP_CROSS_METHOD" | "REF_DUP_BLOCKED_NON_ADMIN";
  orderNumber: string;
  paymentType: PaymentType;
  reference: string;

  constructor(
    code: "REF_DUP_SAME_METHOD" | "REF_DUP_CROSS_METHOD" | "REF_DUP_BLOCKED_NON_ADMIN",
    orderNumber: string,
    paymentType: PaymentType,
    reference: string
  ) {
    const methodLabel = PAYMENT_TYPE_LABELS[paymentType] ?? paymentType;
    const message =
      code === "REF_DUP_SAME_METHOD"
        ? `La referencia ${reference} ya fue utilizada con el método ${methodLabel} en la orden activa ${orderNumber}.`
        : code === "REF_DUP_BLOCKED_NON_ADMIN"
          ? `La referencia ${reference} ya está registrada en la orden activa ${orderNumber} con otro método de pago. Contacte con su administrador.`
          : `La referencia ${reference} ya existe en la orden activa ${orderNumber} con el método ${methodLabel}. Confirma explícitamente si deseas registrar la orden de todos modos.`;
    super(message);
    this.name = "WhatsAppDuplicateError";
    this.code = code;
    this.orderNumber = orderNumber;
    this.paymentType = paymentType;
    this.reference = reference;
  }
}

async function findActiveReferenceDuplicate(
  tx: Prisma.TransactionClient,
  hash: string,
  rawRef: string,
  paymentTypeFilter: PaymentType | { not: PaymentType }
): Promise<{ payment_type: PaymentType; order: { order_number: string } } | null> {
  const byHash = await tx.orderPayment.findFirst({
    where: {
      reference_hash: hash,
      payment_type: paymentTypeFilter,
      status: { not: "rechazado" },
      order: { status: { not: "cancelada" } },
    },
    select: {
      payment_type: true,
      order: { select: { order_number: true } },
    },
  });
  if (byHash) return byHash;

  // Fallback para cualquier pago activo histórico que tuviera reference_hash en null
  const legacyCandidates = await tx.orderPayment.findMany({
    where: {
      reference_hash: null,
      payment_type: paymentTypeFilter,
      status: { not: "rechazado" },
      order: { status: { not: "cancelada" } },
      reference: {
        contains: rawRef.trim(),
        mode: "insensitive",
      },
      NOT: {
        reference: { in: ["", "EFECTIVO", "EFECTIVO EN TIENDA"] },
      },
    },
    select: {
      reference: true,
      payment_type: true,
      order: { select: { order_number: true } },
    },
    take: 10,
  });

  const legacyMatch = legacyCandidates.find(
    (c) => normalizeReference(c.reference) === hash
  );
  return legacyMatch
    ? { payment_type: legacyMatch.payment_type, order: legacyMatch.order }
    : null;
}

function getOfficialCatalogUnitPrice(
  v: {
    price_bcv: { toNumber(): number } | number;
    price_divisas: { toNumber(): number } | number;
    price_bundle_bcv: { toNumber(): number } | number;
    price_bundle_divisas: { toNumber(): number } | number;
    price_mayor_bcv: { toNumber(): number } | number;
    price_mayor_divisas: { toNumber(): number } | number;
  },
  quantity: number,
  tierTag?: string | null,
  paymentType: PaymentType = "zelle",
  bundleThreshold = 3,
  mayorThreshold = 6
): number {
  const method = paymentTypeToPricingMethod(paymentType);

  const pBcv = typeof v.price_bcv === "number" ? v.price_bcv : v.price_bcv.toNumber();
  const pDivisasRaw = typeof v.price_divisas === "number" ? v.price_divisas : v.price_divisas.toNumber();
  const pDivisas = pDivisasRaw > 0 ? pDivisasRaw : pBcv;

  const pBundleBcvRaw = typeof v.price_bundle_bcv === "number" ? v.price_bundle_bcv : v.price_bundle_bcv.toNumber();
  const pBundleDivisasRaw = typeof v.price_bundle_divisas === "number" ? v.price_bundle_divisas : v.price_bundle_divisas.toNumber();

  const pMayorBcvRaw = typeof v.price_mayor_bcv === "number" ? v.price_mayor_bcv : v.price_mayor_bcv.toNumber();
  const pMayorDivisasRaw = typeof v.price_mayor_divisas === "number" ? v.price_mayor_divisas : v.price_mayor_divisas.toNumber();

  const pBundleBcv = pBundleBcvRaw > 0 ? pBundleBcvRaw : pBcv;
  const pBundleDivisas = pBundleDivisasRaw > 0 ? pBundleDivisasRaw : pDivisas;

  const pMayorBcv = pMayorBcvRaw > 0 ? pMayorBcvRaw : pBundleBcv;
  const pMayorDivisas = pMayorDivisasRaw > 0 ? pMayorDivisasRaw : pBundleDivisas;

  const tag = (tierTag || "").toLowerCase();

  if (method === "bcv") {
    if (tag.includes("mayor") || quantity >= mayorThreshold) return pMayorBcv;
    if (tag.includes("docena") || tag.includes("bundle") || tag.includes("paquete") || quantity >= bundleThreshold) return pBundleBcv;
    return pBcv;
  } else {
    if (tag.includes("mayor") || quantity >= mayorThreshold) return pMayorDivisas;
    if (tag.includes("docena") || tag.includes("bundle") || tag.includes("paquete") || quantity >= bundleThreshold) return pBundleDivisas;
    return pDivisas;
  }
}

type OfficialPriceWithPromo = {
  unitPrice: number;
  originalUnitPrice: number | null;
  promoCampaignName: string | null;
  promoGroupName: string | null;
  promoTier: number | null;
};

function resolveWhatsAppOfficialPrice(
  v: Parameters<typeof getOfficialCatalogUnitPrice>[0],
  productType: string | null | undefined,
  totalOrderQty: number,
  tierTag: string | null | undefined,
  paymentType: PaymentType,
  bundleThreshold: number,
  mayorThreshold: number,
  activePromo: ActivePromoContext | null
): OfficialPriceWithPromo {
  const normalUnitPrice = getOfficialCatalogUnitPrice(
    v,
    totalOrderQty,
    tierTag,
    paymentType,
    bundleThreshold,
    mayorThreshold
  );

  if (!activePromo) {
    return {
      unitPrice: normalUnitPrice,
      originalUnitPrice: null,
      promoCampaignName: null,
      promoGroupName: null,
      promoTier: null,
    };
  }

  const tag = (tierTag || "").toLowerCase();
  const effectiveQty = tag.includes("mayor")
    ? Math.max(totalOrderQty, mayorThreshold)
    : tag.includes("docena") || tag.includes("bundle") || tag.includes("paquete")
      ? Math.max(totalOrderQty, bundleThreshold)
      : totalOrderQty;

  const method = paymentTypeToPricingMethod(paymentType);
  const promo = resolvePromoPriceForProduct(
    activePromo,
    productType,
    method,
    effectiveQty,
    mayorThreshold,
    bundleThreshold
  );

  if (promo && promo.promoPrice < normalUnitPrice) {
    return {
      unitPrice: promo.promoPrice,
      originalUnitPrice: normalUnitPrice,
      promoCampaignName: promo.promoCampaignName,
      promoGroupName: promo.promoGroupName,
      promoTier: promo.promoTier,
    };
  }

  return {
    unitPrice: normalUnitPrice,
    originalUnitPrice: null,
    promoCampaignName: null,
    promoGroupName: null,
    promoTier: null,
  };
}

// POST /api/orders/parse-whatsapp
export async function POST(request: NextRequest) {
  // Allowed for admin, inventario, and vendedoras
  const auth = await withRole(["admin", "inventario", "vendedora_online", "vendedora_tienda"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body || !body.rawText) {
    return NextResponse.json({ error: "Mensaje de WhatsApp requerido" }, { status: 400 });
  }

  const channel = (body.channel === "tienda" ? "tienda" : "online") as "online" | "tienda";
  const parsed = parseWhatsAppOrderMessage(body.rawText);

  if (parsed.items.length === 0) {
    return NextResponse.json({ error: "No se pudieron identificar ítems de pedido en el texto proporcionado" }, { status: 400 });
  }

  const cust = body.customer || parsed.customer;
  const resolvedPaymentType = resolveWhatsAppPaymentType(cust?.payment_method);

  if (body.action === "create_order" && !resolvedPaymentType) {
    return NextResponse.json(
      { error: "Debes seleccionar un método de pago antes de registrar la orden." },
      { status: 400 }
    );
  }

  // Solo para previsualizar precios mientras el usuario selecciona el método obligatorio en el modal
  const paymentType: PaymentType =
    resolvedPaymentType ?? (/BCV/i.test(body.rawText) ? "pago_movil" : "zelle");
  const totalOrderQty = parsed.items.reduce((sum, i) => sum + i.quantity, 0);

  const [mayorThreshold, bundleThreshold, activePromo] = await Promise.all([
    getSetting("mayor_threshold"),
    getSetting("bundle_threshold"),
    getActivePromoForChannel(channel),
  ]);

  // Process items and match against DB products & variants
  const matchedItems = await Promise.all(
    parsed.items.map(async (item, idx) => {
      // Allow overriding variant selection from client request payload if provided
      const clientOverrideVariantId = body.overrideVariants?.[idx];

      if (clientOverrideVariantId) {
        const overrideVar = await prisma.productVariant.findUnique({
          where: { id: clientOverrideVariantId },
          include: { product: { select: { id: true, name: true, type: true, color: true, photos: true, is_active: true } } },
        });
        if (overrideVar && (!overrideVar.is_active || !overrideVar.product.is_active)) {
          return {
            ...item,
            unitPriceUsd: 0,
            subtotalUsd: 0,
            officialUnitPrice: 0,
            officialSubtotalUsd: 0,
            originalUnitPrice: null,
            promoCampaignName: null,
            promoGroupName: null,
            promoTier: null,
            parsedUnitPrice: item.unitPriceUsd,
            parsedSubtotalUsd: item.subtotalUsd,
            isPriceTampered: false,
            matchedVariant: null,
            matchStatus: "deactivated" as const,
            deactivatedProductName: overrideVar.product.name,
            candidateVariants: [],
          };
        }
        if (overrideVar) {
          const stock = channel === "online" ? overrideVar.stock_online : overrideVar.stock_store;
          const resolved = resolveWhatsAppOfficialPrice(
            overrideVar,
            overrideVar.product.type,
            totalOrderQty,
            item.tierTag,
            paymentType,
            bundleThreshold,
            mayorThreshold,
            activePromo
          );
          const officialUnitPrice = resolved.unitPrice;
          const officialSubtotal = parseFloat((officialUnitPrice * item.quantity).toFixed(2));
          const isTampered = Math.abs(officialSubtotal - item.subtotalUsd) > 0.10;

          return {
            ...item,
            unitPriceUsd: officialUnitPrice,
            subtotalUsd: officialSubtotal,
            officialUnitPrice,
            officialSubtotalUsd: officialSubtotal,
            originalUnitPrice: resolved.originalUnitPrice,
            promoCampaignName: resolved.promoCampaignName,
            promoGroupName: resolved.promoGroupName,
            promoTier: resolved.promoTier,
            parsedUnitPrice: item.unitPriceUsd,
            parsedSubtotalUsd: item.subtotalUsd,
            isPriceTampered: isTampered,
            matchedVariant: {
              id: overrideVar.id,
              product_id: overrideVar.product.id,
              product_name: overrideVar.product.name,
              size: overrideVar.size,
              color: overrideVar.product.color,
              stock,
              price_divisas: officialUnitPrice,
              price_bcv: Number(overrideVar.price_bcv),
              photo: overrideVar.product.photos[0],
            },
            matchStatus: isTampered ? ("price_tampered" as const) : ("exact" as const),
          };
        }
      }

      // Clean product search query
      const searchTerms = item.productName
        .replace(/dama|caballero|niño|niña|unisex/gi, "")
        .trim();

      // Find candidates by product name
      const candidateProducts = await prisma.product.findMany({
        where: {
          is_active: true,
          OR: [
            { name: { contains: item.productName, mode: "insensitive" } },
            { name: { contains: searchTerms, mode: "insensitive" } },
          ],
        },
        include: {
          variants: {
            where: { is_active: true },
          },
        },
        take: 10,
      });

      let matchedVariant: {
        id: string;
        product_id: string;
        product_name: string;
        size: string;
        color: string | null;
        stock: number;
        price_divisas: number;
        price_bcv: number;
        photo?: string;
      } | null = null;

      let matchStatus: "exact" | "partial" | "price_tampered" | "not_found" | "deactivated" = "not_found";
      let deactivatedProductName: string | undefined;
      let officialUnitPrice = 0;
      let matchedPromoMeta: Omit<OfficialPriceWithPromo, "unitPrice"> = {
        originalUnitPrice: null,
        promoCampaignName: null,
        promoGroupName: null,
        promoTier: null,
      };
      let isTampered = false;

      const candidateList: Array<{
        id: string;
        product_id: string;
        product_name: string;
        size: string;
        color: string | null;
        stock: number;
        price_divisas: number;
        price_bcv: number;
      }> = [];

      for (const p of candidateProducts) {
        for (const v of p.variants) {
          const stock = channel === "online" ? v.stock_online : v.stock_store;
          const candidateResolved = resolveWhatsAppOfficialPrice(
            v,
            p.type,
            totalOrderQty,
            item.tierTag,
            paymentType,
            bundleThreshold,
            mayorThreshold,
            activePromo
          );
          const candidateOfficialPrice = candidateResolved.unitPrice;

          const candidateObj = {
            id: v.id,
            product_id: p.id,
            product_name: p.name,
            size: v.size,
            color: p.color,
            stock,
            price_divisas: candidateOfficialPrice,
            price_bcv: Number(v.price_bcv),
          };
          candidateList.push(candidateObj);

          // Size equality check
          const sizeMatch = v.size.trim().toLowerCase() === item.size.trim().toLowerCase();
          const colorMatch =
            !item.color ||
            !p.color ||
            p.color.trim().toLowerCase() === item.color.trim().toLowerCase() ||
            item.productName.toLowerCase().includes(p.color.toLowerCase());

          if (sizeMatch && colorMatch) {
            matchedVariant = {
              ...candidateObj,
              photo: p.photos[0],
            };
            officialUnitPrice = candidateOfficialPrice;
            matchedPromoMeta = {
              originalUnitPrice: candidateResolved.originalUnitPrice,
              promoCampaignName: candidateResolved.promoCampaignName,
              promoGroupName: candidateResolved.promoGroupName,
              promoTier: candidateResolved.promoTier,
            };
            const officialSubtotal = parseFloat((officialUnitPrice * item.quantity).toFixed(2));
            isTampered = Math.abs(officialSubtotal - item.subtotalUsd) > 0.10;
            matchStatus = isTampered ? "price_tampered" : "exact";
            break;
          } else if (sizeMatch && !matchedVariant) {
            matchedVariant = {
              ...candidateObj,
              photo: p.photos[0],
            };
            officialUnitPrice = candidateOfficialPrice;
            matchedPromoMeta = {
              originalUnitPrice: candidateResolved.originalUnitPrice,
              promoCampaignName: candidateResolved.promoCampaignName,
              promoGroupName: candidateResolved.promoGroupName,
              promoTier: candidateResolved.promoTier,
            };
            const officialSubtotal = parseFloat((officialUnitPrice * item.quantity).toFixed(2));
            isTampered = Math.abs(officialSubtotal - item.subtotalUsd) > 0.10;
            matchStatus = "partial";
          }
        }
        if (matchStatus === "exact" || matchStatus === "price_tampered") break;
      }

      if (!matchedVariant) {
        const inactiveMatch = await prisma.product.findFirst({
          where: {
            is_active: false,
            OR: [
              { name: { contains: item.productName, mode: "insensitive" } },
              ...(searchTerms ? [{ name: { contains: searchTerms, mode: "insensitive" as const } }] : []),
            ],
          },
          select: { id: true, name: true, color: true },
        });
        if (inactiveMatch) {
          matchStatus = "deactivated";
          deactivatedProductName = inactiveMatch.name;
        }
      }

      const effectiveUnitPrice = matchedVariant
        ? officialUnitPrice
        : matchStatus === "deactivated"
        ? 0
        : item.unitPriceUsd;
      const officialSubtotalUsd =
        matchStatus === "deactivated"
          ? 0
          : parseFloat((effectiveUnitPrice * item.quantity).toFixed(2));

      return {
        ...item,
        unitPriceUsd: effectiveUnitPrice,
        subtotalUsd: officialSubtotalUsd,
        officialUnitPrice,
        officialSubtotalUsd,
        originalUnitPrice: matchedPromoMeta.originalUnitPrice,
        promoCampaignName: matchedPromoMeta.promoCampaignName,
        promoGroupName: matchedPromoMeta.promoGroupName,
        promoTier: matchedPromoMeta.promoTier,
        parsedUnitPrice: item.unitPriceUsd,
        parsedSubtotalUsd: item.subtotalUsd,
        isPriceTampered: isTampered,
        matchedVariant,
        matchStatus,
        deactivatedProductName,
        candidateVariants: candidateList,
      };
    })
  );

  const rawSum = matchedItems.reduce((sum, i) => sum + i.officialSubtotalUsd, 0);
  const realTotalUsd = Math.ceil(parseFloat(rawSum.toFixed(2)));
  const isAnyPriceTampered = matchedItems.some((i) => i.isPriceTampered);
  const hasDeactivatedProducts = matchedItems.some((i) => i.matchStatus === "deactivated");

  // ACTION 1: DIRECT ORDER CREATION
  if (body.action === "create_order") {
    if (hasDeactivatedProducts && !body.confirmExcludeDeactivated) {
      return NextResponse.json(
        {
          error:
            "El mensaje incluye uno o más productos desactivados. Reemplázalos por un producto activo o confirma omitirlos antes de registrar la venta.",
          hasDeactivatedProducts: true,
        },
        { status: 400 }
      );
    }

    const validItems = matchedItems.filter((i) => i.matchedVariant);
    if (validItems.length === 0) {
      return NextResponse.json(
        { error: "Ningún producto seleccionado coincide con la base de datos para crear la orden" },
        { status: 400 }
      );
    }

    // STRICT ANTI-FRAUD GUARD: Block direct creation if prices in text were tampered
    if (isAnyPriceTampered) {
      return NextResponse.json(
        {
          error: `🚫 Registro de Venta Bloqueado: El precio impreso en el mensaje de WhatsApp difiere de la tarifa oficial de catálogo ($${realTotalUsd.toFixed(2)} USD) para este método de pago y volumen.`,
          isPriceTampered: true,
          realTotalUsd,
        },
        { status: 400 }
      );
    }

    const custValidation = validateWhatsAppCustomer(cust, channel);
    if (!custValidation.valid) {
      return NextResponse.json(
        {
          error:
            custValidation.missingLabels.length > 0
              ? `Completa o corrige los datos obligatorios antes de registrar la venta: ${custValidation.missingLabels.join(", ")}.`
              : custValidation.firstError || "Datos del cliente incompletos o inválidos.",
          fieldErrors: custValidation.errors,
        },
        { status: 400 }
      );
    }

    const customerName = cust.customer_name.trim();
    const customerLastname = cust.customer_lastname.trim();
    const docType = (cust.doc_type || "V").toUpperCase() as "V" | "P" | "J" | "E";
    const docNumber = cust.doc_number.trim();
    const customerIdDoc = `${docType}-${docNumber}`;
    const phone = cust.phone.replace(/\D/g, "");
    const rawAddress = cust.address?.trim() || "";
    const address = channel === "online" ? rawAddress : (rawAddress || "Venta en Tienda");
    const shippingCompany =
      channel === "online"
        ? cust.shipping_company.trim()
        : (cust.shipping_company?.trim() || "Tienda");

    const tasa = await getTasa(auth.session.id).catch(() => null);
    const isBcvPayment = paymentTypeToPricingMethod(paymentType) === "bcv";
    const amountVes = isBcvPayment && tasa?.rate
      ? parseFloat((realTotalUsd * tasa.rate).toFixed(2))
      : null;

    const ip = getClientIp(request);
    const isEfectivo = paymentType === "efectivo_bs" || paymentType === "efectivo_usd";

    try {
      const result = await withSerializableRetry(() =>
        prisma.$transaction(
          async (tx) => {
            // 1. Generate Order Number
            const orderNumber = await generateOrderNumber(tx, "ORD");

            // 2. Resolve Customer
            let customerId: string | null = null;
            if (docNumber && docNumber !== "00000000") {
              const existingCust = await tx.customer.findFirst({
                where: { doc_type: docType, doc_number: docNumber },
              });

              if (existingCust) {
                customerId = existingCust.id;
                const updateCust: { phone?: string; address?: string; name?: string; lastname?: string } = {};
                if (phone?.trim() && (!existingCust.phone || existingCust.phone.length < 5)) {
                  updateCust.phone = phone.trim();
                }
                if (rawAddress && (!existingCust.address || existingCust.address === "Venta de WhatsApp" || existingCust.address === "Venta en Tienda" || existingCust.address === "Sin dirección")) {
                  updateCust.address = rawAddress;
                }
                if (customerName?.trim() && customerName !== "Cliente" && (!existingCust.name || existingCust.name === "Cliente" || existingCust.name === "Cliente de tienda")) {
                  updateCust.name = customerName.trim();
                }
                if (customerLastname?.trim() && customerLastname !== "WhatsApp" && (!existingCust.lastname || existingCust.lastname === "WhatsApp" || existingCust.lastname === "Tienda")) {
                  updateCust.lastname = customerLastname.trim();
                }
                if (Object.keys(updateCust).length > 0) {
                  await tx.customer.update({ where: { id: existingCust.id }, data: updateCust });
                }
              } else {
                const createdCust = await tx.customer.create({
                  data: {
                    doc_type: docType,
                    doc_number: docNumber,
                    name: customerName,
                    lastname: customerLastname,
                    phone: phone || null,
                    address: rawAddress || null,
                  },
                });
                customerId = createdCust.id;
              }
            }

            // 3. Compute totals & verify stock
            const variantIds = Array.from(
              new Set(validItems.map((item) => item.matchedVariant?.id).filter((id): id is string => Boolean(id)))
            ).sort();

            if (variantIds.length > 0) {
              await tx.$queryRaw`
                SELECT id FROM product_variants
                WHERE id IN (${Prisma.join(variantIds)})
                ORDER BY id ASC
                FOR UPDATE
              `;
            }

            const orderItemsData: Array<{
              variant_id: string;
              quantity: number;
              unit_price_usd: number;
              subtotal_usd: number;
              quantity_bcv: number;
              subtotal_bcv_usd: number;
              quantity_divisas: number;
              subtotal_divisas_usd: number;
              variant_snapshot: object;
              promoCampaignName: string | null;
              promoGroupName: string | null;
              promoTier: number | null;
              originalUnitPrice: number | null;
            }> = [];

            for (const item of validItems) {
              const v = item.matchedVariant!;
              const variant = await tx.productVariant.findUnique({
                where: { id: v.id },
                include: { product: { select: { name: true, color: true, is_active: true } } },
              });

              if (!variant) throw new Error(`Variante ${v.id} no encontrada`);
              if (!variant.is_active || !variant.product.is_active) {
                throw new Error(`El producto "${variant.product.name}" está desactivado y no se puede vender`);
              }

              const availableStock = channel === "online" ? variant.stock_online : variant.stock_store;
              if (availableStock < item.quantity) {
                throw new Error(
                  `La prenda ${variant.product.name} (Talla ${variant.size}) no cuenta con stock suficiente o acaba de agotarse`
                );
              }

              const unitPrice = item.officialUnitPrice;
              const subtotal = item.officialSubtotalUsd;

              orderItemsData.push({
                variant_id: variant.id,
                quantity: item.quantity,
                unit_price_usd: unitPrice,
                subtotal_usd: subtotal,
                quantity_bcv: isBcvPayment ? item.quantity : 0,
                subtotal_bcv_usd: isBcvPayment ? subtotal : 0,
                quantity_divisas: isBcvPayment ? 0 : item.quantity,
                subtotal_divisas_usd: isBcvPayment ? 0 : subtotal,
                variant_snapshot: {
                  product_name: variant.product.name,
                  color: variant.product.color,
                  size: variant.size,
                  sku: variant.sku,
                },
                promoCampaignName: item.promoCampaignName ?? null,
                promoGroupName: item.promoGroupName ?? null,
                promoTier: item.promoTier ?? null,
                originalUnitPrice: item.originalUnitPrice ?? null,
              });

              // Deduct stock strictly
              const newOnline = channel === "online" ? variant.stock_online - item.quantity : variant.stock_online;
              const newStore = channel === "tienda" ? variant.stock_store - item.quantity : variant.stock_store;
              if (newOnline < 0 || newStore < 0) {
                throw new Error(
                  `La prenda ${variant.product.name} (Talla ${variant.size}) no cuenta con stock suficiente o acaba de agotarse`
                );
              }
              const newTotal = newOnline + newStore;

              await tx.productVariant.update({
                where: { id: variant.id },
                data: {
                  stock_online: newOnline,
                  stock_store: newStore,
                  stock_total: newTotal,
                },
              });

              // Create inventory movement
              await tx.inventoryMovement.create({
                data: {
                  variant_id: variant.id,
                  type: "salida_venta",
                  channel: channel === "online" ? "online" : "tienda",
                  qty_before: availableStock,
                  qty_change: -item.quantity,
                  qty_after: availableStock - item.quantity,
                  reason: `Venta WhatsApp #${orderNumber}`,
                  created_by: auth.session.id,
                },
              });
            }

            // 4. Validate payment reference if provided (Efectivo NEVER carries reference or capture)
            const rawPaymentRef = isEfectivo ? "" : (cust.payment_reference?.trim() ?? "");
            const hasPaymentRef = !isEfectivo && rawPaymentRef.length > 0;
            let paymentData = undefined;
            let confirmedCrossDup: { order_number: string; payment_type: PaymentType } | null = null;

            if (hasPaymentRef) {
              const refValidation = validatePaymentReference(paymentType, rawPaymentRef);
              if (!refValidation.valid) {
                throw new Error(refValidation.error || "Referencia de pago inválida");
              }
              const hash = normalizeReference(rawPaymentRef);

              // Misma referencia + mismo método en otra orden activa -> bloqueo estricto
              const sameMethodDup = await findActiveReferenceDuplicate(
                tx,
                hash,
                rawPaymentRef,
                paymentType
              );
              if (sameMethodDup) {
                throw new WhatsAppDuplicateError(
                  "REF_DUP_SAME_METHOD",
                  sameMethodDup.order.order_number,
                  sameMethodDup.payment_type,
                  rawPaymentRef
                );
              }

              // Misma referencia + otro método en otra orden activa:
              // - No admin (vendedoras / inventario): bloqueo directo sin opción de confirmar
              // - Admin: aviso y confirmación explícita
              const otherMethodDup = await findActiveReferenceDuplicate(
                tx,
                hash,
                rawPaymentRef,
                { not: paymentType }
              );
              if (otherMethodDup) {
                if (auth.session.role !== "admin") {
                  throw new WhatsAppDuplicateError(
                    "REF_DUP_BLOCKED_NON_ADMIN",
                    otherMethodDup.order.order_number,
                    otherMethodDup.payment_type,
                    rawPaymentRef
                  );
                }
                if (!body.confirmCrossMethodDuplicate) {
                  throw new WhatsAppDuplicateError(
                    "REF_DUP_CROSS_METHOD",
                    otherMethodDup.order.order_number,
                    otherMethodDup.payment_type,
                    rawPaymentRef
                  );
                }
                confirmedCrossDup = {
                  order_number: otherMethodDup.order.order_number,
                  payment_type: otherMethodDup.payment_type,
                };
              }

              paymentData = {
                create: {
                  payment_type: paymentType,
                  amount_usd: realTotalUsd,
                  amount_ves: amountVes,
                  exchange_rate_id: tasa?.id || null,
                  payment_date: new Date(getVenezuelaDateString()),
                  reference: rawPaymentRef,
                  reference_hash: hash,
                  payment_photo: cust.payment_photo?.trim() || null,
                  status: "pendiente" as const,
                },
              };
            }

            // 5. Create Order
            const newOrder = await tx.order.create({
              data: {
                order_number: orderNumber,
                channel,
                status: "pendiente_pago",
                customer_id: customerId,
                customer_name: customerName,
                customer_lastname: customerLastname,
                customer_id_doc: customerIdDoc,
                address,
                shipping_company: shippingCompany,
                total_usd: realTotalUsd,
                pricing_method: paymentTypeToPricingMethod(paymentType),
                total_divisas_usd: isBcvPayment ? 0 : realTotalUsd,
                total_bcv_usd: isBcvPayment ? realTotalUsd : 0,
                exchange_rate_id: tasa?.id || null,
                notes: `Venta importada directamente de WhatsApp (Vendedor: ${auth.session.name})`,
                created_by: auth.session.id,
                items: {
                  createMany: {
                    data: orderItemsData,
                  },
                },
                ...(paymentData ? { payments: paymentData } : {}),
              },
            });

            // 6. Audit Log
            await tx.auditLog.create({
              data: {
                user_id: auth.session.id,
                action: "CREATE",
                entity_type: "Order",
                entity_id: newOrder.id,
                data_after: {
                  order_number: newOrder.order_number,
                  total_usd: realTotalUsd,
                  payment_type: paymentType,
                  source: "whatsapp_import",
                  ...(confirmedCrossDup
                    ? { cross_method_duplicate_confirmed: confirmedCrossDup }
                    : {}),
                },
                ip_address: ip,
              },
            });

            return newOrder;
          },
          { isolationLevel: "Serializable" }
        )
      );

      return NextResponse.json({
        orderId: result.id,
        orderNumber: result.order_number,
        message: "¡Orden creada automáticamente con éxito!",
      });
    } catch (err: unknown) {
      if (err instanceof WhatsAppDuplicateError) {
        return NextResponse.json(
          {
            error: err.message,
            code: err.code,
            duplicateOrder: err.orderNumber,
            ...(err.code !== "REF_DUP_BLOCKED_NON_ADMIN"
              ? {
                  duplicatePaymentType: err.paymentType,
                  duplicatePaymentLabel:
                    PAYMENT_TYPE_LABELS[err.paymentType] ?? err.paymentType,
                }
              : {}),
          },
          { status: 409 }
        );
      }

      if (err instanceof SerializationConflictError || isSerializationError(err)) {
        return NextResponse.json(
          {
            error:
              "Hubo otra operación simultánea en este momento. Por favor, inténtalo de nuevo.",
          },
          { status: 409 }
        );
      }

      if (typeof err === "object" && err !== null && "code" in err) {
        const prismaErr = err as { code?: string; message?: string };
        if (
          prismaErr.code === "P2010" ||
          prismaErr.code === "P2002" ||
          (typeof prismaErr.message === "string" && prismaErr.message.includes("violates check constraint"))
        ) {
          return NextResponse.json(
            { error: "Uno de los productos seleccionados no cuenta con stock suficiente o acaba de agotarse." },
            { status: 422 }
          );
        }
      }
      const msg = err instanceof Error ? err.message : "Error al crear la orden directamente";
      const status = msg.includes("no cuenta con stock suficiente") ? 422 : 400;
      return NextResponse.json({ error: msg }, { status });
    }
  }

  const sanitizedPreviewCustomer = {
    ...cust,
    payment_method: resolvedPaymentType,
    ...(resolvedPaymentType === "efectivo_bs" || resolvedPaymentType === "efectivo_usd"
      ? { payment_reference: "", payment_photo: "" }
      : {}),
  };

  return NextResponse.json({
    parsedCustomer: sanitizedPreviewCustomer,
    items: matchedItems,
    totalUsd: realTotalUsd,
    isAnyPriceTampered,
  });
}
