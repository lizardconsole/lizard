import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { currentUser, SESSION_COOKIE } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { publicUser } from "@/lib/auth/public-user";
import { updateUser, verifyPassword, listTeamRolesForUser, getUserPasswordHash, type UpdateUserFields } from "@/lib/auth/store";
import { clearSessionCookie } from "@/lib/auth/cookie";
import { assertCanChangeOwnPassword } from "@/lib/auth/auth-mode";
import { fail, ok } from "@/lib/api";

export async function GET() {
  const user = await currentUser();
  if (!user) {
    const res = NextResponse.json({ user: null }, { status: 200 });
    if ((await cookies()).has(SESSION_COOKIE)) clearSessionCookie(res);
    return res;
  }
  return NextResponse.json({ user: publicUser(user, await listTeamRolesForUser(user.id)) });
}

export async function PATCH(req: Request) {
  try {
    const user = await permission();
    const body = await req.json();
    const fields: UpdateUserFields = { name: undefined, disabled: undefined, password: undefined };

    if ("name" in body) {
      fields.name = body.name?.trim() || null;
    }

    if (body.newPassword) {
      assertCanChangeOwnPassword(user);
      if (!body.currentPassword) throw new Error("Current password is required to set a new password");
      if (body.newPassword.length < 8) throw new Error("New password must be at least 8 characters");
      const hash = await getUserPasswordHash(user.id);
      if (!hash || !verifyPassword(body.currentPassword, hash)) throw new Error("Current password is incorrect");
      fields.password = body.newPassword;
    }

    const updated = await updateUser(user.id, fields);
    return ok({ user: updated ? publicUser(updated, await listTeamRolesForUser(updated.id)) : null });
  } catch (e) {
    return fail(e);
  }
}
