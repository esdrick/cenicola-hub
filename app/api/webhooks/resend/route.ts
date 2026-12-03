import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import type { EmailStatus } from "@/app/generated/prisma";
import { EXTERNAL_WEB_EMAIL_MARKER } from "@/lib/email-status";

const TIMESTAMP_TOLERANCE_SECONDS = 300; // 5 minutes

function verifySvixSignature(
  rawBody: string,
  headers: {
    id: string | null;
    timestamp: string | null;
    signature: string | null;
  },
  secret: string
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) return false;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsNum) > TIMESTAMP_TOLERANCE_SECONDS) {
    return false;
  }

  const secretKey = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  const keyBytes = Buffer.from(secretKey, "base64");
  const signedContent = `${id}.${timestamp}.${rawBody}`;
  const expectedSig = createHmac("sha256", keyBytes)
    .update(signedContent, "utf8")
    .digest("base64");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  const candidates = signature.split(" ");
  for (const candidate of candidates) {
    const [version, sig] = candidate.split(",", 2);
    if (version !== "v1" || !sig) continue;
    const sigBuf = Buffer.from(sig, "utf8");
    if (
      sigBuf.length === expectedBuf.length &&
      timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return true;
    }
  }

  return false;
}

interface ResendWebhookEvent {
  type: string;
  created_at?: string;
  data?: {
    email_id?: string;
    to?: string[];
    subject?: string;
    bounce?: {
      type?: string;
      subType?: string;
      message?: string;
    };
  };
}

const TERMINAL_STATUSES = new Set<EmailStatus>(["delivered", "bounced", "complained"]);

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("[RESEND WEBHOOK] RESEND_WEBHOOK_SECRET no está configurado.");
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 500 }
    );
  }

  const rawBody = await request.text();
  const isValid = verifySvixSignature(
    rawBody,
    {
      id: request.headers.get("svix-id"),
      timestamp: request.headers.get("svix-timestamp"),
      signature: request.headers.get("svix-signature"),
    },
    webhookSecret
  );

  if (!isValid) {
    console.warn("[RESEND WEBHOOK] Firma Svix inválida.");
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: ResendWebhookEvent;
  try {
    event = JSON.parse(rawBody) as ResendWebhookEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const resendEmailId = event.data?.email_id;
  if (!resendEmailId) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const eventDate = event.created_at ? new Date(event.created_at) : new Date();
  const validEventDate = Number.isNaN(eventDate.getTime()) ? new Date() : eventDate;

  const existing = await prisma.emailLog.findUnique({
    where: { resend_email_id: resendEmailId },
  });

  if (!existing) {
    // Email sent outside the Hub (e.g. web store). Record only an anonymous quota counter
    // on email.sent — never store recipient email, subject, or PIN codes.
    if (event.type === "email.sent") {
      await prisma.emailLog.upsert({
        where: { resend_email_id: resendEmailId },
        update: {},
        create: {
          resend_email_id: resendEmailId,
          type: "other",
          to_email: EXTERNAL_WEB_EMAIL_MARKER,
          subject: "[Correo externo web]",
          status: "sent",
          created_at: validEventDate,
          last_event_at: validEventDate,
        },
      });
      return NextResponse.json({ received: true, matched: false, countedExternal: true });
    }
    return NextResponse.json({ received: true, matched: false });
  }

  // Never store bounce/event details for anonymous external web counter rows
  if (existing.to_email === EXTERNAL_WEB_EMAIL_MARKER) {
    return NextResponse.json({ received: true, matched: true, ignoredExternal: true });
  }

  switch (event.type) {
    case "email.sent": {
      if (!TERMINAL_STATUSES.has(existing.status)) {
        await prisma.emailLog.update({
          where: { id: existing.id },
          data: {
            status: "sent",
            last_event_at: validEventDate,
          },
        });
      }
      break;
    }

    case "email.delivered": {
      await prisma.emailLog.update({
        where: { id: existing.id },
        data: {
          status: "delivered",
          delivered_at: validEventDate,
          last_event_at: validEventDate,
          error_code: null,
          error_message: null,
        },
      });
      break;
    }

    case "email.delivery_delayed": {
      if (!TERMINAL_STATUSES.has(existing.status)) {
        await prisma.emailLog.update({
          where: { id: existing.id },
          data: {
            status: "delivery_delayed",
            error_code: "DELIVERY_DELAYED",
            error_message:
              "Entrega retrasada temporalmente por el servidor del destinatario.",
            last_event_at: validEventDate,
          },
        });
      }
      break;
    }

    case "email.bounced": {
      const bounceType = event.data?.bounce?.type || "BOUNCED";
      const bounceSub = event.data?.bounce?.subType;
      const bounceMsg =
        event.data?.bounce?.message ||
        "El correo rebotó (dirección inexistente, inválida o buzón lleno).";

      await prisma.emailLog.update({
        where: { id: existing.id },
        data: {
          status: "bounced",
          bounced_at: validEventDate,
          last_event_at: validEventDate,
          error_code: bounceSub ? `${bounceType}:${bounceSub}` : bounceType,
          error_message: bounceMsg,
        },
      });
      break;
    }

    case "email.complained": {
      await prisma.emailLog.update({
        where: { id: existing.id },
        data: {
          status: "complained",
          last_event_at: validEventDate,
          error_code: "COMPLAINED",
          error_message: "El destinatario marcó el correo como spam.",
        },
      });
      break;
    }

    default:
      // Ignore other Resend events (email.opened, email.clicked, etc.)
      break;
  }

  return NextResponse.json({ received: true, matched: true, type: event.type });
}
