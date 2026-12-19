import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';
import { isLandingPath } from '@/features/marketing/landing-v2/paths';

const isProtectedRoute = createRouteMatcher([
  '/dashboard(.*)',
  '/backoffice(.*)',
  '/infra(.*)',
  // `ringee login` sends the user here to approve a terminal.
  '/cli(.*)'
]);

export default clerkMiddleware(async (auth, req: NextRequest) => {
  if (isProtectedRoute(req)) await auth.protect();

  const headers = new Headers(req.headers);
  headers.delete('x-ringee-locale');
  headers.delete('x-ringee-shared-call');
  if (
    req.nextUrl.pathname === '/es' ||
    req.nextUrl.pathname.startsWith('/es/')
  ) {
    headers.set('x-ringee-locale', 'es');
  } else if (isLandingPath(req.nextUrl.pathname)) {
    headers.set('x-ringee-locale', 'en');
  }
  // A shared call's URL is its credential (CALL-017): the root layout leaves
  // the third-party analytics off these pages, so the token never reaches them.
  if (req.nextUrl.pathname.startsWith('/c/')) {
    headers.set('x-ringee-shared-call', '1');
  }
  return NextResponse.next({ request: { headers } });
});
export const config = {
  matcher: [
    // Skip Next.js internals and all static files, unless found in search params
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp4|webm)).*)',
    // Always run for API routes
    '/(api|trpc)(.*)'
  ]
};
