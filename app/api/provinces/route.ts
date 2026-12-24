import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { effectiveTaxRates } from "@/lib/calculations";

export async function GET() {
  const provinces = await prisma.provinceTaxRate.findMany({
    orderBy: { province: "asc" },
  });
  return NextResponse.json(
    provinces.map((p) => {
      const e = effectiveTaxRates(p);
      return { ...p, taxType: e.taxType, gstHstRate: String(e.gstHstRate), pstQstRate: String(e.pstQstRate) };
    })
  );
}