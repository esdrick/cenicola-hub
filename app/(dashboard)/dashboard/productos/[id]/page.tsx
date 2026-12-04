import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getProduct } from "@/lib/product-queries";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ProductDetailGallery } from "@/components/shared/productos/ProductDetailGallery";
import { VariantActions } from "@/components/shared/productos/VariantActions";
import { ColorSelector } from "@/components/shared/productos/ColorSelector";
import { SizeSelector } from "@/components/shared/productos/SizeSelector";
import { AddToCartButton } from "@/components/shared/productos/AddToCartButton";
import { ProductStatusButton } from "@/components/shared/productos/ProductStatusButton";
import { BackButton } from "@/components/shared/BackButton";
import { formatVenezuelaDate } from "@/lib/date-utils";
import { Pencil, ImageOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { calculateOrderTotals } from "@/lib/pricing";
import type { CartJSON, CartItemJSON } from "@/types";


async function getSiblings(name: string) {
  const siblings = await prisma.product.findMany({
    where: {
      name: { equals: name, mode: "insensitive" },
      is_active: true,
    },
    select: { id: true, color: true },
    orderBy: { name: "asc" },
  });
  return siblings;
}

export default async function ProductoDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams?: { [key: string]: string | string[] | undefined };
}) {
  const session = await getSession();
  if (!session) redirect("/login");

  const fromParam = typeof searchParams?.from === "string" ? searchParams.from : "";
  const backHref = fromParam ? decodeURIComponent(fromParam) : "/dashboard/productos";

  const [product] = await Promise.all([
    getProduct(params.id),
  ]);

  if (!product) notFound();

  const siblings = await getSiblings(product.name);

  const canEdit = session.role === "admin" || session.role === "inventario";
  const isVendor = session.role === "vendedora_online" || session.role === "vendedora_tienda";
  const canUseCarts = isVendor || canEdit;
  const channel: "online" | "tienda" =
    session.role === "vendedora_online" ? "online" : "tienda";

  // Fetch active carts for the order selector
  let activeCarts: CartJSON[] = [];
  if (canUseCarts) {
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

  const activeVariants = product.variants.filter((v) => v.is_active);
  const price = activeVariants[0]?.price_bcv;
  const variantsWithStock = product.variants
    .map((v) => ({
      size: v.size,
      stock: Math.max(v.stock_total, v.stock_online + v.stock_store),
    }))
    .filter((v) => v.stock > 0);
  const totalStockAll = variantsWithStock.reduce((s, v) => s + v.stock, 0);

  return (
    <div className="mx-auto max-w-4xl space-y-8">
      {/* Breadcrumb */}
      <div className="flex items-center justify-between gap-2">
        <BackButton fallbackHref={backHref} label="Productos" />
        {canEdit && (
          <div className="flex items-center gap-2">
            <ProductStatusButton
              productId={product.id}
              productName={product.name}
              isActive={product.is_active}
              variantsWithStock={variantsWithStock}
            />
            <Link
              href={`/dashboard/productos/${product.id}/editar`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Pencil size={14} className="mr-1.5" />
              Editar
            </Link>
          </div>
        )}
      </div>

      <div className="grid gap-8 md:grid-cols-[1fr_1.4fr]">
        {/* Galería de fotos */}
        {product.photos.length > 0 ? (
          <ProductDetailGallery photos={product.photos} name={product.name} />
        ) : (
          <div className="flex aspect-square items-center justify-center rounded-xl border bg-gray-100 text-gray-300">
            <ImageOff size={48} />
          </div>
        )}

        {/* Info */}
        <div className="space-y-5">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {!product.is_active && (
                  <Badge variant="destructive">Desactivado</Badge>
                )}
                {!product.is_active && totalStockAll > 0 && (
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                    Tiene stock ({totalStockAll} ud{totalStockAll !== 1 ? "s" : ""})
                  </Badge>
                )}
              </div>
              {canUseCarts && product.is_active && (
                <AddToCartButton
                  product={product}
                  channel={channel}
                  allowChannelSwitch={canEdit}
                  initialCarts={activeCarts}
                  inline
                />
              )}
            </div>
            <h1 className="mt-2 text-2xl font-bold text-gray-900">{product.name}</h1>
            {price != null && (
              <p className="mt-1 text-2xl font-bold text-gray-800">${price.toFixed(2)}</p>
            )}
            {product.description && (
              <p className="mt-3 text-sm text-gray-600 leading-relaxed">{product.description}</p>
            )}
          </div>

          <Separator />

          {/* Tipo, Color y Talla alineados en la misma fila */}
          <div className="flex flex-wrap items-start gap-6">
            {/* Tipo */}
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                Tipo
              </p>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-md border border-gray-200 bg-white px-3 py-1 text-sm font-medium text-gray-700">
                  {product.type}
                </span>
              </div>
            </div>

            {/* Color */}
            <ColorSelector currentId={product.id} currentColor={product.color} siblings={siblings} fromParam={fromParam} />

            {/* Selector de talla + stock */}
            <SizeSelector
              variants={product.variants}
              productName={product.name}
              canEdit={canEdit}
              viewerChannel={isVendor ? channel : undefined}
            />
          </div>

          <div className="text-xs text-gray-400">
            Creado por {product.creator.name} ·{" "}
            {formatVenezuelaDate(product.created_at, {
              day: "2-digit", month: "long", year: "numeric",
            })}
          </div>
        </div>
      </div>

      {/* Tabla completa de variantes — solo para admin/inventario */}
      {canEdit && (
        <div className="space-y-6">
          {/* Precios */}
          {activeVariants.length > 0 && (() => {
            const fmt = (n: number) => n > 0 ? `$${n.toFixed(2)}` : "—";
            const allSame = activeVariants.every((v) =>
              v.price_bcv === activeVariants[0].price_bcv &&
              v.price_divisas === activeVariants[0].price_divisas &&
              v.price_bundle_bcv === activeVariants[0].price_bundle_bcv &&
              v.price_bundle_divisas === activeVariants[0].price_bundle_divisas &&
              v.price_mayor_bcv === activeVariants[0].price_mayor_bcv &&
              v.price_mayor_divisas === activeVariants[0].price_mayor_divisas
            );
            const variantsToShow = allSame ? [activeVariants[0]] : activeVariants;

            return (
              <div className="space-y-3">
                <h2 className="text-base font-semibold text-gray-900">Precios</h2>
                <div className="overflow-x-auto rounded-xl border bg-white">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-50">
                        {!allSame && <TableHead>Talla</TableHead>}
                        <TableHead>Método</TableHead>
                        <TableHead className="text-right">Detal</TableHead>
                        <TableHead className="text-right">Paquete</TableHead>
                        <TableHead className="text-right">Mayor</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {variantsToShow.map((v) => (
                        <>
                          <TableRow key={`${v.id}-bcv`}>
                            {!allSame && (
                              <TableCell rowSpan={2}>
                                <Badge variant="secondary">{v.size}</Badge>
                              </TableCell>
                            )}
                            <TableCell className="text-sm text-gray-500">BCV</TableCell>
                            <TableCell className="text-right font-medium">{fmt(v.price_bcv)}</TableCell>
                            <TableCell className="text-right text-gray-500">{fmt(v.price_bundle_bcv)}</TableCell>
                            <TableCell className="text-right text-gray-500">{fmt(v.price_mayor_bcv)}</TableCell>
                          </TableRow>
                          <TableRow key={`${v.id}-div`}>
                            <TableCell className="text-sm text-gray-500">Divisas</TableCell>
                            <TableCell className="text-right font-medium">{fmt(v.price_divisas)}</TableCell>
                            <TableCell className="text-right text-gray-500">{fmt(v.price_bundle_divisas)}</TableCell>
                            <TableCell className="text-right text-gray-500">{fmt(v.price_mayor_divisas)}</TableCell>
                          </TableRow>
                        </>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            );
          })()}

          {/* Stock y acciones */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-gray-900">Variantes por talla</h2>
            <div className="overflow-x-auto rounded-xl border bg-white">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gray-50">
                    <TableHead>Talla</TableHead>
                    <TableHead>SKU</TableHead>
                    <TableHead className="text-right">Online</TableHead>
                    <TableHead className="text-right">Tienda</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {product.variants.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-8 text-center text-sm text-gray-400">
                        Sin variantes registradas
                      </TableCell>
                    </TableRow>
                  ) : (
                    product.variants.map((v) => (
                      <TableRow key={v.id} className={!v.is_active ? "opacity-50" : ""}>
                        <TableCell>
                          <Badge variant="secondary">{v.size}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-gray-400">{v.sku}</TableCell>
                        <TableCell className="text-right">{v.stock_online}</TableCell>
                        <TableCell className="text-right">{v.stock_store}</TableCell>
                        <TableCell className="text-right">
                          <span className={`font-semibold ${v.stock_total < 3 ? "text-amber-600" : "text-gray-900"}`}>
                            {v.stock_total}
                          </span>
                        </TableCell>
                        <TableCell>
                          {v.is_active ? (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">Activa</span>
                          ) : (
                            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">Inactiva</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {product.is_active ? (
                            <VariantActions
                              variantId={v.id}
                              productName={product.name}
                              size={v.size}
                              currentOnline={v.stock_online}
                              currentStore={v.stock_store}
                            />
                          ) : (
                            <span className="text-xs text-gray-400">Reactiva para ajustar</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
