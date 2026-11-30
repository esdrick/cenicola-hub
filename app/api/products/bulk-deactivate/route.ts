import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withRole, getClientIp } from "@/lib/api-auth";
import { notifyStorePromoRevalidate } from "@/lib/promotions";

// POST /api/products/bulk-deactivate
export async function POST(request: NextRequest) {
  const auth = await withRole(["admin", "inventario"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const rawIds: unknown[] = Array.isArray(body?.productIds) ? body.productIds : [];
  const productIds: string[] = Array.from(
    new Set(rawIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))
  );

  if (productIds.length === 0) {
    return NextResponse.json({ error: "Selecciona al menos un producto para desactivar" }, { status: 400 });
  }

  const ip = getClientIp(request);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, is_active: true },
        include: {
          variants: {
            select: { id: true, size: true, stock_total: true, stock_online: true, stock_store: true },
          },
        },
      });

      const eligible: typeof products = [];
      const skippedWithStock: Array<{ id: string; name: string; color: string | null; totalStock: number }> = [];

      for (const p of products) {
        const totalStock = p.variants.reduce(
          (sum, v) => sum + Math.max(v.stock_total, v.stock_online + v.stock_store),
          0
        );
        if (totalStock > 0) {
          skippedWithStock.push({ id: p.id, name: p.name, color: p.color, totalStock });
        } else {
          eligible.push(p);
        }
      }

      if (eligible.length === 0) {
        return {
          deactivatedCount: 0,
          removedCartItemsCount: 0,
          skippedWithStock,
        };
      }

      const eligibleIds = eligible.map((p) => p.id);
      const eligibleVariantIds = eligible.flatMap((p) => p.variants.map((v) => v.id));

      let removedCartItemsCount = 0;
      if (eligibleVariantIds.length > 0) {
        const deletedCartItems = await tx.cartItem.deleteMany({
          where: {
            variant_id: { in: eligibleVariantIds },
            cart: { status: "active" },
          },
        });
        removedCartItemsCount = deletedCartItems.count;
      }

      await tx.product.updateMany({
        where: { id: { in: eligibleIds } },
        data: { is_active: false, quick_sale: false },
      });

      await tx.auditLog.createMany({
        data: eligible.map((p) => ({
          user_id: auth.session.id,
          action: "DEACTIVATE",
          entity_type: "Product",
          entity_id: p.id,
          data_before: {
            name: p.name,
            color: p.color,
            is_active: true,
            quick_sale: p.quick_sale,
          },
          data_after: {
            name: p.name,
            color: p.color,
            is_active: false,
            quick_sale: false,
            bulk: true,
          },
          ip_address: ip,
        })),
      });

      return {
        deactivatedCount: eligible.length,
        removedCartItemsCount,
        skippedWithStock,
      };
    });

    if (result.deactivatedCount === 0) {
      return NextResponse.json(
        {
          error:
            result.skippedWithStock.length > 0
              ? "Ninguno de los productos seleccionados pudo desactivarse porque aún tienen stock mayor a 0."
              : "No se encontraron productos activos entre los seleccionados.",
          skippedWithStock: result.skippedWithStock,
        },
        { status: 409 }
      );
    }

    const revalidate = await notifyStorePromoRevalidate();

    return NextResponse.json({
      success: true,
      deactivatedCount: result.deactivatedCount,
      removedCartItemsCount: result.removedCartItemsCount,
      skippedWithStock: result.skippedWithStock,
      storeRevalidated: revalidate.success,
      storeRevalidateMessage: revalidate.message,
    });
  } catch (err) {
    console.error("POST /api/products/bulk-deactivate:", err);
    return NextResponse.json({ error: "Error al desactivar los productos seleccionados" }, { status: 500 });
  }
}
