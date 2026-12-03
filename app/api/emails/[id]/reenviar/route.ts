import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withRole } from "@/lib/api-auth";
import {
  sendOrderShippedEmail,
  sendPaymentVerifiedEmail,
  type EmailSendResult,
} from "@/lib/emails";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/emails/[id]/reenviar — Reenviar un correo registrado en email_logs
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withRole(["admin", "inventario"]);
  if (!auth.ok) return auth.response;

  const { id } = await params;

  let overrideEmail: string | undefined;
  try {
    const body = (await request.json()) as { to_email?: string };
    if (typeof body.to_email === "string" && body.to_email.trim()) {
      overrideEmail = body.to_email.trim().toLowerCase();
    }
  } catch {
    // body is optional
  }

  const log = await prisma.emailLog.findUnique({
    where: { id },
    include: {
      order: {
        include: {
          shipment: true,
        },
      },
    },
  });

  if (!log) {
    return NextResponse.json(
      { error: "Registro de correo no encontrado" },
      { status: 404 }
    );
  }

  const targetEmail = overrideEmail || log.to_email;
  if (!EMAIL_REGEX.test(targetEmail)) {
    return NextResponse.json(
      { error: "El correo electrónico de destino no es válido" },
      { status: 400 }
    );
  }

  if (!log.order) {
    return NextResponse.json(
      { error: "Este correo no está asociado a una orden activa" },
      { status: 400 }
    );
  }

  const order = log.order;
  const customerName = `${order.customer_name} ${order.customer_lastname}`.trim();
  let result: EmailSendResult;

  if (log.type === "payment_verified") {
    result = await sendPaymentVerifiedEmail({
      customerEmail: targetEmail,
      customerName,
      orderNumber: order.order_number,
      orderId: order.id,
      sentBy: auth.session.id,
    });
  } else if (log.type === "order_shipped") {
    if (!order.shipment) {
      return NextResponse.json(
        { error: "La orden no tiene registro de embalaje/guía para reenviar" },
        { status: 400 }
      );
    }
    result = await sendOrderShippedEmail({
      customerEmail: targetEmail,
      customerName,
      orderNumber: order.order_number,
      shippingCompany: order.shipping_company,
      trackingNumber: order.shipment.tracking_number,
      packagePhotoUrl: order.shipment.photo_package || null,
      guidePhotoUrl: order.shipment.photo_guide || null,
      orderId: order.id,
      sentBy: auth.session.id,
    });

    if (result.ok && !result.simulated) {
      await prisma.orderShipment
        .update({
          where: { id: order.shipment.id },
          data: {
            guide_email_sent_at: new Date(),
            guide_email_sent_to: targetEmail,
          },
        })
        .catch(console.error);
    }
  } else {
    return NextResponse.json(
      { error: "Este tipo de correo no soporta reenvío manual desde el panel" },
      { status: 400 }
    );
  }

  return NextResponse.json({
    ok: result.ok,
    emailSent: result.ok && !result.simulated,
    emailSimulated: Boolean(result.simulated),
    status: result.status,
    error: result.ok
      ? null
      : (result.userMessage ?? result.errorMessage ?? "Error al reenviar el correo"),
    errorCode: result.errorCode ?? null,
    logId: result.logId ?? null,
  });
}
