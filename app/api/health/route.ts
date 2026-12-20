import { NextResponse } from "next/server";
import { poolRegistrySizes } from "@/app/api/database/pool/registry";

export async function GET() {
  return NextResponse.json({ status: "ok", pools: poolRegistrySizes() });
}
