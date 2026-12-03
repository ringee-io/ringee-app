import type { Metadata } from 'next';
import { N8nIntegrationPage } from '@/features/marketing/components/n8n-page';
import { N8N, N8N_METADATA } from '@/features/marketing/content/n8n';
import { buildMetadata } from '@/features/marketing/seo';
import { JsonLd } from '@/features/marketing/components/json-ld';
import { SITE_URL } from '@/features/marketing/site';

export const metadata: Metadata = buildMetadata({
  ...N8N_METADATA,
  path: '/integrations/n8n'
});

export default function N8nPage() {
  return (
    <>
      <N8nIntegrationPage />
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'SoftwareSourceCode',
          '@id': `${SITE_URL}/integrations/n8n#node`,
          name: N8N.packageName,
          description: N8N_METADATA.description,
          url: `${SITE_URL}/integrations/n8n`,
          codeRepository: N8N.repositoryUrl,
          downloadUrl: N8N.npmUrl,
          version: N8N.packageVersion,
          programmingLanguage: 'TypeScript',
          runtimePlatform: ['n8n Cloud', 'Compatible self-hosted n8n'],
          license: 'https://opensource.org/license/mit',
          isPartOf: { '@id': `${SITE_URL}/#software` },
          publisher: { '@id': `${SITE_URL}/#organization` }
        }}
      />
    </>
  );
}
