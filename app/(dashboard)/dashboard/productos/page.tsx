import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { buttonVariants } from "@/components/ui/button";
import { ProductCatalog } from "@/components/shared/productos/ProductCatalog";
import { ProductFilters } from "@/components/shared/productos/ProductFilters";
import { Pagination } from "@/components/shared/Pagination";
import { QuickSaleLimitButton } from "@/components/shared/productos/QuickSaleLimitButton";
import { CatalogPillsButton } from "@/components/shared/productos/CatalogPillsButton";
import { Plus, Archive, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { getSetting } from "@/lib/settings";
import { calculateOrderTotals } from "@/lib/pricing";
import type { ProductJSON, CartJSON, CartItemJSON } from "@/types";

type SearchParams = { [key: string]: string | string[] | undefined };

function sp(v: string | string[] | undefined): string {
  return typeof v === "string" ? v : "";
}

async function getProducts(params: SearchParams, quickSaleOnly: boolean, showInactive: boolean) {
  const q     = sp(params.q);
  const tipo  = sp(params.tipo);
  const color = sp(params.color);
  const talla = sp(params.talla);
  const page  = Math.max(1, parseInt(sp(params.page) || "1"));
  const pageSize = 24;

  const where = {
    is_active: !showInactive,
    ...(quickSaleOnly && !showInactive && { quick_sale: true }),
    ...(tipo  && { type:  { equals:   tipo,  mode: "insensitive" as const } }),
    ...(color && { color: { equals:   color, mode: "insensitive" as const } }),
    ...(talla && {
      variants: {
        some: showInactive ? { size: talla } : { size: talla, is_active: true },
      },
    }),
  };

  // Para productos activos incluimos todas las variantes para verificar stock total exacto en desactivación masiva
  // y para desactivados también incluimos todas las variantes para detectar si volvió stock por cancelación/devolución
  const variantsInclude = { orderBy: { size: "asc" as const } };

  const effectiveWhere = q
    ? { ...where, name: { contains: q, mode: "insensitive" as const } }
    : where;

  const [productsRaw, total] = await Promise.all([
    prisma.product.findMany({
      where: effectiveWhere,
      include: {
        variants: variantsInclude,
        creator: { select: { id: true, name: true } },
      },
      orderBy: { created_at: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where: effectiveWhere }),
  ]);

  const data: ProductJSON[] = productsRaw.map((p) => ({
    ...p,
    created_at: p.created_at.toISOString(),
    updated_at: p.updated_at.toISOString(),
    hasLowStock: p.variants.filter((v) => v.is_active).some((v) => v.stock_total < 3),
    variants: p.variants.map((v) => ({
      ...v,
      price_bcv: Number(v.price_bcv),
      price_divisas: Number(v.price_divisas),
      price_bundle_bcv: Number(v.price_bundle_bcv),
      price_bundle_divisas: Number(v.price_bundle_divisas),
      price_mayor_bcv: Number(v.price_mayor_bcv),
      price_mayor_divisas: Number(v.price_mayor_divisas),
      updated_at: v.updated_at.toISOString(),
    })),
  }));

  return { data, total, page, totalPages: Math.ceil(total / pageSize) };
}

async function getFilterOptions(quickSaleOnly: boolean, showInactive: boolean) {
  const effectiveQuickSale = quickSaleOnly && !showInactive;
  const [tipoRows, colorRows, tallaRows] = await Promise.all([
    prisma.product.groupBy({
      by: ["type"],
      where: { is_active: !showInactive, type: { not: "" }, ...(effectiveQuickSale && { quick_sale: true }) },
      orderBy: { type: "asc" },
    }),
    prisma.product.groupBy({
      by: ["color"],
      where: { is_active: !showInactive, color: { not: null }, ...(effectiveQuickSale && { quick_sale: true }) },
      orderBy: { color: "asc" },
    }),
    prisma.productVariant.groupBy({
      by: ["size"],
      where: {
        ...(showInactive ? {} : { is_active: true }),
        product: {
          is_active: !showInactive,
          ...(effectiveQuickSale && { quick_sale: true }),
        },
      },
      orderBy: { size: "asc" },
    }),
  ]);

  return {
    tipos:  tipoRows.map((r) => r.type).filter(Boolean) as string[],
    colors: colorRows.map((r) => r.color).filter(Boolean) as string[],
    tallas: tallaRows.map((r) => r.size),
  };
}

export default async function ProductosPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const session = await getSession();
  if (!session) redirect("/login");

  const canEdit = session.role === "admin" || session.role === "inventario";
  const isVendor = session.role === "vendedora_online" || session.role === "vendedora_tienda";
  const channel = session.role === "vendedora_online" ? "online" : "tienda";
  const quickSaleOnly = session.role === "vendedora_tienda";
  const showInactive = sp(searchParams.estado) === "inactivos";

  const [{ data, total, page, totalPages }, filterOptions, quickSaleLimit, inactiveCount] = await Promise.all([
    getProducts(searchParams, quickSaleOnly, showInactive),
    getFilterOptions(quickSaleOnly, showInactive),
    getSetting("quick_sale_limit"),
    prisma.product.count({ where: { is_active: false } }),
  ]);

  // Fetch active carts for vendors (and admin) to populate the cart selector
  let activeCarts: CartJSON[] = [];
  if (isVendor || session.role === "admin") {
    const rawCarts = await prisma.cart.findMany({
      where: {
        vendor_id: session.id,
        status: "active",
      },
      include: {
        vendor: { select: { id: true, name: true } },
        items: {
          include: {
            variant: {
              include: {
                product: { select: { id: true, name: true, color: true, photos: true } },
              },
            },
          },
          orderBy: { created_at: "asc" },
        },
      },
      orderBy: { updated_at: "desc" },
    });

    activeCarts = rawCarts.map((cart) => {
      const ch = cart.channel;
      const items: CartItemJSON[] = cart.items.map((item) => {
        const stock = ch === "online" ? item.variant.stock_online : item.variant.stock_store;
        return {
          id: item.id,
          cart_id: item.cart_id,
          variant_id: item.variant_id,
          quantity: item.quantity,
          unit_price_usd: Number(item.unit_price_usd),
          quantity_bcv: item.quantity_bcv,
          quantity_divisas: item.quantity_divisas,
          subtotal_bcv_usd: Number(item.subtotal_bcv_usd),
          subtotal_divisas_usd: Number(item.subtotal_divisas_usd),
          created_at: item.created_at.toISOString(),
          stock_warning: stock < item.quantity,
          stock_available: stock,
          variant: {
            id: item.variant.id,
            size: item.variant.size,
            sku: item.variant.sku,
            stock_online: item.variant.stock_online,
            stock_store: item.variant.stock_store,
            product: {
              id: item.variant.product.id,
              name: item.variant.product.name,
              color: item.variant.product.color,
              photos: item.variant.product.photos,
            },
          },
        };
      });
      const { total_bcv_usd, total_divisas_usd, total_usd } = calculateOrderTotals(items);
      return {
        id: cart.id,
        vendor_id: cart.vendor_id,
        channel: cart.channel,
        note: cart.note,
        status: cart.status,
        pricing_method: cart.pricing_method,
        created_at: cart.created_at.toISOString(),
        updated_at: cart.updated_at.toISOString(),
        vendor: cart.vendor,
        items,
        total_usd,
        total_bcv_usd,
        total_divisas_usd,
        has_stock_issues: items.some((i) => i.stock_warning),
      };
    });
  }

  const currentCatalogUrl = (() => {
    const p = new URLSearchParams();
    if (sp(searchParams.q))     p.set("q",     sp(searchParams.q));
    if (sp(searchParams.tipo))  p.set("tipo",  sp(searchParams.tipo));
    if (sp(searchParams.color)) p.set("color", sp(searchParams.color));
    if (sp(searchParams.talla)) p.set("talla", sp(searchParams.talla));
    if (showInactive)           p.set("estado", "inactivos");
    if (page > 1)               p.set("page",  String(page));
    const query = p.toString();
    return `/dashboard/productos${query ? `?${query}` : ""}`;
  })();

  function buildCatalogUrl(targetPage: number) {
    const p = new URLSearchParams();
    if (sp(searchParams.q))     p.set("q",     sp(searchParams.q));
    if (sp(searchParams.tipo))  p.set("tipo",  sp(searchParams.tipo));
    if (sp(searchParams.color)) p.set("color", sp(searchParams.color));
    if (sp(searchParams.talla)) p.set("talla", sp(searchParams.talla));
    if (showInactive)           p.set("estado", "inactivos");
    if (targetPage > 1)         p.set("page",  String(targetPage));
    const query = p.toString();
    return `/dashboard/productos${query ? `?${query}` : ""}`;
  }

  const restockedOnPage = showInactive
    ? data.filter((p) =>
        p.variants.some((v) => Math.max(v.stock_total, v.stock_online + v.stock_store) > 0)
      ).length
    : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Productos</h1>
          <p className="mt-0.5 text-sm text-gray-500">
            {showInactive
              ? `${total} producto${total !== 1 ? "s" : ""} desactivado${total !== 1 ? "s" : ""}`
              : `${total} producto${total !== 1 ? "s" : ""} en el catálogo`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEdit && <CatalogPillsButton />}
          {session.role === "admin" && <QuickSaleLimitButton current={quickSaleLimit} />}
          {canEdit && (
            <Link href="/dashboard/productos/nuevo" className={cn(buttonVariants())}>
              <Plus size={16} />
              Nuevo producto
            </Link>
          )}
        </div>
      </div>

      {/* Filters */}
      <ProductFilters {...filterOptions} inactiveCount={inactiveCount} />

      {/* Banner de desactivados */}
      {showInactive && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-gray-700">
            <Archive size={16} className="text-gray-500 shrink-0" />
            <span>
              Mostrando únicamente <strong>productos desactivados</strong> (no disponibles para venta).
            </span>
            {restockedOnPage > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                <AlertTriangle size={12} />
                {restockedOnPage} con stock repuesto en esta página
              </span>
            )}
          </div>
          <Link
            href="/dashboard/productos"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            Volver al catálogo activo
          </Link>
        </div>
      )}

      {/* Grid */}
      {data.length === 0 ? (
        <div className="rounded-xl border border-dashed py-16 text-center">
          <p className="text-gray-400">
            {showInactive
              ? "No hay productos desactivados"
              : "No se encontraron productos"}
          </p>
          {showInactive ? (
            <Link
              href="/dashboard/productos"
              className={cn(buttonVariants({ variant: "outline" }), "mt-4")}
            >
              Ver catálogo activo
            </Link>
          ) : (
            canEdit && (
              <Link
                href="/dashboard/productos/nuevo"
                className={cn(buttonVariants({ variant: "outline" }), "mt-4")}
              >
                Crear el primero
              </Link>
            )
          )}
        </div>
      ) : (
        <ProductCatalog
          products={data}
          channel={channel}
          initialCarts={activeCarts}
          isAdmin={session.role === "admin"}
          showCartActions={isVendor || session.role === "admin"}
          canBulkDeactivate={canEdit && !showInactive}
          fromUrl={currentCatalogUrl}
        />
      )}

      {/* Pagination */}
      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        noun="producto"
        prevHref={page > 1 ? buildCatalogUrl(page - 1) : null}
        nextHref={page < totalPages ? buildCatalogUrl(page + 1) : null}
      />
    </div>
  );
}
