import * as Sentry from '@sentry/nextjs';

const sentryOptions: Sentry.NodeOptions | Sentry.EdgeOptions = {
  // Sentry DSN
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Enable Spotlight in development
  spotlight: process.env.NODE_ENV === 'development',

  // Adds request headers and IP for users, for more info visit
  sendDefaultPii: true,

  // Adjust this value in production, or use tracesSampler for greater control
  tracesSampleRate: 1,

  // Setting this option to true will print useful information to the console while you're setting up Sentry.
  debug: false
};

export async function register() {
  if (!process.env.NEXT_PUBLIC_SENTRY_DISABLED) {
    if (process.env.NEXT_RUNTIME === 'nodejs') {
      // Node.js Sentry configuration
      Sentry.init(sentryOptions);
    }

    if (process.env.NEXT_RUNTIME === 'edge') {
      // Edge Sentry configuration
      Sentry.init(sentryOptions);
    }
  }
}

/** A shared call's page (`/c/<token>`, CALL-017): its URL is its credential. */
const SHARED_CALL_PATH = /\/c\/[A-Za-z0-9_-]+/g;
const scrubSharedCall = (value: string) =>
  value.replace(SHARED_CALL_PATH, '/c/[token]');

/**
 * Server errors go to Sentry with the request's path and headers. On a
 * shared call's page those carry the token, so it is replaced by the route
 * template first; every other request is reported as it is.
 */
export const onRequestError: typeof Sentry.captureRequestError = (
  error,
  request,
  errorContext
) => {
  if (!request.path.startsWith('/c/')) {
    return Sentry.captureRequestError(error, request, errorContext);
  }
  const headers = Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [
      name,
      Array.isArray(value)
        ? value.map(scrubSharedCall)
        : typeof value === 'string'
          ? scrubSharedCall(value)
          : value
    ])
  );
  return Sentry.captureRequestError(
    error,
    { ...request, path: scrubSharedCall(request.path), headers },
    errorContext
  );
};
