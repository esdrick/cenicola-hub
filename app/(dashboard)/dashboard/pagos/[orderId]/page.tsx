export const dynamic = "force-dynamic";

import { redirect, notFound } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { PagoDetailClient } from "@/components/shared/pagos/PagoDetailClient";
import {
  findDuplicatePaymentAcrossActiveOrders,
  resolveOrderCustomerContact,
} from "@/lib/order-utils";
import type { PagoOrdenDetailJSON, PaymentType } from "@/types";

export default async function PagoDetailPage({
  params,
}: {
  params: { orderId: string };
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "admin" && session.role !== "inventario") redirect("/dashboard");

  const order = await prisma.order.findUnique({
    where: { id: params.orderId },
    include: {
      creator: { select: { id: true, name: true } },
      customer: { select: { id: true, phone: true, email: true } },
      customer_account: { select: { id: true, phone: true, email: true } },
      items: {
        include: {
          variant: {
            include: {
              product: { select: { id: true, name: true, color: true, photos: true } },
            },
          },
        },
      },
      payments: {
        include: {
          exchange_rate: { select: { rate_date: true, usd_to_ves: true } },
        },
        orderBy: { created_at: "desc" },
      },
    },
  });

  if (!order) notFound();

  const { phone: customerPhone, email: customerEmail } = await resolveOrderCustomerContact(order, prisma);

  // Detect duplicate references across other active orders (any payment method)
  const duplicates = new Map<string, { orderNumber: string; paymentType: PaymentType } | null>();
  for (const p of order.payments) {
    if (p.status === "rechazado") {
      duplicates.set(p.id, null);
      continue;
    }
    const dup = await findDuplicatePaymentAcrossActiveOrders(prisma, {
      excludeOrderId: order.id,
      paymentType: p.payment_type,
      reference: p.reference,
      referenceHash: p.reference_hash,
      sameMethodOnly: false,
    });
    duplicates.set(
      p.id,
      dup
        ? { orderNumber: dup.orderNumber, paymentType: dup.paymentType as PaymentType }
        : null
    );
  }

  const data: PagoOrdenDetailJSON = {
    id: order.id,
    order_number: order.order_number,
    channel: order.channel,
    status: order.status,
    customer_name: order.customer_name,
    customer_lastname: order.customer_lastname,
    customer_id_doc: order.customer_id_doc,
    customer_phone: customerPhone,
    customer_email: customerEmail,
    address: order.address,
    shipping_company: order.shipping_company,
    total_usd: Number(order.total_usd),
    pricing_method: order.pricing_method,
    total_bcv_usd: Number(order.total_bcv_usd),
    total_divisas_usd: Number(order.total_divisas_usd),
    is_partial_agreed: order.is_partial_agreed,
    partial_agreed_by: order.partial_agreed_by,
    notes: order.notes,
    created_by: order.created_by,
    created_at: order.created_at.toISOString(),
    updated_at: order.updated_at.toISOString(),
    creator: order.creator,
    items: order.items.map((item) => ({
      id: item.id,
      order_id: item.order_id,
      variant_id: item.variant_id,
      quantity: item.quantity,
      unit_price_usd: Number(item.unit_price_usd),
      subtotal_usd: Number(item.subtotal_usd),
      quantity_bcv: item.quantity_bcv,
      quantity_divisas: item.quantity_divisas,
      subtotal_bcv_usd: Number(item.subtotal_bcv_usd),
      subtotal_divisas_usd: Number(item.subtotal_divisas_usd),
      variant_snapshot: item.variant_snapshot,
      promo_campaign_name: item.promoCampaignName ?? null,
      promo_group_name: item.promoGroupName ?? null,
      promo_tier: item.promoTier ?? null,
      original_unit_price: item.originalUnitPrice != null ? Number(item.originalUnitPrice) : null,
      variant: {
        id: item.variant.id,
        size: item.variant.size,
        sku: item.variant.sku,
        updated_at: item.variant.updated_at.toISOString(),
        product: item.variant.product,
      },
    })),
    payments: order.payments.map((p) => {
      const dup = duplicates.get(p.id) ?? null;
      return {
        id: p.id,
        order_id: p.order_id,
        payment_type: p.payment_type,
        amount_usd: Number(p.amount_usd),
        amount_ves: p.amount_ves ? Number(p.amount_ves) : null,
        exchange_rate_id: p.exchange_rate_id,
        is_partial: p.is_partial,
        payment_date: p.payment_date.toISOString().slice(0, 10),
        payment_time: p.payment_time,
        reference: p.reference,
        reference_hash: p.reference_hash,
        payment_photo: p.payment_photo,
        status: p.status,
        rejection_reason: p.rejection_reason,
        verified_by: p.verified_by,
        verified_at: p.verified_at?.toISOString() ?? null,
        created_at: p.created_at.toISOString(),
        exchange_rate: p.exchange_rate
          ? {
              rate_date: p.exchange_rate.rate_date.toISOString().slice(0, 10),
              usd_to_ves: Number(p.exchange_rate.usd_to_ves),
            }
          : null,
        duplicate_order_number: dup?.orderNumber ?? null,
        duplicate_payment_type: dup?.paymentType ?? null,
      };
    }),
  };

  return <PagoDetailClient order={data} isAdmin={session.role === "admin"} />;
}
