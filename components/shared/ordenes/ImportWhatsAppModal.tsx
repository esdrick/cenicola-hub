"use client";

import { useState, useRef, useEffect } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  MessageSquareText,
  Loader2,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  UserCheck,
  ShoppingBag,
  Sparkles,
  RefreshCw,
  Zap,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { optimizeImage, validateImageFile } from "@/lib/image-optimizer";
import { getOptimizedCloudinaryUrl } from "@/lib/cloudinary";
import {
  getPaymentReferenceConfig,
  validatePaymentReference,
} from "@/lib/order-utils";
import { paymentTypeToPricingMethod } from "@/lib/pricing";
import {
  validateWhatsAppCustomer,
  type ParsedWhatsAppCustomer,
  type WhatsAppPaymentMethod,
} from "@/lib/whatsapp-parser";

const WHATSAPP_PAYMENT_OPTIONS: ReadonlyArray<{
  value: WhatsAppPaymentMethod;
  label: string;
}> = [
  { value: "zelle", label: "Zelle" },
  { value: "usdt", label: "USDT (Binance)" },
  { value: "pago_movil", label: "Pago Móvil" },
  { value: "transferencia", label: "Transferencia" },
  { value: "efectivo_usd", label: "Efectivo USD" },
  { value: "efectivo_bs", label: "Efectivo Bs" },
];

const WHATSAPP_PAYMENT_LABELS: Record<WhatsAppPaymentMethod, string> = {
  zelle: "Zelle",
  usdt: "USDT (Binance)",
  pago_movil: "Pago Móvil",
  transferencia: "Transferencia",
  efectivo_usd: "Efectivo USD",
  efectivo_bs: "Efectivo Bs",
};

interface MatchedItem {
  quantity: number;
  productName: string;
  subtotalUsd: number;
  unitPriceUsd: number;
  officialUnitPrice: number;
  officialSubtotalUsd: number;
  parsedUnitPrice?: number;
  parsedSubtotalUsd?: number;
  isPriceTampered?: boolean;
  size: string;
  color?: string | null;
  tierTag?: string | null;
  matchStatus: "exact" | "partial" | "price_tampered" | "not_found" | "deactivated";
  deactivatedProductName?: string;
  matchedVariant?: {
    id: string;
    product_id: string;
    product_name: string;
    size: string;
    color: string | null;
    stock: number;
    price_divisas: number;
    price_bcv: number;
    photo?: string;
  } | null;
  candidateVariants?: Array<{
    id: string;
    product_id: string;
    product_name: string;
    size: string;
    color: string | null;
    stock: number;
    price_divisas: number;
    price_bcv: number;
  }>;
}

const SAMPLE_WHATSAPP_MESSAGE = `¡Hola! Acabo de realizar el siguiente pedido en *Q´ FRANELAS*:

_________________________

*Resumen del pedido:*

*_6x - Xoxo Garza Azul Rey dama ($19.98)_*
Talla: UNIQUE | Color: Azul [Docena]

*🏺 Total USD: $19.98*

_________________________

*Esdrick Rebolledo villalobos*
📞 675514108
🆔 V-25072960
📍 MRW: La morita II
💵 Zelle

☝️ Por favor envía este mensaje y te atenderemos lo antes posible`;

export function ImportWhatsAppModal({ className }: { className?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"input" | "review">("input");
  const [rawText, setRawText] = useState("");
  const [channel, setChannel] = useState<"online" | "tienda">("online");
  const [loading, setLoading] = useState(false);
  const [repricing, setRepricing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Parsed state
  const [customer, setCustomer] = useState<ParsedWhatsAppCustomer | null>(null);
  const [items, setItems] = useState<MatchedItem[]>([]);
  const [totalUsd, setTotalUsd] = useState(0);
  const [isAnyPriceTampered, setIsAnyPriceTampered] = useState(false);
  const [confirmExcludeDeactivated, setConfirmExcludeDeactivated] = useState(false);
  const [crossMethodDuplicate, setCrossMethodDuplicate] = useState<{
    orderNumber: string;
    paymentLabel: string;
    reference: string;
  } | null>(null);
  const [confirmCrossMethodDuplicate, setConfirmCrossMethodDuplicate] = useState(false);
  const [duplicateRefBlock, setDuplicateRefBlock] = useState<{
    message: string;
    code: "REF_DUP_SAME_METHOD" | "REF_DUP_BLOCKED_NON_ADMIN";
  } | null>(null);

  const [creatingOrder, setCreatingOrder] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const footerSectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (step === "review" && (duplicateRefBlock || crossMethodDuplicate || error)) {
      requestAnimationFrame(() => {
        footerSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      });
    }
  }, [step, duplicateRefBlock, crossMethodDuplicate, error]);

  const hasDeactivatedItems = items.some((i) => i.matchStatus === "deactivated");
  const isEfectivoMethod =
    customer?.payment_method === "efectivo_usd" ||
    customer?.payment_method === "efectivo_bs";

  function resetState() {
    setStep("input");
    setRawText("");
    setError(null);
    setCustomer(null);
    setItems([]);
    setTotalUsd(0);
    setIsAnyPriceTampered(false);
    setConfirmExcludeDeactivated(false);
    setCrossMethodDuplicate(null);
    setConfirmCrossMethodDuplicate(false);
    setDuplicateRefBlock(null);
    setRepricing(false);
    setUploadingPhoto(false);
  }

  async function handleUploadPhoto(file: File) {
    if (isEfectivoMethod) return;
    const validationError = validateImageFile(file, { maxMb: 20 });
    if (validationError) {
      setError(validationError);
      return;
    }
    setUploadingPhoto(true);
    setError(null);
    try {
      const optimized = await optimizeImage(file);
      const fd = new FormData();
      fd.append("file", optimized);
      const r = await fetch("/api/upload", { method: "POST", body: fd });
      const j = await r.json();
      if (r.ok) {
        setCustomer((prev) => {
          if (!prev) return null;
          if (
            prev.payment_method === "efectivo_usd" ||
            prev.payment_method === "efectivo_bs"
          ) {
            return { ...prev, payment_photo: "", payment_reference: "" };
          }
          return { ...prev, payment_photo: j.url };
        });
      } else {
        setError(j.error ?? "Error al subir el comprobante");
      }
    } catch {
      setError("Error al procesar o subir el comprobante. Intenta de nuevo.");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleAnalyze() {
    if (!rawText.trim()) {
      setError("Por favor pega el mensaje de WhatsApp");
      return;
    }
    setError(null);
    setDuplicateRefBlock(null);
    setLoading(true);

    try {
      const res = await fetch("/api/orders/parse-whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText, channel }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Error al procesar el mensaje");
      }

      setCustomer(data.parsedCustomer);
      setItems(data.items);
      setTotalUsd(data.totalUsd);
      setIsAnyPriceTampered(data.isAnyPriceTampered || false);
      setConfirmExcludeDeactivated(false);
      setCrossMethodDuplicate(null);
      setConfirmCrossMethodDuplicate(false);
      setDuplicateRefBlock(null);
      setStep("review");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error al analizar el mensaje";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  async function handleChangePaymentMethod(newMethod: WhatsAppPaymentMethod) {
    if (!customer) return;
    const prevMethod = customer.payment_method;
    const nextIsEf =
      newMethod === "efectivo_usd" || newMethod === "efectivo_bs";

    const nextCustomer: ParsedWhatsAppCustomer = {
      ...customer,
      payment_method: newMethod,
      ...(nextIsEf ? { payment_reference: "", payment_photo: "" } : {}),
    };

    setCustomer(nextCustomer);
    setCrossMethodDuplicate(null);
    setConfirmCrossMethodDuplicate(false);
    setDuplicateRefBlock(null);
    setError(null);

    const needsReprice =
      !prevMethod ||
      paymentTypeToPricingMethod(prevMethod) !==
        paymentTypeToPricingMethod(newMethod);

    if (needsReprice) {
      setRepricing(true);
      try {
        const overrideVariants: Record<number, string> = {};
        items.forEach((item, idx) => {
          if (item.matchedVariant) {
            overrideVariants[idx] = item.matchedVariant.id;
          }
        });

        const res = await fetch("/api/orders/parse-whatsapp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rawText,
            channel,
            customer: nextCustomer,
            overrideVariants,
          }),
        });
        const data = await res.json();
        if (res.ok) {
          setItems(data.items);
          setTotalUsd(data.totalUsd);
          setIsAnyPriceTampered(data.isAnyPriceTampered || false);
        }
      } catch {
        // Mantiene estado local si falla el recálculo de previsualización
      } finally {
        setRepricing(false);
      }
    }
  }

  function handleSelectVariant(itemIdx: number, variantId: string) {
    setItems((prev) => {
      const copy = [...prev];
      const targetItem = copy[itemIdx];
      if (!targetItem || !targetItem.candidateVariants) return prev;

      const selected = targetItem.candidateVariants.find((v) => v.id === variantId);
      if (selected) {
        copy[itemIdx] = {
          ...targetItem,
          matchedVariant: {
            ...selected,
          },
          matchStatus: "exact",
        };
      }
      return copy;
    });
  }

  const customerValidation = customer
    ? validateWhatsAppCustomer(customer, channel)
    : null;

  // 1-CLICK AUTOMATIC ORDER CREATION
  async function handleCreateDirectOrder() {
    if (!customer) return;
    const validation = validateWhatsAppCustomer(customer, channel);
    if (!validation.valid || !customer.payment_method) {
      setError(
        validation.missingLabels.length > 0
          ? `Completa o corrige los datos obligatorios: ${validation.missingLabels.join(", ")}.`
          : validation.firstError || "Revisa los datos del cliente antes de registrar la venta."
      );
      return;
    }
    if (hasDeactivatedItems && !confirmExcludeDeactivated) {
      setError("Confirma omitir los productos desactivados o sustitúyelos antes de registrar la venta.");
      return;
    }
    if (crossMethodDuplicate && !confirmCrossMethodDuplicate) {
      setError("Confirma explícitamente el aviso de referencia existente en otro método de pago antes de registrar la venta.");
      return;
    }

    const isEf =
      customer.payment_method === "efectivo_usd" ||
      customer.payment_method === "efectivo_bs";

    if (!isEf && customer.payment_reference?.trim()) {
      const refCheck = validatePaymentReference(
        customer.payment_method,
        customer.payment_reference
      );
      if (!refCheck.valid) {
        setError(refCheck.error || "Referencia de pago inválida");
        return;
      }
    }

    setCreatingOrder(true);
    setError(null);

    try {
      const validItems = items.filter((i) => i.matchedVariant);
      if (validItems.length === 0) {
        throw new Error("Selecciona al menos un producto válido que coincida con el inventario");
      }

      const overrideVariants: Record<number, string> = {};
      items.forEach((item, idx) => {
        if (item.matchedVariant) {
          overrideVariants[idx] = item.matchedVariant.id;
        }
      });

      const payloadCustomer: ParsedWhatsAppCustomer = isEf
        ? { ...customer, payment_reference: "", payment_photo: "" }
        : customer;

      const res = await fetch("/api/orders/parse-whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText,
          channel,
          action: "create_order",
          customer: payloadCustomer,
          overrideVariants,
          confirmExcludeDeactivated,
          confirmCrossMethodDuplicate,
        }),
      });
      const data = await res.json();

      if (
        res.status === 409 &&
        (data.code === "REF_DUP_SAME_METHOD" || data.code === "REF_DUP_BLOCKED_NON_ADMIN")
      ) {
        setDuplicateRefBlock({
          code: data.code,
          message:
            data.error || "Esta referencia de pago ya fue utilizada en otra orden activa.",
        });
        setCrossMethodDuplicate(null);
        setConfirmCrossMethodDuplicate(false);
        return;
      }

      if (res.status === 409 && data.code === "REF_DUP_CROSS_METHOD") {
        setCrossMethodDuplicate({
          orderNumber: data.duplicateOrder,
          paymentLabel: data.duplicatePaymentLabel || data.duplicatePaymentType,
          reference: payloadCustomer.payment_reference?.trim() || "",
        });
        setConfirmCrossMethodDuplicate(false);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Error al registrar la orden directamente");
      }

      setOpen(false);
      resetState();
      router.push(`/dashboard/ordenes/${data.orderId}`);
      router.refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Error al registrar la orden";
      setError(msg);
    } finally {
      setCreatingOrder(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(val) => {
        setOpen(val);
        if (!val) resetState();
      }}
    >
      <DialogTrigger
        render={
          <Button variant="outline" className={cn("gap-2 border-emerald-600/30 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900 font-medium shrink-0 whitespace-nowrap", className)}>
            <MessageSquareText size={16} className="text-emerald-600 shrink-0" />
            <span>Importar de WhatsApp</span>
          </Button>
        }
      />
      <DialogContent className="w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] sm:max-w-2xl max-h-[90vh] overflow-y-auto overflow-x-hidden p-4 sm:p-6">
        <DialogHeader className="pr-6">
          <DialogTitle className="flex items-center gap-2 text-lg sm:text-xl font-bold text-gray-900">
            <MessageSquareText className="text-emerald-600 shrink-0" />
            Importar Venta desde WhatsApp
          </DialogTitle>
          <DialogDescription>
            Pega el mensaje del pedido recibido por WhatsApp para extraer automáticamente los productos y datos del cliente.
          </DialogDescription>
        </DialogHeader>

        {step === "input" && error && (
          <Alert variant="destructive" className="my-2">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {step === "input" ? (
          <div className="space-y-4 py-2 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="space-y-1 flex-1 min-w-0">
                <Label htmlFor="channel" className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Canal de la Venta
                </Label>
                <Select value={channel} onValueChange={(val) => { if (val) setChannel(val as "online" | "tienda"); }}>
                  <SelectTrigger id="channel" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="online">Venta Online (Envío)</SelectItem>
                    <SelectItem value="tienda">Venta Tienda (Presencial)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-xs text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 self-start sm:self-end sm:mb-0.5"
                onClick={() => setRawText(SAMPLE_WHATSAPP_MESSAGE)}
              >
                <Sparkles size={14} className="mr-1" />
                Cargar mensaje de ejemplo
              </Button>
            </div>

            <div className="space-y-2">
              <Label htmlFor="rawText" className="text-sm font-medium text-gray-700">
                Texto del mensaje de WhatsApp
              </Label>
              <Textarea
                id="rawText"
                rows={10}
                placeholder="Pega aquí el mensaje que envió el cliente..."
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                className="font-mono text-xs leading-relaxed"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button onClick={handleAnalyze} disabled={loading || !rawText.trim()} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                {loading ? (
                  <>
                    <Loader2 size={16} className="mr-2 animate-spin" /> Analizando...
                  </>
                ) : (
                  <>
                    Analizar Mensaje <ArrowRight size={16} className="ml-1" />
                  </>
                )}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-6 py-2 min-w-0">
            {/* Customer Summary Card */}
            {customer && (
              <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-3 sm:p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-600">
                    <UserCheck size={15} className="text-emerald-600" /> Datos del Cliente Extraídos
                  </span>
                  {customerValidation?.errors.doc_number ? (
                    <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 font-semibold text-xs">
                      Cédula requerida *
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="bg-white text-emerald-700 border-emerald-200 font-semibold text-xs">
                      Cédula: {customer.doc_type}-{customer.doc_number}
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs text-gray-500">Nombre *</Label>
                    <Input
                      value={customer.customer_name}
                      maxLength={50}
                      placeholder="Ej: María"
                      onChange={(e) => setCustomer({ ...customer, customer_name: e.target.value })}
                      className={cn(
                        "bg-white h-8 text-sm",
                        customerValidation?.errors.customer_name &&
                          (customer.customer_name.trim()
                            ? "border-red-400 bg-red-50/30"
                            : "border-amber-400 bg-amber-50/40")
                      )}
                    />
                    {customerValidation?.errors.customer_name && (
                      <p className={cn("mt-0.5 text-[11px]", customer.customer_name.trim() ? "text-red-600" : "text-amber-700")}>
                        {customerValidation.errors.customer_name}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label className="text-xs text-gray-500">Apellido *</Label>
                    <Input
                      value={customer.customer_lastname}
                      maxLength={50}
                      placeholder="Ej: Pérez"
                      onChange={(e) => setCustomer({ ...customer, customer_lastname: e.target.value })}
                      className={cn(
                        "bg-white h-8 text-sm",
                        customerValidation?.errors.customer_lastname &&
                          (customer.customer_lastname.trim()
                            ? "border-red-400 bg-red-50/30"
                            : "border-amber-400 bg-amber-50/40")
                      )}
                    />
                    {customerValidation?.errors.customer_lastname && (
                      <p className={cn("mt-0.5 text-[11px]", customer.customer_lastname.trim() ? "text-red-600" : "text-amber-700")}>
                        {customerValidation.errors.customer_lastname}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label className="text-xs text-gray-500">Cédula / Documento *</Label>
                    <div className="flex gap-1.5">
                      <Select
                        value={customer.doc_type || "V"}
                        onValueChange={(val) => {
                          if (val) setCustomer({ ...customer, doc_type: val as "V" | "P" | "J" | "E" });
                        }}
                      >
                        <SelectTrigger className="w-16 h-8 text-xs font-bold bg-white">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="V">V</SelectItem>
                          <SelectItem value="E">E</SelectItem>
                          <SelectItem value="J">J</SelectItem>
                          <SelectItem value="P">P</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        value={customer.doc_number}
                        maxLength={customer.doc_type === "V" ? 9 : 15}
                        inputMode="numeric"
                        onChange={(e) => setCustomer({ ...customer, doc_number: e.target.value.replace(/\D/g, "") })}
                        placeholder="Ej: 25072960"
                        className={cn(
                          "bg-white h-8 text-sm flex-1 font-mono",
                          customerValidation?.errors.doc_number &&
                            (customer.doc_number.trim()
                              ? "border-red-400 bg-red-50/30"
                              : "border-amber-400 bg-amber-50/40")
                        )}
                      />
                    </div>
                    {customerValidation?.errors.doc_number && (
                      <p className={cn("mt-0.5 text-[11px]", customer.doc_number.trim() ? "text-red-600" : "text-amber-700")}>
                        {customerValidation.errors.doc_number}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label className="text-xs text-gray-500">Teléfono *</Label>
                    <Input
                      value={customer.phone}
                      maxLength={18}
                      inputMode="tel"
                      placeholder="Ej: 04121234567"
                      onChange={(e) =>
                        setCustomer({
                          ...customer,
                          phone: e.target.value.replace(/[^\d+\s-]/g, ""),
                        })
                      }
                      className={cn(
                        "bg-white h-8 text-sm font-mono",
                        customerValidation?.errors.phone &&
                          (customer.phone.trim()
                            ? "border-red-400 bg-red-50/30"
                            : "border-amber-400 bg-amber-50/40")
                      )}
                    />
                    {customerValidation?.errors.phone && (
                      <p className={cn("mt-0.5 text-[11px]", customer.phone.trim() ? "text-red-600" : "text-amber-700")}>
                        {customerValidation.errors.phone}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label className="text-xs text-gray-500 flex items-center justify-between">
                      <span>Método de Pago *</span>
                      {repricing && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700">
                          <Loader2 size={10} className="animate-spin" /> Actualizando tarifa…
                        </span>
                      )}
                    </Label>
                    <Select
                      value={customer.payment_method ?? null}
                      onValueChange={(val) => {
                        if (val) handleChangePaymentMethod(val as WhatsAppPaymentMethod);
                      }}
                    >
                      <SelectTrigger
                        className={cn(
                          "w-full h-8 text-xs font-semibold bg-white",
                          !customer.payment_method &&
                            "border-amber-400 bg-amber-50/40 text-amber-900"
                        )}
                      >
                        <SelectValue placeholder="Seleccionar método (obligatorio)">
                          {customer.payment_method
                            ? WHATSAPP_PAYMENT_LABELS[customer.payment_method]
                            : undefined}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {WHATSAPP_PAYMENT_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {customerValidation?.errors.payment_method && (
                      <p className="mt-0.5 text-[11px] text-amber-700">
                        {customerValidation.errors.payment_method}
                      </p>
                    )}
                  </div>
                  <div>
                    <Label className="text-xs text-gray-500">
                      Empresa de Envío {channel === "online" ? "*" : "(Opcional)"}
                    </Label>
                    <Input
                      value={customer.shipping_company}
                      maxLength={50}
                      placeholder="Ej: MRW, Zoom, Tealca..."
                      onChange={(e) => setCustomer({ ...customer, shipping_company: e.target.value })}
                      className={cn(
                        "bg-white h-8 text-sm",
                        customerValidation?.errors.shipping_company &&
                          (customer.shipping_company.trim()
                            ? "border-red-400 bg-red-50/30"
                            : "border-amber-400 bg-amber-50/40")
                      )}
                    />
                    {customerValidation?.errors.shipping_company && (
                      <p className={cn("mt-0.5 text-[11px]", customer.shipping_company.trim() ? "text-red-600" : "text-amber-700")}>
                        {customerValidation.errors.shipping_company}
                      </p>
                    )}
                  </div>
                  <div className="sm:col-span-2">
                    <Label className="text-xs text-gray-500">
                      Dirección / Destino {channel === "online" ? "*" : "(Opcional)"}
                    </Label>
                    <Input
                      value={customer.address}
                      maxLength={200}
                      placeholder="Ej: Agencia MRW La Morita II, Maracay..."
                      onChange={(e) => setCustomer({ ...customer, address: e.target.value })}
                      className={cn(
                        "bg-white h-8 text-sm",
                        customerValidation?.errors.address &&
                          (customer.address.trim()
                            ? "border-red-400 bg-red-50/30"
                            : "border-amber-400 bg-amber-50/40")
                      )}
                    />
                    {customerValidation?.errors.address && (
                      <p className={cn("mt-0.5 text-[11px]", customer.address.trim() ? "text-red-600" : "text-amber-700")}>
                        {customerValidation.errors.address}
                      </p>
                    )}
                  </div>
                  {!isEfectivoMethod && (
                    <div className="sm:col-span-2 space-y-1.5">
                      {(() => {
                        const refCfg = customer.payment_method
                          ? getPaymentReferenceConfig(customer.payment_method)
                          : null;
                        return (
                          <>
                            <Label className="text-xs text-gray-500 flex flex-wrap items-center justify-between gap-1">
                              <span>
                                Referencia Bancaria / Comprobante (Opcional)
                                {refCfg?.hint ? ` — ${refCfg.hint}` : ""}
                              </span>
                              <span className="text-[10px] text-gray-400">
                                Si aún no ha pagado, déjalo en blanco
                              </span>
                            </Label>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <Input
                                value={customer.payment_reference || ""}
                                maxLength={refCfg?.maxLength ?? 25}
                                onChange={(e) => {
                                  setCustomer({
                                    ...customer,
                                    payment_reference: e.target.value,
                                  });
                                  if (crossMethodDuplicate) {
                                    setCrossMethodDuplicate(null);
                                    setConfirmCrossMethodDuplicate(false);
                                  }
                                  if (duplicateRefBlock) {
                                    setDuplicateRefBlock(null);
                                  }
                                  if (error) {
                                    setError(null);
                                  }
                                }}
                                placeholder={
                                  refCfg?.placeholder
                                    ? `${refCfg.placeholder} (dejar vacío si aún no paga)`
                                    : "Ej: 12345678 (dejar vacío si aún no envía el comprobante)"
                                }
                                className={cn(
                                  "bg-white h-8 text-sm font-mono flex-1",
                                  duplicateRefBlock &&
                                    "border-red-500 bg-red-50/40 text-red-900 focus-visible:ring-red-500"
                                )}
                              />
                              <input
                                ref={photoInputRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleUploadPhoto(f);
                                }}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={uploadingPhoto}
                                onClick={() => photoInputRef.current?.click()}
                                className="h-8 px-2.5 text-xs gap-1.5 border-gray-300 shrink-0"
                                title="Subir foto o capture de la transferencia"
                              >
                                {uploadingPhoto ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : (
                                  <Upload size={13} className="text-gray-600" />
                                )}
                                <span>
                                  {customer.payment_photo ? "Cambiar Capture" : "Subir Capture"}
                                </span>
                              </Button>
                            </div>
                          </>
                        );
                      })()}

                      {customer.payment_photo && (
                        <div className="flex items-center justify-between gap-2 p-1.5 bg-white rounded border border-gray-200">
                          <div className="flex items-center gap-2 min-w-0">
                            <Image
                              src={getOptimizedCloudinaryUrl(customer.payment_photo, 200)}
                              alt="Capture Comprobante"
                              width={36}
                              height={36}
                              className="h-9 w-9 rounded object-cover border shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs text-emerald-800 font-medium truncate">
                                Capture adjunto
                              </p>
                              <a
                                href={customer.payment_photo}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] text-blue-600 hover:underline"
                              >
                                Ver imagen completa
                              </a>
                            </div>
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setCustomer({ ...customer, payment_photo: "" })}
                            className="h-7 w-7 p-0 text-red-500 hover:text-red-700 hover:bg-red-50"
                          >
                            <X size={14} />
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="text-xs pt-1 border-t border-gray-200/60 flex items-center gap-1.5">
                  {!customer.payment_method ? (
                    <span className="text-amber-800 font-medium flex items-center gap-1">
                      <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                      <span>
                        Método de pago no detectado en el mensaje: <strong>selecciónalo arriba</strong> para continuar.
                      </span>
                    </span>
                  ) : isEfectivoMethod ? (
                    <span className="text-teal-800 flex items-center gap-1">
                      <CheckCircle2 size={13} className="text-teal-600 shrink-0" />
                      <span>
                        Pago en <strong>{WHATSAPP_PAYMENT_LABELS[customer.payment_method]}</strong>: no lleva referencia ni comprobante. La orden se creará en <strong>Pendiente pago ($0.00)</strong> para registrar el efectivo recibido.
                      </span>
                    </span>
                  ) : duplicateRefBlock ? (
                    <span className="text-red-700 font-medium flex items-center gap-1">
                      <AlertCircle size={13} className="text-red-600 shrink-0" />
                      <span>
                        Referencia observada — revisa el aviso al final del formulario.
                      </span>
                    </span>
                  ) : customer.payment_reference?.trim() ? (
                    <span className="text-emerald-800 font-medium flex items-center gap-1">
                      <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                      <span>
                        Se registrará un pago pendiente por <strong>{WHATSAPP_PAYMENT_LABELS[customer.payment_method]}</strong> con referencia <strong>{customer.payment_reference.trim()}</strong>
                        {customer.payment_photo ? " y capture adjunto" : ""} para verificación bancaria.
                      </span>
                    </span>
                  ) : (
                    <span className="text-amber-800 flex items-center gap-1">
                      <AlertTriangle size={13} className="text-amber-600 shrink-0" />
                      <span>
                        Sin referencia: La orden se creará en <strong>Pendiente pago ($0.00)</strong> para cargar el comprobante después.
                      </span>
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Products Table */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-gray-600">
                  <ShoppingBag size={15} className="text-emerald-600 shrink-0" /> Productos Detectados ({items.length})
                </span>
                <span className="text-sm font-semibold text-gray-900">
                  Total Oficial Catálogo: ${totalUsd.toFixed(2)} USD
                </span>
              </div>

              <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                {items.map((item, idx) => (
                  <div key={idx} className="p-3 rounded-md border border-gray-200 bg-white space-y-2 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-gray-900 break-words">
                          {item.quantity}x {item.productName}
                        </div>
                        <div className="text-xs text-gray-500 flex flex-wrap items-center gap-2 mt-0.5">
                          <span>Talla: <strong>{item.size}</strong></span>
                          {item.color && <span>• Color: <strong>{item.color}</strong></span>}
                          {item.tierTag && <span className="bg-gray-100 px-1.5 py-0.5 rounded text-[11px]">[{item.tierTag}]</span>}
                          <span>• Precio oficial: <strong>${item.officialUnitPrice.toFixed(2)}</strong></span>
                          <span>• Subtotal: <strong>${item.officialSubtotalUsd.toFixed(2)}</strong></span>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {item.matchStatus === "deactivated" ? (
                          <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 font-medium">
                            <AlertTriangle size={12} className="mr-1" /> Producto desactivado
                          </Badge>
                        ) : item.isPriceTampered ? (
                          <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200 font-medium">
                            <AlertCircle size={12} className="mr-1" /> Precio Alterado (${item.parsedSubtotalUsd?.toFixed(2)} en texto)
                          </Badge>
                        ) : item.matchStatus === "exact" ? (
                          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">
                            <CheckCircle2 size={12} className="mr-1" /> Coincidencia Exacta
                          </Badge>
                        ) : item.matchStatus === "partial" ? (
                          <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300">
                            <AlertTriangle size={12} className="mr-1" /> Parcial
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200">
                            <AlertCircle size={12} className="mr-1" /> No Encontrado
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Matched product indicator or variant selector */}
                    <div className="pt-2 border-t border-gray-100">
                      {item.matchedVariant ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-emerald-50/60 p-2 rounded text-emerald-900">
                          <div className="min-w-0 break-words">
                            <strong>Vinculado a:</strong> {item.matchedVariant.product_name} ({item.matchedVariant.size})
                            {item.matchedVariant.color ? ` - ${item.matchedVariant.color}` : ""}
                            <span className="ml-2 text-gray-500">Stock: {item.matchedVariant.stock} unds</span>
                          </div>
                          {item.candidateVariants && item.candidateVariants.length > 1 && (
                            <Select onValueChange={(val) => { if (typeof val === "string") handleSelectVariant(idx, val); }} value={item.matchedVariant.id}>
                              <SelectTrigger className="h-7 text-xs w-full sm:w-44 bg-white shrink-0">
                                <SelectValue placeholder="Cambiar variante" />
                              </SelectTrigger>
                              <SelectContent>
                                {item.candidateVariants.map((cand) => (
                                  <SelectItem key={cand.id} value={cand.id}>
                                    {cand.product_name} ({cand.size}{cand.color ? ` - ${cand.color}` : ""})
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                      ) : item.matchStatus === "deactivated" ? (
                        <div className="space-y-2">
                          <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 p-2 rounded">
                            <strong>Producto desactivado:</strong> &quot;{item.deactivatedProductName || item.productName}&quot; está descontinuado y <strong>no se incluirá</strong> en la orden.
                          </div>
                          {item.candidateVariants && item.candidateVariants.length > 0 && (
                            <div className="space-y-1">
                              <Label className="text-xs font-medium text-amber-900">O reemplazar por un producto activo:</Label>
                              <Select onValueChange={(val) => { if (typeof val === "string") handleSelectVariant(idx, val); }}>
                                <SelectTrigger className="h-8 text-xs bg-white border-amber-200">
                                  <SelectValue placeholder="Elegir producto activo del inventario..." />
                                </SelectTrigger>
                                <SelectContent>
                                  {item.candidateVariants.map((cand) => (
                                    <SelectItem key={cand.id} value={cand.id}>
                                      {cand.product_name} - Talla {cand.size} ({cand.color || "Sin color"}) — Stock: {cand.stock}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                          )}
                        </div>
                      ) : item.candidateVariants && item.candidateVariants.length > 0 ? (
                        <div className="space-y-1">
                          <Label className="text-xs font-medium text-amber-900">Seleccionar producto coincidente:</Label>
                          <Select onValueChange={(val) => { if (typeof val === "string") handleSelectVariant(idx, val); }}>
                            <SelectTrigger className="h-8 text-xs bg-amber-50 border-amber-200">
                              <SelectValue placeholder="Elegir producto del inventario..." />
                            </SelectTrigger>
                            <SelectContent>
                              {item.candidateVariants.map((cand) => (
                                <SelectItem key={cand.id} value={cand.id}>
                                  {cand.product_name} - Talla {cand.size} ({cand.color || "Sin color"}) — Stock: {cand.stock}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      ) : (
                        <div className="text-xs text-red-600 bg-red-50 p-2 rounded">
                          No se encontró ningún producto activo en el inventario con el nombre &quot;{item.productName}&quot;. Puedes agregarlo manualmente después.
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {hasDeactivatedItems && (
              <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmExcludeDeactivated}
                  onChange={(e) => setConfirmExcludeDeactivated(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-amber-400 accent-amber-700"
                />
                <span>
                  Confirmo omitir los productos desactivados de este mensaje y registrar la venta únicamente con los productos activos seleccionados.
                </span>
              </label>
            )}

            {crossMethodDuplicate && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle size={15} className="text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Autorización de Administrador — Referencia existente en otro método
                    </p>
                    <p className="mt-0.5 text-amber-900">
                      La referencia <strong className="font-mono">{crossMethodDuplicate.reference}</strong> ya aparece en la orden{" "}
                      <strong>{crossMethodDuplicate.orderNumber}</strong> con método{" "}
                      <strong>{crossMethodDuplicate.paymentLabel}</strong>. Solo un administrador puede autorizar este registro tras validar que corresponden a bancos distintos.
                    </p>
                  </div>
                </div>
                <label className="flex items-start gap-2.5 pt-1 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={confirmCrossMethodDuplicate}
                    onChange={(e) => setConfirmCrossMethodDuplicate(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-amber-500 accent-amber-700"
                  />
                  <span>
                    Confirmo como administrador registrar esta orden pese a coincidir la referencia con otro método en {crossMethodDuplicate.orderNumber}.
                  </span>
                </label>
              </div>
            )}

            <div ref={footerSectionRef} className="space-y-3">
              {duplicateRefBlock && (
                <div className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                  <AlertCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold text-red-950">{duplicateRefBlock.message}</p>
                    {duplicateRefBlock.code === "REF_DUP_SAME_METHOD" && (
                      <p className="text-red-800">
                        Modifica la referencia bancaria o el método de pago para volver a habilitar el botón de registro.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {error && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {customerValidation && !customerValidation.valid && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertCircle size={14} className="text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    Completa o corrige los datos obligatorios antes de registrar la venta:{" "}
                    <strong>{customerValidation.missingLabels.join(", ")}</strong>.
                  </span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row justify-between items-center gap-3 pt-3 border-t border-gray-200">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setError(null);
                    setDuplicateRefBlock(null);
                    setStep("input");
                  }}
                >
                  <RefreshCw size={14} className="mr-1" /> Volver a pegar texto
                </Button>
                <div className="flex flex-wrap gap-2 w-full sm:w-auto justify-end">
                  <Button
                    onClick={handleCreateDirectOrder}
                    disabled={
                      Boolean(duplicateRefBlock) ||
                      !customerValidation?.valid ||
                      !customer?.payment_method ||
                      repricing ||
                      isAnyPriceTampered ||
                      creatingOrder ||
                      items.every((i) => !i.matchedVariant) ||
                      (hasDeactivatedItems && !confirmExcludeDeactivated) ||
                      (Boolean(crossMethodDuplicate) && !confirmCrossMethodDuplicate)
                    }
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-1.5 shadow-sm disabled:opacity-50 disabled:bg-gray-300 disabled:cursor-not-allowed"
                  >
                    {creatingOrder ? (
                      <>
                        <Loader2 size={16} className="animate-spin" /> Guardando Venta...
                      </>
                    ) : (
                      <>
                        <Zap size={16} /> Registrar Venta Directa
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
