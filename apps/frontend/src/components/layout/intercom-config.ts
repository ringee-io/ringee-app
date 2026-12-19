export function getIntercomAppId(): string | undefined {
  const appId = process.env.NEXT_PUBLIC_INTERCOM_APP_ID;
  return appId && /^[a-z0-9]+$/i.test(appId) ? appId : undefined;
}
