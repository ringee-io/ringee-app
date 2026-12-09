// next-pwa ships its default runtime-caching rules as untyped CommonJS
// (`next-pwa/cache`); `next.config.ts` spreads them after its own rules.
declare module 'next-pwa/cache' {
  const runtimeCaching: NonNullable<
    import('next-pwa').PWAConfig['runtimeCaching']
  >;
  export default runtimeCaching;
}
