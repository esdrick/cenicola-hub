import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withAuth, withRole, getClientIp } from "@/lib/api-auth";
import { generateSku } from "@/lib/sku";
import { getSetting, saveCustomColor } from "@/lib/settings";
import { notifyStorePromoRevalidate } from "@/lib/promotions";

type Ctx = { params: { id: string } };

// GET /api/products/[id]
export async function GET(_req: NextRequest, { params }: Ctx) {
  const auth = await withAuth();
  if (!auth.ok) return auth.response;

  const product = await prisma.product.findUnique({
    where: { id: params.id },
    include: {
      variants: { orderBy: { size: "asc" } },
      creator: { select: { id: true, name: true } },
    },
  });

  if (!product) return NextResponse.json({ error: "Producto no encontrado" }, { status: 404 });

  return NextResponse.json({
    ...product,
    created_at: product.created_at.toISOString(),
    updated_at: product.updated_at.toISOString(),
    variants: product.variants.map((v) => ({
      ...v,
      price_bcv: Number(v.price_bcv),
      price_divisas: Number(v.price_divisas),
      price_bundle_bcv: Number(v.price_bundle_bcv),
      price_bundle_divisas: Number(v.price_bundle_divisas),
      price_mayor_bcv: Number(v.price_mayor_bcv),
      price_mayor_divisas: Number(v.price_mayor_divisas),
      updated_at: v.updated_at.toISOString(),
    })),
  });
}

// PUT /api/products/[id]
export async function PUT(request: NextRequest, { params }: Ctx) {
  const auth = await withRole(["admin", "inventario"]);
  if (!auth.ok) return auth.response;

  const existing = await prisma.product.findUnique({
    where: { id: params.id },
    include: { variants: true },
  });
  if (!existing) return NextResponse.json({ error: "Producto no encontrado" }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Cuerpo inválido" }, { status: 400 });

  const { name, type, color, description, photos, price_bcv, price_divisas, price_bundle_bcv, price_bundle_divisas, price_mayor_bcv, price_mayor_divisas, variants, quick_sale } = body;
  const ip = getClientIp(request);

  const dataBefore = { name: existing.name, type: existing.type, color: existing.color };

  try {
    await prisma.$transaction(async (tx) => {
      if (quick_sale === true && !existing.quick_sale) {
        const [count, limit] = await Promise.all([
          tx.product.count({ where: { quick_sale: true, is_active: true, id: { not: params.id } } }),
          getSetting("quick_sale_limit"),
        ]);
        if (count >= limit) throw new Error("QUICK_SALE_LIMIT");
      }

      const fmtTitle = (str?: string) => str?.trim() ? str.trim().split(" ").map((w) => w ? w.charAt(0).toUpperCase() + w.slice(1) : "").join(" ") : null;
      const targetName = fmtTitle(name) || existing.name;
      const targetColor = color !== undefined ? (color?.trim() ? fmtTitle(color) : null) : existing.color;

      // Duplicate product (name + color) check against other products
      const duplicate = await tx.product.findFirst({
        where: {
          id: { not: params.id },
          name: { equals: targetName, mode: "insensitive" },
          color: targetColor ? { equals: targetColor, mode: "insensitive" } : null,
          is_active: true,
        },
        select: { id: true },
      });
      if (duplicate) throw new Error(`DUP:${duplicate.id}`);

      await tx.product.update({
        where: { id: params.id },
        data: {
          name: targetName,
          type: fmtTitle(type) || existing.type,
          color: targetColor,
          description: description !== undefined ? (description?.trim() || null) : existing.description,
          photos: Array.isArray(photos) ? photos.filter(Boolean) : existing.photos,
          ...(typeof quick_sale === "boolean" && { quick_sale }),
        },
      });

      if (targetColor) {
        await saveCustomColor(targetColor, auth.session.id);
      }

      if (Array.isArray(variants)) {
        const pBcv       = price_bcv           != null ? parseFloat(Number(price_bcv).toFixed(2))           : null;
        const pDivisas   = price_divisas       != null ? parseFloat(Number(price_divisas).toFixed(2))       : null;
        const pBundleBcv = price_bundle_bcv    != null ? parseFloat(Number(price_bundle_bcv).toFixed(2))    : null;
        const pBundleDiv = price_bundle_divisas != null ? parseFloat(Number(price_bundle_divisas).toFixed(2)) : null;
        const pMayorBcv  = price_mayor_bcv     != null ? parseFloat(Number(price_mayor_bcv).toFixed(2))     : null;
        const pMayorDiv  = price_mayor_divisas != null ? parseFloat(Number(price_mayor_divisas).toFixed(2)) : null;

        for (const v of variants) {
          if (v.id) {
            // Update existing variant
            const ev = existing.variants.find((x) => x.id === v.id);
            if (!ev) continue;

            const stockOnline = Math.max(0, Math.floor(Number(v.stock_online) ?? ev.stock_online));
            const stockStore = Math.max(0, Math.floor(Number(v.stock_store) ?? ev.stock_store));
            const stockTotal = stockOnline + stockStore;
            const isActive = v.is_active ?? ev.is_active;

            await tx.productVariant.update({
              where: { id: v.id },
              data: {
                size: v.size?.trim() || ev.size,
                stock_online: stockOnline,
                stock_store: stockStore,
                stock_total: stockTotal,
                price_bcv:            pBcv       ?? Number(ev.price_bcv),
                price_divisas:        pDivisas   ?? Number(ev.price_divisas),
                price_bundle_bcv:     pBundleBcv ?? Number(ev.price_bundle_bcv),
                price_bundle_divisas: pBundleDiv ?? Number(ev.price_bundle_divisas),
                price_mayor_bcv:      pMayorBcv  ?? Number(ev.price_mayor_bcv),
                price_mayor_divisas:  pMayorDiv  ?? Number(ev.price_mayor_divisas),
                is_active: isActive,
              },
            });

            const totalChange = stockTotal - ev.stock_total;
            if (totalChange !== 0) {
              await tx.inventoryMovement.create({
                data: {
                  variant_id: v.id,
                  type: "ajuste",
                  channel: "total",
                  qty_before: ev.stock_total,
                  qty_change: totalChange,
                  qty_after: stockTotal,
                  reason: "Ajuste al editar producto",
                  created_by: auth.session.id,
                },
              });
            }
          } else {
            // New variant
            const size = v.size?.trim();
            if (!size) continue;

            const existingVariantWithSize = existing.variants.find(
              (ev) => ev.size.trim().toUpperCase() === size.toUpperCase()
            );

            if (existingVariantWithSize) {
              // If variant already existed in this product, update it instead of crashing
              const stockOnline = Math.max(0, Math.floor(Number(v.stock_online) ?? existingVariantWithSize.stock_online));
              const stockStore = Math.max(0, Math.floor(Number(v.stock_store) ?? existingVariantWithSize.stock_store));
              const stockTotal = stockOnline + stockStore;

              await tx.productVariant.update({
                where: { id: existingVariantWithSize.id },
                data: {
                  is_active: true,
                  stock_online: stockOnline,
                  stock_store: stockStore,
                  stock_total: stockTotal,
                  price_bcv:            pBcv       ?? Number(existingVariantWithSize.price_bcv),
                  price_divisas:        pDivisas   ?? Number(existingVariantWithSize.price_divisas),
                  price_bundle_bcv:     pBundleBcv ?? Number(existingVariantWithSize.price_bundle_bcv),
                  price_bundle_divisas: pBundleDiv ?? Number(existingVariantWithSize.price_bundle_divisas),
                  price_mayor_bcv:      pMayorBcv  ?? Number(existingVariantWithSize.price_mayor_bcv),
                  price_mayor_divisas:  pMayorDiv  ?? Number(existingVariantWithSize.price_mayor_divisas),
                },
              });

              const totalChange = stockTotal - existingVariantWithSize.stock_total;
              if (totalChange !== 0) {
                await tx.inventoryMovement.create({
                  data: {
                    variant_id: existingVariantWithSize.id,
                    type: "ajuste",
                    channel: "total",
                    qty_before: existingVariantWithSize.stock_total,
                    qty_change: totalChange,
                    qty_after: stockTotal,
                    reason: "Reactiva talla existente al editar producto",
                    created_by: auth.session.id,
                  },
                });
              }
            } else {
              const stockOnline = Math.max(0, Math.floor(Number(v.stock_online) || 0));
              const stockStore = Math.max(0, Math.floor(Number(v.stock_store) || 0));
              const stockTotal = stockOnline + stockStore;

              const newVariant = await tx.productVariant.create({
                data: {
                  product_id: params.id,
                  size,
                  sku: generateSku(targetName, size),
                  stock_online: stockOnline,
                  stock_store: stockStore,
                  stock_total: stockTotal,
                  price_bcv:            pBcv       ?? Number(existing.variants[0]?.price_bcv ?? 0),
                  price_divisas:        pDivisas   ?? Number(existing.variants[0]?.price_divisas ?? 0),
                  price_bundle_bcv:     pBundleBcv ?? Number(existing.variants[0]?.price_bundle_bcv ?? 0),
                  price_bundle_divisas: pBundleDiv ?? Number(existing.variants[0]?.price_bundle_divisas ?? 0),
                  price_mayor_bcv:      pMayorBcv  ?? Number(existing.variants[0]?.price_mayor_bcv ?? 0),
                  price_mayor_divisas:  pMayorDiv  ?? Number(existing.variants[0]?.price_mayor_divisas ?? 0),
                },
              });

              if (stockTotal > 0) {
                await tx.inventoryMovement.create({
                  data: {
                    variant_id: newVariant.id,
                    type: "entrada",
                    channel: "total",
                    qty_before: 0,
                    qty_change: stockTotal,
                    qty_after: stockTotal,
                    reason: "Nueva talla agregada",
                    created_by: auth.session.id,
                  },
                });
              }
            }
          }
        }
      }

      const effectiveQuickSale = typeof quick_sale === "boolean" ? quick_sale : existing.quick_sale;
      if (effectiveQuickSale) {
        const activeCount = await tx.productVariant.count({ where: { product_id: params.id, is_active: true } });
        if (activeCount !== 1) throw new Error("QUICK_SALE_SINGLE_VARIANT");
      }

      await tx.auditLog.create({
        data: {
          user_id: auth.session.id,
          action: "UPDATE",
          entity_type: "Product",
          entity_id: params.id,
          data_before: dataBefore,
          data_after: { name: targetName, type: type || existing.type, color: targetColor },
          ip_address: ip,
        },
      });
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.startsWith("DUP:")) {
      const existingId = msg.replace("DUP:", "");
      return NextResponse.json(
        { error: "Esta variante o producto ya existe con este nombre y color en el catálogo", existingId },
        { status: 409 }
      );
    }
    if (typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "P2002") {
      return NextResponse.json(
        { error: "Esta variante o combinación de talla/SKU ya existe en el catálogo", code: "VARIANT_EXISTS" },
        { status: 409 }
      );
    }
    if (msg === "QUICK_SALE_LIMIT") {
      const limit = await getSetting("quick_sale_limit");
      return NextResponse.json({ error: `Ya existen ${limit} productos marcados para venta rápida (límite configurado)` }, { status: 409 });
    }
    if (msg === "QUICK_SALE_SINGLE_VARIANT") {
      return NextResponse.json({ error: "Los productos de venta rápida deben tener exactamente una talla activa" }, { status: 400 });
    }
    console.error("PUT /api/products/[id]:", err);
    return NextResponse.json({ error: "Error al actualizar el producto" }, { status: 500 });
  }
}

// PATCH /api/products/[id] — Desactivar / Reactivar producto
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const auth = await withRole(["admin", "inventario"]);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  if (!body || typeof body.is_active !== "boolean") {
    return NextResponse.json({ error: "El campo is_active (boolean) es requerido" }, { status: 400 });
  }

  const targetActive: boolean = body.is_active;
  const ip = getClientIp(request);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.product.findUnique({
        where: { id: params.id },
        include: {
          variants: {
            select: {
              id: true,
              size: true,
              stock_total: true,
              stock_online: true,
              stock_store: true,
            },
          },
        },
      });

      if (!existing) throw new Error("NOT_FOUND");

      if (existing.is_active === targetActive) {
        return {
          changed: false,
          is_active: existing.is_active,
          removedCartItemsCount: 0,
        };
      }

      if (!targetActive) {
        // Desactivar: bloquear si alguna variante tiene stock > 0
        const variantsWithStock = existing.variants
          .map((v) => ({
            id: v.id,
            size: v.size,
            stock: Math.max(v.stock_total, v.stock_online + v.stock_store),
          }))
          .filter((v) => v.stock > 0);

        if (variantsWithStock.length > 0) {
          throw new Error(`HAS_STOCK:${JSON.stringify(variantsWithStock)}`);
        }

        const variantIds = existing.variants.map((v) => v.id);
        let removedCartItemsCount = 0;
        if (variantIds.length > 0) {
          const deletedCartItems = await tx.cartItem.deleteMany({
            where: {
              variant_id: { in: variantIds },
              cart: { status: "active" },
            },
          });
          removedCartItemsCount = deletedCartItems.count;
        }

        await tx.product.update({
          where: { id: params.id },
          data: { is_active: false, quick_sale: false },
        });

        await tx.auditLog.create({
          data: {
            user_id: auth.session.id,
            action: "DEACTIVATE",
            entity_type: "Product",
            entity_id: params.id,
            data_before: {
              name: existing.name,
              color: existing.color,
              is_active: true,
              quick_sale: existing.quick_sale,
            },
            data_after: {
              name: existing.name,
              color: existing.color,
              is_active: false,
              quick_sale: false,
              removed_cart_items: removedCartItemsCount,
            },
            ip_address: ip,
          },
        });

        return {
          changed: true,
          is_active: false,
          removedCartItemsCount,
        };
      } else {
        // Reactivar: validar que no exista otro producto activo con el mismo nombre y color
        const duplicate = await tx.product.findFirst({
          where: {
            id: { not: params.id },
            name: { equals: existing.name, mode: "insensitive" },
            color: existing.color ? { equals: existing.color, mode: "insensitive" } : null,
            is_active: true,
          },
          select: { id: true, name: true, color: true },
        });

        if (duplicate) {
          throw new Error(`DUP:${duplicate.id}`);
        }

        await tx.product.update({
          where: { id: params.id },
          data: { is_active: true },
        });

        await tx.auditLog.create({
          data: {
            user_id: auth.session.id,
            action: "REACTIVATE",
            entity_type: "Product",
            entity_id: params.id,
            data_before: {
              name: existing.name,
              color: existing.color,
              is_active: false,
            },
            data_after: {
              name: existing.name,
              color: existing.color,
              is_active: true,
            },
            ip_address: ip,
          },
        });

        return {
          changed: true,
          is_active: true,
          removedCartItemsCount: 0,
        };
      }
    });

    const revalidate = result.changed
      ? await notifyStorePromoRevalidate()
      : { success: true, message: "Sin cambios." };

    return NextResponse.json({
      success: true,
      is_active: result.is_active,
      removedCartItemsCount: result.removedCartItemsCount,
      storeRevalidated: revalidate.success,
      storeRevalidateMessage: revalidate.message,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "NOT_FOUND") {
      return NextResponse.json({ error: "Producto no encontrado" }, { status: 404 });
    }
    if (msg.startsWith("HAS_STOCK:")) {
      const variantsWithStock = JSON.parse(msg.replace("HAS_STOCK:", "")) as Array<{
        id: string;
        size: string;
        stock: number;
      }>;
      const summary = variantsWithStock.map((v) => `${v.size}: ${v.stock}`).join(", ");
      return NextResponse.json(
        {
          error: `No se puede desactivar mientras tenga stock disponible (${summary}). Lleva el stock a 0 manualmente primero.`,
          variantsWithStock,
        },
        { status: 409 }
      );
    }
    if (msg.startsWith("DUP:")) {
      const existingId = msg.replace("DUP:", "");
      return NextResponse.json(
        {
          error: "Ya existe otro producto activo con el mismo nombre y color en el catálogo.",
          existingId,
        },
        { status: 409 }
      );
    }
    console.error("PATCH /api/products/[id]:", err);
    return NextResponse.json({ error: "Error al cambiar el estado del producto" }, { status: 500 });
  }
}
