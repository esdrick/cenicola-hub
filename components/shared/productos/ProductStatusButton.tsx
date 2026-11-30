"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Archive, RotateCcw, Loader2, AlertTriangle, CheckCircle2, AlertCircle, X } from "lucide-react";

type VariantStockInfo = {
  size: string;
  stock: number;
};

type ToastNotice = {
  type: "success" | "error";
  title: string;
  message: string;
};

type Props = {
  productId: string;
  productName: string;
  isActive: boolean;
  variantsWithStock: VariantStockInfo[];
};

export function ProductStatusButton({
  productId,
  productName,
  isActive,
  variantsWithStock,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);

  const hasStock = variantsWithStock.length > 0;
  const totalStock = variantsWithStock.reduce((s, v) => s + v.stock, 0);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6500);
    return () => clearTimeout(t);
  }, [toast]);

  async function handleConfirm() {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/products/${productId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !isActive }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "No se pudo actualizar el estado del producto");
        return;
      }

      setOpen(false);

      const parts: string[] = [];
      if (isActive && typeof data.removedCartItemsCount === "number" && data.removedCartItemsCount > 0) {
        const n = data.removedCartItemsCount;
        parts.push(`Se ${n === 1 ? "quitó 1 ítem" : `quitaron ${n} ítems`} de carritos en borrador.`);
      }
      if (data.storeRevalidateMessage) {
        parts.push(data.storeRevalidateMessage);
      }

      setToast({
        type: "success",
        title: isActive ? "Producto desactivado" : "Producto reactivado",
        message:
          parts.join(" ") ||
          (isActive
            ? "El producto salió del catálogo activo."
            : "El producto volvió al catálogo activo."),
      });

      router.refresh();
    } catch {
      setError("Error de conexión. Intenta nuevamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {isActive ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
          className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
        >
          <Archive size={14} className="mr-1.5" />
          Desactivar
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
          className="border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900"
        >
          <RotateCcw size={14} className="mr-1.5" />
          Reactivar
        </Button>
      )}

      <Dialog open={open} onOpenChange={(val) => !loading && setOpen(val)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isActive ? "Desactivar producto" : "Reactivar producto"}
            </DialogTitle>
            <DialogDescription>
              {isActive
                ? `¿Deseas desactivar "${productName}"?`
                : `¿Deseas reactivar "${productName}" en el catálogo activo?`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1 text-sm text-gray-600">
            {isActive ? (
              hasStock ? (
                <Alert className="border-amber-300 bg-amber-50 text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  <AlertDescription className="space-y-2 text-xs">
                    <p className="font-semibold">
                      No se puede desactivar mientras tenga stock ({totalStock} ud{totalStock !== 1 ? "s" : ""}).
                    </p>
                    <p>
                      Debes llevar manualmente el stock de todas las tallas a 0 antes de desactivar este producto:
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {variantsWithStock.map((v) => (
                        <span
                          key={v.size}
                          className="rounded-md border border-amber-300 bg-white px-2 py-0.5 font-medium text-amber-900"
                        >
                          {v.size}: {v.stock} ud{v.stock !== 1 ? "s" : ""}
                        </span>
                      ))}
                    </div>
                  </AlertDescription>
                </Alert>
              ) : (
                <ul className="list-disc space-y-1.5 pl-4 text-xs text-gray-600">
                  <li>Dejará de aparecer en el catálogo activo, inventario, tienda web y bot.</li>
                  <li>Se quitará automáticamente de cualquier carrito en borrador y de Venta Rápida.</li>
                  <li>Todas las órdenes pasadas, movimientos e informes financieros se conservan íntegros.</li>
                  <li>Podrás consultarlo en <strong>Filtros → Desactivados</strong> y reactivarlo cuando quieras.</li>
                </ul>
              )
            ) : (
              <ul className="list-disc space-y-1.5 pl-4 text-xs text-gray-600">
                <li>Volverá a mostrarse en el catálogo activo, inventario, tienda web y bot.</li>
                <li>Conservará sus tallas activas, precios y fotos anteriores.</li>
                {hasStock && (
                  <li className="font-medium text-amber-800">
                    Este producto actualmente tiene {totalStock} ud{totalStock !== 1 ? "s" : ""} en stock (repuestas por cancelación/devolución).
                  </li>
                )}
              </ul>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={loading}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant={isActive ? "destructive" : "default"}
              onClick={handleConfirm}
              disabled={loading || (isActive && hasStock)}
              className={!isActive ? "bg-emerald-600 hover:bg-emerald-700 text-white" : ""}
            >
              {loading && <Loader2 size={14} className="mr-1.5 animate-spin" />}
              {isActive ? "Sí, desactivar" : "Sí, reactivar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
    </>
  );
}
