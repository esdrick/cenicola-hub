import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withAuth } from "@/lib/api-auth";

export const revalidate = 3600;

export async function GET() {
  const auth = await withAuth();
  if (!auth.ok) return auth.response;

  const rows = await prisma.$queryRaw<{ size: string }[]>`
    SELECT DISTINCT pv.size
    FROM product_variants pv
    INNER JOIN products p ON p.id = pv.product_id
    WHERE pv.is_active = true AND p.is_active = true
    ORDER BY pv.size ASC
    LIMIT 50
  `;

  return NextResponse.json({ sizes: rows.map((r) => r.size) });
}
