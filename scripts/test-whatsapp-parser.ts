import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseWhatsAppOrderMessage,
  resolveWhatsAppPaymentType,
  validateWhatsAppCustomer,
} from "../lib/whatsapp-parser";
import {
  SerializationConflictError,
  findDuplicatePaymentAcrossActiveOrders,
  withSerializableRetry,
} from "../lib/order-utils";

// Constantes EMOJI y plantilla copiadas literalmente de ../cenicola-store-web/lib/whatsapp.ts
const EMOJI = {
  coin: "\u{1F3FA}",
  flagVe: "\u{1F1FB}\u{1F1EA}",
  phone: "\u{1F4DE}",
  idDoc: "\u{1F194}",
  pin: "\u{1F4CD}",
  cash: "\u{1F4B5}",
  memo: "\u{1F4DD}",
  frame: "\u{1F5BC}\u{FE0F}",
  check: "\u{2714}\u{FE0F}",
  pointUp: "\u{261D}\u{FE0F}",
  globe: "\u{1F310}",
};

function buildStoreWhatsAppMessage(opts: {
  paymentMethodLine?: string | null;
  extraRefLine?: string;
}): string {
  let text = `¡Hola! Acabo de realizar el siguiente pedido en *Q´ FRANELAS*:\n\n`;
  text += `_________________________\n\n`;
  text += `*Resumen del pedido:*\n\n`;
  text += `*_6x - Corazón Patilla Negro Damas ($30.00)_*\n`;
  text += `Talla: UNIQUE | Color: Negro [Mayor]\n\n`;
  text += `*${EMOJI.coin} Total USD: $30.00*\n\n`;
  text += `_________________________\n\n`;
  text += `*María Pérez*\n`;
  text += `${EMOJI.phone} 04121234567\n`;
  text += `${EMOJI.idDoc} V-12345678\n`;
  text += `${EMOJI.pin} MRW: Agencia Centro\n`;
  if (opts.paymentMethodLine) {
    text += `${opts.paymentMethodLine}\n`;
  }
  if (opts.extraRefLine) {
    text += `${opts.extraRefLine}\n`;
  }
  text += `\n${EMOJI.pointUp} Por favor envía este mensaje y te atenderemos lo antes posible\n\n`;
  text += `${EMOJI.globe} https://www.quefranelas.com`;
  return text;
}

describe("WhatsApp Parser - líneas exactas generadas por cenicola-store-web", () => {
  // Líneas literales producidas por formatWhatsAppOrderMessage en ../cenicola-store-web/lib/whatsapp.ts:
  // text += `${EMOJI.cash} ${payload.paymentMethod}${payload.reference ? ` (Ref: ${payload.reference})` : ""}\n`;
  // con los valores exactos de selectedPaymentType en ../cenicola-store-web/app/checkout/page.tsx

  it("detecta USDT sin referencia como 'usdt' (nunca efectivo_usd)", () => {
    const paymentLine = `${EMOJI.cash} USDT`;
    const parsed = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: paymentLine })
    );
    assert.equal(parsed.customer.payment_method, "usdt");
    assert.equal(parsed.customer.payment_reference, "");
  });

  it("detecta USDT con referencia inline como 'usdt' y extrae los 8 dígitos", () => {
    const paymentLine = `${EMOJI.cash} USDT (Ref: 87654321)`;
    const parsed = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: paymentLine })
    );
    assert.equal(parsed.customer.payment_method, "usdt");
    assert.equal(parsed.customer.payment_reference, "87654321");
  });

  it("detecta etiqueta 'USDT (Binance)' con referencia como 'usdt'", () => {
    const paymentLine = `${EMOJI.cash} USDT (Binance) (Ref: 11223344)`;
    const parsed = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: paymentLine })
    );
    assert.equal(parsed.customer.payment_method, "usdt");
    assert.equal(parsed.customer.payment_reference, "11223344");
  });

  it("detecta 'Efectivo en Tienda (USD Divisas) (Ref: EFECTIVO EN TIENDA)' como 'efectivo_usd' y limpia la referencia", () => {
    const paymentLine = `${EMOJI.cash} Efectivo en Tienda (USD Divisas) (Ref: EFECTIVO EN TIENDA)`;
    const parsed = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({
        paymentMethodLine: paymentLine,
        extraRefLine: "🧾 Ref: 99998888",
      })
    );
    assert.equal(parsed.customer.payment_method, "efectivo_usd");
    assert.equal(parsed.customer.payment_reference, "");
    assert.equal(parsed.customer.payment_photo, "");
  });

  it("detecta 'Pago Móvil' con y sin referencia", () => {
    const noRef = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: `${EMOJI.cash} Pago Móvil` })
    );
    assert.equal(noRef.customer.payment_method, "pago_movil");
    assert.equal(noRef.customer.payment_reference, "");

    const withRef = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({
        paymentMethodLine: `${EMOJI.cash} Pago Móvil (Ref: 44556677)`,
      })
    );
    assert.equal(withRef.customer.payment_method, "pago_movil");
    assert.equal(withRef.customer.payment_reference, "44556677");
  });

  it("detecta 'Transferencia Bancaria' con y sin referencia", () => {
    const noRef = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({
        paymentMethodLine: `${EMOJI.cash} Transferencia Bancaria`,
      })
    );
    assert.equal(noRef.customer.payment_method, "transferencia");
    assert.equal(noRef.customer.payment_reference, "");

    const withRef = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({
        paymentMethodLine: `${EMOJI.cash} Transferencia Bancaria (Ref: 55667788)`,
      })
    );
    assert.equal(withRef.customer.payment_method, "transferencia");
    assert.equal(withRef.customer.payment_reference, "55667788");
  });

  it("detecta 'Zelle' con titular y referencia inline exactos de la tienda", () => {
    const paymentLine = `${EMOJI.cash} Zelle (Ref: 1234567890 (Titular: Carlos Pérez))`;
    const parsed = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: paymentLine })
    );
    assert.equal(parsed.customer.payment_method, "zelle");
    assert.equal(parsed.customer.payment_reference, "1234567890");
  });
});

describe("WhatsApp Parser - variantes escritas a mano y bordes de palabra", () => {
  it("detecta variantes manuales: 'binance', 'USDT', 'efectivo $', 'divisas'", () => {
    const cases: Array<{ raw: string; expected: string }> = [
      { raw: "binance", expected: "usdt" },
      { raw: "Binance", expected: "usdt" },
      { raw: "USDT", expected: "usdt" },
      { raw: "usdt", expected: "usdt" },
      { raw: "Binance USDT", expected: "usdt" },
      { raw: "efectivo $", expected: "efectivo_usd" },
      { raw: "divisas", expected: "efectivo_usd" },
      { raw: "USD", expected: "efectivo_usd" },
      { raw: "efectivo bs", expected: "efectivo_bs" },
    ];

    for (const c of cases) {
      // Con emoji 💵
      const withEmoji = parseWhatsAppOrderMessage(
        buildStoreWhatsAppMessage({ paymentMethodLine: `💵 ${c.raw}` })
      );
      assert.equal(
        withEmoji.customer.payment_method,
        c.expected,
        `Falló con emoji para "${c.raw}"`
      );

      // Escrito a mano sin emoji en la sección del cliente
      const bareLine = parseWhatsAppOrderMessage(
        buildStoreWhatsAppMessage({ paymentMethodLine: c.raw })
      );
      assert.equal(
        bareLine.customer.payment_method,
        c.expected,
        `Falló en línea manual sin emoji para "${c.raw}"`
      );
    }
  });

  it("'usd' solo cuenta como efectivo_usd si es palabra completa", () => {
    assert.equal(resolveWhatsAppPaymentType("usd"), "efectivo_usd");
    assert.equal(resolveWhatsAppPaymentType("Pago en USD"), "efectivo_usd");
    // Subcadenas que contienen "usd" pero NO son palabra completa ni USDT:
    assert.equal(resolveWhatsAppPaymentType("busd"), null);
    assert.equal(resolveWhatsAppPaymentType("cusd"), null);
    assert.equal(resolveWhatsAppPaymentType("usdx"), null);
    // USDT siempre va a "usdt"
    assert.equal(resolveWhatsAppPaymentType("usdt"), "usdt");
    assert.equal(resolveWhatsAppPaymentType("USDT (USD Tether)"), "usdt");
    assert.equal(resolveWhatsAppPaymentType("Binance USD (USDT)"), "usdt");
  });

  it("sin fallback a 'zelle': devuelve null cuando no se reconoce o falta el método", () => {
    const missingLine = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: null })
    );
    assert.equal(missingLine.customer.payment_method, null);

    for (const unknown of ["💵 PayPal", "💵 Zinli", "💵 Tarjeta", "💵 Otro", ""]) {
      assert.equal(
        resolveWhatsAppPaymentType(unknown),
        null,
        `Debió devolver null para "${unknown}"`
      );
    }

    const unknownInMsg = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: "💵 PayPal" })
    );
    assert.equal(unknownInMsg.customer.payment_method, null);
  });
});

describe("withSerializableRetry - reintento único ante P2034", () => {
  it("reintenta una vez ante P2034 y retorna el resultado si el segundo intento tiene éxito", async () => {
    let attempts = 0;
    const res = await withSerializableRetry(async () => {
      attempts++;
      if (attempts === 1) {
        const err = new Error("Write conflict") as Error & { code?: string };
        err.code = "P2034";
        throw err;
      }
      return "OK";
    });
    assert.equal(res, "OK");
    assert.equal(attempts, 2);
  });

  it("si vuelve a fallar con P2034 en el reintento, lanza SerializationConflictError con mensaje claro ('inténtalo de nuevo')", async () => {
    let attempts = 0;
    await assert.rejects(
      async () => {
        await withSerializableRetry(async () => {
          attempts++;
          const err = new Error("could not serialize access due to concurrent update") as Error & {
            code?: string;
          };
          err.code = "P2034";
          throw err;
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof SerializationConflictError);
        assert.match(err.message, /inténtalo de nuevo/i);
        return true;
      }
    );
    assert.equal(attempts, 2);
  });
});

describe("findDuplicatePaymentAcrossActiveOrders - reglas de duplicados", () => {
  it("prioriza mismo método (isSameMethod=true) y detecta otro método (isSameMethod=false) excluyendo rechazados y canceladas", async () => {
    const queries: Array<Record<string, unknown>> = [];
    const mockDb = {
      orderPayment: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) => {
          queries.push(where);
          // Simula que NO hay duplicado con "usdt", pero SÍ hay duplicado con "pago_movil"
          if (where["payment_type"] === "usdt") return null;
          return {
            payment_type: "pago_movil",
            order: { order_number: "ORD-20261201-0007" },
          };
        },
        findMany: async () => [],
      },
    };

    // Efectivo nunca consulta duplicados
    const cashDup = await findDuplicatePaymentAcrossActiveOrders(mockDb, {
      excludeOrderId: "order-1",
      paymentType: "efectivo_usd",
      reference: "EFECTIVO",
      referenceHash: null,
    });
    assert.equal(cashDup, null);

    // Pago electrónico consulta primero mismo método y luego otros métodos
    const dup = await findDuplicatePaymentAcrossActiveOrders(mockDb, {
      excludeOrderId: "order-1",
      paymentType: "usdt",
      reference: "1234-5678",
      referenceHash: null,
      sameMethodOnly: false,
    });
    assert.deepEqual(dup, {
      orderNumber: "ORD-20261201-0007",
      paymentType: "pago_movil",
      isSameMethod: false,
    });
    assert.equal(queries.length, 2);
    assert.equal(queries[0]["payment_type"], "usdt");
    assert.deepEqual(queries[1]["payment_type"], { not: "usdt" });
    assert.equal(queries[1]["reference_hash"], "12345678");
    assert.deepEqual(queries[1]["status"], { not: "rechazado" });
    assert.deepEqual(queries[1]["order"], { status: { not: "cancelada" } });
  });
});

describe("validateWhatsAppCustomer - bloqueo de órdenes en blanco", () => {
  it("rechaza una orden en blanco y reporta todos los campos obligatorios en canal online", () => {
    const emptyMsg = parseWhatsAppOrderMessage(
      "*_6x - Mafalda Rayas Negro ($19.98)_*\nTalla: UNIQUE | Color: Negro [Mayor]\n*🏺 Total USD: $19.98*"
    );
    const result = validateWhatsAppCustomer(emptyMsg.customer, "online");
    assert.equal(result.valid, false);
    assert.ok(result.errors.customer_name);
    assert.ok(result.errors.customer_lastname);
    assert.ok(result.errors.doc_number);
    assert.ok(result.errors.phone);
    assert.ok(result.errors.payment_method);
    assert.ok(result.errors.shipping_company);
    assert.ok(result.errors.address);
  });

  it("rechaza cédula en ceros ('00000000') o demasiado corta y no inventa MRW si falta agencia", () => {
    const msgWithoutAgency = parseWhatsAppOrderMessage(
      [
        "*_6x - Mafalda Rayas Negro ($19.98)_*",
        "Talla: UNIQUE | Color: Negro [Mayor]",
        "_________________________",
        "*María Pérez*",
        "📞 04121234567",
        "🆔 V-00000000",
        "📍 Av. Bolívar Edificio Centro",
        "💵 USDT",
      ].join("\n")
    );
    assert.equal(msgWithoutAgency.customer.shipping_company, "");
    const validation = validateWhatsAppCustomer(msgWithoutAgency.customer, "online");
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.doc_number);
    assert.ok(validation.errors.shipping_company);
    assert.equal(validation.errors.address, undefined);
  });

  it("permite registrar orden online completa aunque la referencia quede en blanco", () => {
    const completeNoRef = parseWhatsAppOrderMessage(
      buildStoreWhatsAppMessage({ paymentMethodLine: "💵 USDT" })
    );
    assert.equal(completeNoRef.customer.payment_reference, "");
    const validation = validateWhatsAppCustomer(completeNoRef.customer, "online");
    assert.equal(validation.valid, true);
    assert.deepEqual(validation.errors, {});
  });
});
