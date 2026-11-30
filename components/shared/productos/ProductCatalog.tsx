"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ImageOff,
  AlertTriangle,
  LayoutGrid,
  Grid3X3,
  LayoutList,
  CheckSquare,
  Square,
  Archive,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getOptimizedCloudinaryUrl } from "@/lib/cloudinary";
import { AddToCartButton } from "./AddToCartButton";
import type { ProductJSON, CartJSON } from "@/types";

type ViewMode = "grid" | "grid-sm" | "list";

type ToastNotice = {
  type: "success" | "error";
  title: string;
  message: string;
};

type Props = {
  products: ProductJSON[];
  channel: "online" | "tienda";
  initialCarts: CartJSON[];
  isAdmin?: boolean;
  showCartActions?: boolean;
  canBulkDeactivate?: boolean;
  fromUrl?: string;
};

function getProductTotalStock(product: ProductJSON): number {
  return product.variants.reduce(
    (s, v) => s + Math.max(v.stock_total, v.stock_online + v.stock_store),
    0
  );
}

export function ProductCatalog({
  products,
  channel: defaultChannel,
  initialCarts,
  isAdmin = false,
  showCartActions = true,
  canBulkDeactivate = false,
  fromUrl,
}: Props) {
  const router = useRouter();
  const [channel, setChannel] = useState<"online" | "tienda">(defaultChannel);
  const [carts, setCarts] = useState<CartJSON[]>(initialCarts);
  const [view, setView] = useState<ViewMode>("grid");
  const [brokenPhotos, setBrokenPhotos] = useState<Set<string>>(new Set());

  // Bulk deactivation state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedView = sessionStorage.getItem("catalog_view_mode") as ViewMode | null;
      if (savedView && ["grid", "grid-sm", "list"].includes(savedView)) {
        setView(savedView);
      }
      const savedScroll = sessionStorage.getItem("catalog_scroll_pos");
      if (savedScroll) {
        const scrollY = parseInt(savedScroll, 10);
        if (!isNaN(scrollY)) {
          requestAnimationFrame(() => {
            window.scrollTo(0, scrollY);
          });
        }
        sessionStorage.removeItem("catalog_scroll_pos");
      }
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  // Reset selection if bulk mode is no longer allowed (e.g. navigated to inactive view)
  useEffect(() => {
    if (!canBulkDeactivate) {
      setSelectMode(false);
      setSelectedIds(new Set());
    }
  }, [canBulkDeactivate]);

  function changeView(newView: ViewMode) {
    setView(newView);
    if (typeof window !== "undefined") {
      sessionStorage.setItem("catalog_view_mode", newView);
    }
  }

  function saveProductClickState() {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("catalog_scroll_pos", String(window.scrollY));
    }
  }

  function markPhotoBroken(id: string) {
    setBrokenPhotos((prev) => new Set(prev).add(id));
  }

  function handleCartUpdate(updated: CartJSON) {
    setCarts((prev) =>
      prev.some((c) => c.id === updated.id)
        ? prev.map((c) => (c.id === updated.id ? updated : c))
        : [updated, ...prev]
    );
  }

  function handleCartCreated(newCart: CartJSON) {
    setCarts((prev) => [newCart, ...prev]);
  }

  function toggleSelect(productId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  const eligibleZeroStockProducts = products.filter(
    (p) => p.is_active && getProductTotalStock(p) === 0
  );

  function selectAllZeroStockOnPage() {
    setSelectedIds(new Set(eligibleZeroStockProducts.map((p) => p.id)));
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
    setBulkError(null);
  }

  async function handleBulkDeactivate() {
    if (selectedIds.size === 0) return;
    setBulkLoading(true);
    setBulkError(null);
    try {
      const res = await fetch("/api/products/bulk-deactivate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productIds: Array.from(selectedIds) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBulkError(data.error ?? "No se pudieron desactivar los productos seleccionados");
        return;
      }

      setConfirmOpen(false);
      exitSelectMode();

      const parts: string[] = [];
      const count = Number(data.deactivatedCount ?? 0);
      parts.push(
        count === 1
          ? "1 producto desactivado."
          : `${count} productos desactivados.`
      );
      if (typeof data.removedCartItemsCount === "number" && data.removedCartItemsCount > 0) {
        const n = data.removedCartItemsCount;
        parts.push(`Se ${n === 1 ? "quitó 1 ítem" : `quitaron ${n} ítems`} de carritos en borrador.`);
      }
      if (Array.isArray(data.skippedWithStock) && data.skippedWithStock.length > 0) {
        parts.push(`${data.skippedWithStock.length} omitido(s) por tener stock.`);
      }
      if (data.storeRevalidateMessage) {
        parts.push(data.storeRevalidateMessage);
      }

      setToast({
        type: "success",
        title: "Desactivación completada",
        message: parts.join(" "),
      });
      router.refresh();
    } catch {
      setBulkError("Error de conexión. Intenta nuevamente.");
    } finally {
      setBulkLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Top bar: channel selector (admin only) + bulk select toggle + view toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {isAdmin && showCartActions && (
            <div className="flex overflow-hidden rounded-lg border bg-white shadow-sm">
              {(["tienda", "online"] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannel(ch)}
                  className={cn(
                    "px-4 py-1.5 text-sm font-medium capitalize transition-colors first:border-r",
                    channel === ch
                      ? "bg-gray-900 text-white"
                      : "text-gray-500 hover:text-gray-800"
                  )}
                >
                  {ch}
                </button>
              ))}
            </div>
          )}

          {canBulkDeactivate && (
            <Button
              type="button"
              variant={selectMode ? "secondary" : "outline"}
              size="sm"
              onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
              className="gap-1.5"
            >
              <CheckSquare size={15} />
              {selectMode ? "Salir de selección" : "Seleccionar"}
            </Button>
          )}
        </div>

        {/* View toggle */}
        <div className="flex overflow-hidden rounded-lg border bg-white shadow-sm">
          <button
            onClick={() => changeView("grid")}
            title="Grid normal"
            className={`p-2 transition-colors ${
              view === "grid" ? "bg-gray-100 text-gray-900" : "text-gray-400 hover:text-gray-600"
            }`}
          >
            <LayoutGrid size={16} />
          </button>
          <button
            onClick={() => changeView("grid-sm")}
            title="Grid compacto"
            className={`hidden sm:block border-l p-2 transition-colors ${
              view === "grid-sm" ? "bg-gray-100 text-gray-900" : "text-gray-400 hover:text-gray-600"
            }`}
          >
            <Grid3X3 size={16} />
          </button>
          <button
            onClick={() => changeView("list")}
            title="Lista"
            className={`border-l p-2 transition-colors ${
              view === "list" ? "bg-gray-100 text-gray-900" : "text-gray-400 hover:text-gray-600"
            }`}
          >
            <LayoutList size={16} />
          </button>
        </div>
      </div>

      {/* Bulk selection bar */}
      {selectMode && canBulkDeactivate && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-gray-700">
            <span className="font-semibold text-gray-900">
              {selectedIds.size} seleccionado{selectedIds.size !== 1 ? "s" : ""}
            </span>
            <span className="text-xs text-gray-500">
              (Solo productos con stock 0 en todas sus tallas)
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {eligibleZeroStockProducts.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={selectAllZeroStockOnPage}
              >
                Seleccionar agotados ({eligibleZeroStockProducts.length})
              </Button>
            )}
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={selectedIds.size === 0}
              onClick={() => {
                setBulkError(null);
                setConfirmOpen(true);
              }}
              className="gap-1.5"
            >
              <Archive size={14} />
              Desactivar seleccionados
            </Button>
          </div>
        </div>
      )}

      {/* Grid views */}
      {view !== "list" && (
        <div
          className={
            view === "grid"
              ? "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
              : "grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7"
          }
        >
          {products.map((product) => {
            const photo = product.photos[0];
            const activeVariants = product.variants.filter((v) => v.is_active);
            const price = activeVariants[0]?.price_bcv ?? product.variants[0]?.price_bcv;
            const totalStockAll = getProductTotalStock(product);
            const channelStock = activeVariants.reduce(
              (s, v) => s + (channel === "online" ? v.stock_online : v.stock_store),
              0
            );
            const isInactive = !product.is_active;
            const outOfStock = isInactive ? totalStockAll === 0 : channelStock === 0;
            const hasLowStock = !isInactive && activeVariants.some(
              (v) =>
                (channel === "online" ? v.stock_online : v.stock_store) > 0 &&
                (channel === "online" ? v.stock_online : v.stock_store) < 3
            );
            const canSelect = selectMode && !isInactive && totalStockAll === 0;
            const isSelected = selectedIds.has(product.id);

            const productHref = fromUrl
              ? `/dashboard/productos/${product.id}?from=${encodeURIComponent(fromUrl)}`
              : `/dashboard/productos/${product.id}`;

            const cardContent = (
              <>
                <div className="relative aspect-[4/3] overflow-hidden rounded-t-xl bg-gray-100">
                  {photo && !brokenPhotos.has(product.id) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={getOptimizedCloudinaryUrl(photo, 600)}
                      alt={product.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      onError={() => markPhotoBroken(product.id)}
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-gray-300">
                      <ImageOff size={40} />
                    </div>
                  )}

                  {isInactive ? (
                    <div className="absolute left-2 top-2 flex flex-col items-start gap-1">
                      <span className="rounded-full bg-gray-900/85 px-2 py-0.5 text-[11px] font-medium text-white">
                        Desactivado
                      </span>
                      {totalStockAll > 0 && (
                        <span className="flex items-center gap-1 rounded-full bg-amber-500/95 px-2 py-0.5 text-[11px] font-medium text-white">
                          <AlertTriangle size={10} />
                          Tiene stock ({totalStockAll} ud{totalStockAll !== 1 ? "s" : ""})
                        </span>
                      )}
                    </div>
                  ) : (
                    <>
                      {outOfStock && (
                        <span className="absolute left-2 top-2 rounded-full bg-gray-800/80 px-2 py-0.5 text-[11px] font-medium text-white">
                          Agotado
                        </span>
                      )}
                      {!outOfStock && hasLowStock && (
                        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[11px] font-medium text-white">
                          <AlertTriangle size={10} />
                          Stock bajo
                        </span>
                      )}
                    </>
                  )}

                  {selectMode && (
                    <div className="absolute right-2 top-2">
                      {canSelect ? (
                        <span
                          className={cn(
                            "flex h-6 w-6 items-center justify-center rounded-md border shadow-sm",
                            isSelected
                              ? "border-gray-900 bg-gray-900 text-white"
                              : "border-gray-300 bg-white text-gray-400"
                          )}
                        >
                          {isSelected ? <CheckSquare size={15} /> : <Square size={15} />}
                        </span>
                      ) : (
                        <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-gray-500 shadow-sm">
                          Con stock
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="p-3">
                  <p className="truncate text-sm font-semibold text-gray-900">{product.name}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="text-[11px]">{product.type}</Badge>
                    {product.color && (
                      <Badge variant="outline" className="text-[11px]">{product.color}</Badge>
                    )}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    {price != null ? (
                      <span className="text-sm font-bold text-gray-900">${price.toFixed(2)}</span>
                    ) : (
                      <span className="text-xs text-gray-400">Sin precio</span>
                    )}
                    <span className="text-xs text-gray-400">
                      {activeVariants.length} talla{activeVariants.length !== 1 ? "s" : ""}
                    </span>
                  </div>
                </div>
              </>
            );

            return (
              <div
                key={product.id}
                className={cn(
                  "relative group rounded-xl border shadow-sm transition-shadow hover:shadow-md",
                  isSelected
                    ? "border-gray-900 ring-2 ring-gray-900/15 bg-white"
                    : isInactive
                    ? totalStockAll > 0
                      ? "border-amber-300 bg-amber-50/40"
                      : "border-gray-200 bg-gray-50/80 opacity-85"
                    : "border-gray-200 bg-white",
                  selectMode && !canSelect && "opacity-55"
                )}
              >
                {showCartActions && !selectMode && !isInactive && !outOfStock && (
                  <AddToCartButton
                    product={product}
                    channel={channel}
                    carts={carts}
                    onCartUpdate={handleCartUpdate}
                    onCartCreated={handleCartCreated}
                  />
                )}
                {selectMode ? (
                  <button
                    type="button"
                    disabled={!canSelect}
                    onClick={() => canSelect && toggleSelect(product.id)}
                    className={cn("block w-full text-left", !canSelect && "cursor-not-allowed")}
                  >
                    {cardContent}
                  </button>
                ) : (
                  <Link href={productHref} onClick={saveProductClickState} className="block">
                    {cardContent}
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* List view */}
      {view === "list" && (
        <div className="flex flex-col gap-2">
          {products.map((product) => {
            const photo = product.photos[0];
            const activeVariants = product.variants.filter((v) => v.is_active);
            const price = activeVariants[0]?.price_bcv ?? product.variants[0]?.price_bcv;
            const totalStockAll = getProductTotalStock(product);
            const channelStock = activeVariants.reduce(
              (s, v) => s + (channel === "online" ? v.stock_online : v.stock_store),
              0
            );
            const isInactive = !product.is_active;
            const outOfStock = isInactive ? totalStockAll === 0 : channelStock === 0;
            const hasLowStock = !isInactive && activeVariants.some(
              (v) =>
                (channel === "online" ? v.stock_online : v.stock_store) > 0 &&
                (channel === "online" ? v.stock_online : v.stock_store) < 3
            );
            const canSelect = selectMode && !isInactive && totalStockAll === 0;
            const isSelected = selectedIds.has(product.id);

            const productHref = fromUrl
              ? `/dashboard/productos/${product.id}?from=${encodeURIComponent(fromUrl)}`
              : `/dashboard/productos/${product.id}`;

            return (
              <div
                key={product.id}
                onClick={() => {
                  if (canSelect) toggleSelect(product.id);
                }}
                className={cn(
                  "flex items-center gap-3 rounded-xl border px-3 py-2.5 shadow-sm transition-shadow hover:shadow-md",
                  isSelected
                    ? "border-gray-900 ring-2 ring-gray-900/15 bg-white"
                    : isInactive
                    ? totalStockAll > 0
                      ? "border-amber-300 bg-amber-50/40"
                      : "border-gray-200 bg-gray-50/80 opacity-85"
                    : "border-gray-200 bg-white",
                  selectMode && canSelect && "cursor-pointer",
                  selectMode && !canSelect && "opacity-55"
                )}
              >
                {selectMode && (
                  <div className="shrink-0">
                    {canSelect ? (
                      <span
                        className={cn(
                          "flex h-5 w-5 items-center justify-center rounded border",
                          isSelected
                            ? "border-gray-900 bg-gray-900 text-white"
                            : "border-gray-300 bg-white text-gray-400"
                        )}
                      >
                        {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                      </span>
                    ) : (
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-400">
                        Stock
                      </span>
                    )}
                  </div>
                )}

                {/* Thumbnail */}
                <Link
                  href={productHref}
                  onClick={(e) => {
                    if (selectMode) e.preventDefault();
                    else saveProductClickState();
                  }}
                  className="shrink-0"
                >
                  <div className="h-14 w-14 overflow-hidden rounded-lg bg-gray-100">
                    {photo && !brokenPhotos.has(product.id) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={getOptimizedCloudinaryUrl(photo, 400)}
                        alt={product.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                        onError={() => markPhotoBroken(product.id)}
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-gray-300">
                        <ImageOff size={20} />
                      </div>
                    )}
                  </div>
                </Link>

                {/* Info */}
                <Link
                  href={productHref}
                  onClick={(e) => {
                    if (selectMode) e.preventDefault();
                    else saveProductClickState();
                  }}
                  className="min-w-0 flex-1"
                >
                  <p className="truncate text-sm font-semibold text-gray-900">{product.name}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="text-[11px]">{product.type}</Badge>
                    {product.color && (
                      <Badge variant="outline" className="text-[11px]">{product.color}</Badge>
                    )}
                    {isInactive ? (
                      <>
                        <Badge variant="outline" className="border-gray-400 bg-gray-800 text-[11px] text-white">
                          Desactivado
                        </Badge>
                        {totalStockAll > 0 && (
                          <span className="flex items-center gap-1 rounded-full bg-amber-500/95 px-2 py-0.5 text-[11px] font-medium text-white">
                            <AlertTriangle size={10} />
                            Tiene stock ({totalStockAll} ud{totalStockAll !== 1 ? "s" : ""})
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        {outOfStock && (
                          <Badge variant="destructive" className="text-[11px]">Agotado</Badge>
                        )}
                        {!outOfStock && hasLowStock && (
                          <span className="flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[11px] font-medium text-white">
                            <AlertTriangle size={10} />
                            Stock bajo
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </Link>

                {/* Price + variants */}
                <div className="hidden sm:flex shrink-0 flex-col items-end gap-0.5">
                  {price != null ? (
                    <span className="text-sm font-bold text-gray-900">${price.toFixed(2)}</span>
                  ) : (
                    <span className="text-xs text-gray-400">Sin precio</span>
                  )}
                  <span className="text-xs text-gray-400">
                    {activeVariants.length} talla{activeVariants.length !== 1 ? "s" : ""}
                  </span>
                </div>

                {/* Add to cart */}
                {showCartActions && !selectMode && !isInactive && !outOfStock && (
                  <AddToCartButton
                    product={product}
                    channel={channel}
                    carts={carts}
                    onCartUpdate={handleCartUpdate}
                    onCartCreated={handleCartCreated}
                    iconOnly
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Bulk deactivate confirmation dialog */}
      <Dialog open={confirmOpen} onOpenChange={(val) => !bulkLoading && setConfirmOpen(val)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Desactivar {selectedIds.size} producto{selectedIds.size !== 1 ? "s" : ""}</DialogTitle>
            <DialogDescription>
              Los productos seleccionados saldrán del catálogo activo, inventario, tienda web y bot.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1 text-xs text-gray-600">
            <ul className="list-disc space-y-1.5 pl-4">
              <li>Solo se desactivarán productos que mantengan stock en 0 en todas sus tallas.</li>
              <li>Se quitarán automáticamente de carritos en borrador y de Venta Rápida.</li>
              <li>El historial de órdenes y finanzas se conserva intacto y podrás reactivarlos cuando quieras.</li>
            </ul>
            {bulkError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="text-xs">{bulkError}</AlertDescription>
              </Alert>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={bulkLoading}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleBulkDeactivate}
              disabled={bulkLoading}
            >
              {bulkLoading && <Loader2 size={14} className="mr-1.5 animate-spin" />}
              Sí, desactivar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-lg">
          {toast.type === "success" ? (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          )}
          <div className="min-w-0 flex-1 text-sm">
            <h4 className="font-semibold text-gray-900">{toast.title}</h4>
            <p className="mt-0.5 text-xs text-gray-600">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-gray-400 hover:text-gray-700"
            aria-label="Cerrar notificación"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
