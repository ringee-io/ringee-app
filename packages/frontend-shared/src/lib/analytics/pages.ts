/**
 * Which pages the product analytics covers. Apart from the SDK's module on
 * purpose: the root layout asks before it loads it.
 */

/**
 * Shared calls, whose URL is their credential (CALL-017), and what only
 * Ringee's staff opens: nobody's use of the product.
 */
const UNMEASURED = /^\/(?:c|backoffice|infra|zz-[^/]*)(?:\/|$)/;

/** The dashboard: every view of it happens in somebody's workspace. */
const IN_WORKSPACE = /^\/dashboard(?:\/|$)/;

export function isMeasuredPage(pathname: string): boolean {
  return !UNMEASURED.test(pathname);
}

export function isWorkspacePage(pathname: string): boolean {
  return IN_WORKSPACE.test(pathname);
}
