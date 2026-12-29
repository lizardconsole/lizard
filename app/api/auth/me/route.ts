import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { currentUser, SESSION_COOKIE } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { publicUser } from "@/lib/auth/public-user";
import { updateUser, verifyPassword, listTeamRolesForUser, getUserPasswordHash, type UpdateUserFields } from "@/lib/auth/store";
import { clearSessionCookie } from "@/lib/auth/cookie";
import { assertCanChangeOwnPassword } from "@/lib/auth/auth-mode";
import { z } from "zod";
import { abort, createBody, handler } from "@/lib/handler";

export async function GET() {
  const user = await currentUser();
  if (!user) {
    const res = NextResponse.json({ user: null }, { status: 200 });
    if ((await cookies()).has(SESSION_COOKIE)) clearSessionCookie(res);
    return res;
  }
  return NextResponse.json({ user: publicUser(user, await listTeamRolesForUser(user.id)) });
}

const patchBody = createBody(
  z.object({
    name: z.string().nullable().optional(),
    currentPassword: z.string().optional(),
    newPassword: z.string().optional(),
  }),
);

export const PATCH = handler(patchBody, async function PATCH(_req, { name, currentPassword, newPassword }) {
  const user = await permission("session");
  const fields: UpdateUserFields = { name: undefined, disabled: undefined, password: undefined };

  if (name !== undefined) fields.name = name?.trim() || null;

  if (newPassword) {
    assertCanChangeOwnPassword(user);
    if (!currentPassword) abort.unprocessable("Current password is required to set a new password");
    if (newPassword.length < 8) abort.unprocessable("New password must be at least 8 characters");
    const hash = await getUserPasswordHash(user.id);
    if (!hash || !verifyPassword(currentPassword, hash)) abort.unprocessable("Current password is incorrect");
    fields.password = newPassword;
  }

  const updated = await updateUser(user.id, fields);
  return { user: updated ? publicUser(updated, await listTeamRolesForUser(updated.id)) : null };
});
