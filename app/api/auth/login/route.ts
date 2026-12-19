import { z } from "zod";
import { NextResponse } from "next/server";
import { fail } from "@/lib/api";
import { getUserByEmail, verifyPassword, createSession, listTeamRolesForUser } from "@/lib/auth/store";
import { publicUser } from "@/lib/auth/public-user";
import { setSessionCookie } from "@/lib/auth/cookie";
import { assertPasswordAuth } from "@/lib/auth/auth-mode";

const schema = z.object({ email: z.email(), password: z.string().min(1) });

export async function POST(req: Request) {
  try {
    assertPasswordAuth();
    const body = schema.parse(await req.json());
    const user = await getUserByEmail(body.email);
    if (!user || user.disabled || !verifyPassword(body.password, user.passwordHash)) {
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }
    const { token, maxAgeSeconds } = await createSession(user.id, "password");
    const res = NextResponse.json({ user: publicUser(user, await listTeamRolesForUser(user.id)) });
    setSessionCookie(res, token, maxAgeSeconds);
    return res;
  } catch (e) {
    if (e instanceof z.ZodError) return fail(new Error("Email and password are required"));
    return fail(e);
  }
}
