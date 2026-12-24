import { z } from "zod";
import { NextResponse } from "next/server";
import { abort, createBody, handler } from "@/lib/handler";
import { getUserByEmail, verifyPassword, createSession, listTeamRolesForUser } from "@/lib/auth/store";
import { publicUser } from "@/lib/auth/public-user";
import { setSessionCookie } from "@/lib/auth/cookie";
import { assertPasswordAuth } from "@/lib/auth/auth-mode";

const getBody = createBody(z.object({ email: z.email(), password: z.string().min(1) }));

export const POST = handler(getBody, async function POST(_req, { email, password }) {
  assertPasswordAuth();
  const user = await getUserByEmail(email);
  if (!user || user.disabled || !verifyPassword(password, user.passwordHash)) abort.unprocessable("Invalid email or password");
  const { token, maxAgeSeconds } = await createSession(user.id, "password");
  const res = NextResponse.json({ user: publicUser(user, await listTeamRolesForUser(user.id)) });
  setSessionCookie(res, token, maxAgeSeconds);
  return res;
});
