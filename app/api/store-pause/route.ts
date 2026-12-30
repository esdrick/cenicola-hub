import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withRole } from "@/lib/api-auth";
import {
  STORE_PAUSE_SETTING_KEY,
  evaluateStorePauseWindow,
  getStorePauseConfig,
  notifyStorePauseRevalidate,
  validateStorePauseInput,
  type StorePauseConfig,
} from "@/lib/store-pause";

export async function GET() {
  const auth = await withRole(["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const config = await getStorePauseConfig();
    const evaluated = evaluateStorePauseWindow(config);
    return NextResponse.json({
      config,
      evaluated,
    });
  } catch (error) {
    console.error("GET /api/store-pause error:", error);
    return NextResponse.json(
      { error: "Error al cargar el estado de la tienda web" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await withRole(["admin"]);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => null);
    const validation = validateStorePauseInput(body);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const previous = await getStorePauseConfig();
    const nowIso = new Date().toISOString();

    const nextConfig: StorePauseConfig = {
      ...validation.sanitized,
      updatedAt: nowIso,
      updatedBy: auth.session.name,
    };

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      null;

    await prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: STORE_PAUSE_SETTING_KEY },
        create: {
          key: STORE_PAUSE_SETTING_KEY,
          value: JSON.stringify(nextConfig),
          updated_by: auth.session.id,
        },
        update: {
          value: JSON.stringify(nextConfig),
          updated_by: auth.session.id,
        },
      });

      await tx.auditLog.create({
        data: {
          user_id: auth.session.id,
          action: "UPDATE_STORE_PAUSE",
          entity_type: "system_setting",
          entity_id: STORE_PAUSE_SETTING_KEY,
          data_before: previous,
          data_after: nextConfig,
          ip_address: ip,
        },
      });
    });

    const revalidateNotice = await notifyStorePauseRevalidate();
    const evaluated = evaluateStorePauseWindow(nextConfig);

    return NextResponse.json({
      ok: true,
      config: nextConfig,
      evaluated,
      revalidateNotice,
    });
  } catch (error) {
    console.error("PUT /api/store-pause error:", error);
    return NextResponse.json(
      { error: "Error al guardar la configuración de pausa de la tienda web" },
      { status: 500 }
    );
  }
}
