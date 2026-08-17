import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Server Components have no built-in way to read the requested path, so this
// stamps it on a request header for (app)/layout.tsx to read via headers()
// and carry into the /login?redirect= it sends unauthenticated visitors to.
// No auth decisions happen here — that's (app)/layout.tsx's job.
export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("x-pathname", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image).*)"],
};
