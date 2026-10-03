import { z } from "zod";
import { NextResponse } from "next/server";
import { fail } from "@/lib/api";
import { userCount, createUser, createSession } from "@/lib/auth/store";
import { publicUser } from "@/lib/auth/public-user";
import { setSessionCookie } from "@/lib/auth/cookie";

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "password must be at least 8 characters"),
  name: z.string().optional(),
});

export async function GET() {
  return NextResponse.json({ needsSetup: (await userCount()) === 0 });
}

export async function POST(req: Request) {
  try {
    if ((await userCount()) > 0) return fail(new Error("Setup already completed"));
    const body = schema.parse(await req.json());
    const user = await createUser({ email: body.email, password: body.password, name: body.name ?? null, role: "admin" });
    const { token } = await createSession(user.id);
    const res = NextResponse.json({ user: publicUser(user) }, { status: 201 });
    setSessionCookie(res, token);
    return res;
  } catch (e) {
    return fail(e);
  }
}
