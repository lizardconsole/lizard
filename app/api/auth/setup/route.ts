import { z } from "zod";
import { NextResponse } from "next/server";
import { fail } from "@/lib/api";
import { ADMIN_TEAM, addToTeam, userCount, createUser, createSession, getUserById } from "@/lib/auth/store";
import { publicUser } from "@/lib/auth/public-user";
import { setSessionCookie } from "@/lib/auth/cookie";
import { assertPasswordAuth } from "@/lib/auth/auth-mode";
import { passwordLoginEnabled } from "@/config/auth";

const schema = z.object({
  email: z.email(),
  password: z.string().min(8, "password must be at least 8 characters"),
  name: z.string().optional(),
});

export async function GET() {
  return NextResponse.json({ needsSetup: passwordLoginEnabled() && (await userCount()) === 0 });
}

export async function POST(req: Request) {
  try {
    assertPasswordAuth();
    if ((await userCount()) > 0) return fail(new Error("Setup already completed"));
    const body = schema.parse(await req.json());
    const created = await createUser({ email: body.email, password: body.password, name: body.name ?? null });
    await addToTeam(created.id, ADMIN_TEAM, "manager");
    const user = (await getUserById(created.id))!;
    const { token, maxAgeSeconds } = await createSession(user.id, "password");
    const res = NextResponse.json({ user: publicUser(user) }, { status: 201 });
    setSessionCookie(res, token, maxAgeSeconds);
    return res;
  } catch (e) {
    return fail(e);
  }
}
