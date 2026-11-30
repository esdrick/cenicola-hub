"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, ImageOff } from "lucide-react";
import { getOptimizedCloudinaryUrl } from "@/lib/cloudinary";
import type { ProductJSON } from "@/types";

type Props = { product: ProductJSON; fromUrl?: string };

export function ProductCard({ product, fromUrl }: Props) {
  const [imgError, setImgError] = useState(false);
  const photo = product.photos[0];
  const activeVariants = product.variants.filter((v) => v.is_active);
  const price = activeVariants[0]?.price_bcv ?? product.variants[0]?.price_bcv;
  const totalStock = product.is_active
    ? activeVariants.reduce((s, v) => s + v.stock_total, 0)
    : product.variants.reduce((s, v) => s + Math.max(v.stock_total, v.stock_online + v.stock_store), 0);
  const outOfStock = totalStock === 0;
  const isInactive = !product.is_active;

  const href = fromUrl
    ? `/dashboard/productos/${product.id}?from=${encodeURIComponent(fromUrl)}`
    : `/dashboard/productos/${product.id}`;

  function saveProductClickState() {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("catalog_scroll_pos", String(window.scrollY));
    }
  }

  return (
    <Link
      href={href}
      onClick={saveProductClickState}
      className={`group block rounded-xl border shadow-sm transition-shadow hover:shadow-md ${
        isInactive
          ? totalStock > 0
            ? "border-amber-300 bg-amber-50/40"
            : "border-gray-200 bg-gray-50/80 opacity-85"
          : outOfStock
          ? "border-red-300 bg-red-50"
          : product.hasLowStock
          ? "border-amber-300 bg-amber-50"
          : "border-gray-200 bg-white"
      }`}
    >
      {/* Foto */}
      <div className="relative aspect-[4/3] overflow-hidden rounded-t-xl bg-gray-100">
        {photo && !imgError ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={getOptimizedCloudinaryUrl(photo, 600)}
            alt={product.name}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-gray-300">
            <ImageOff size={40} />
          </div>
        )}

        {/* Badges de estado / stock */}
        {isInactive ? (
          <div className="absolute left-2 top-2 flex flex-col items-start gap-1">
            <span className="rounded-full bg-gray-900/85 px-2 py-0.5 text-[11px] font-medium text-white">
              Desactivado
            </span>
            {totalStock > 0 && (
              <span className="flex items-center gap-1 rounded-full bg-amber-500/95 px-2 py-0.5 text-[11px] font-medium text-white">
                <AlertTriangle size={10} />
                Tiene stock ({totalStock} ud{totalStock !== 1 ? "s" : ""})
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
            {!outOfStock && product.hasLowStock && (
              <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[11px] font-medium text-white">
                <AlertTriangle size={10} />
                Stock bajo
              </span>
            )}
          </>
        )}
      </div>

      {/* Info */}
      <div className="p-3">
        <p className="truncate text-sm font-semibold text-gray-900">{product.name}</p>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="text-[11px]">
            {product.type}
          </Badge>
          {product.color && (
            <Badge variant="outline" className="text-[11px]">
              {product.color}
            </Badge>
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
    </Link>
  );
}
