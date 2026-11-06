import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth/session";

const THIRTY_DAYS = 30 * 86400;

export const secure = process.env.COOKIE_SECURE === "true";

export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: THIRTY_DAYS,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: 0 });
}
