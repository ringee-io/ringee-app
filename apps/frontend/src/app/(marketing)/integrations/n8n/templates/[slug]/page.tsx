import { notFound } from 'next/navigation';
import { COMMERCIAL_N8N_TEMPLATES } from '@/features/marketing/content/n8n-commercial';
import { CommercialN8nTemplatePage } from '@/features/marketing/components/n8n-commercial';
import { buildMetadata } from '@/features/marketing/seo';

export const dynamicParams = false;
export function generateStaticParams() {
  return COMMERCIAL_N8N_TEMPLATES.map(({ slug }) => ({ slug }));
}
export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const template = COMMERCIAL_N8N_TEMPLATES.find((item) => item.slug === slug);
  if (!template) return {};
  return buildMetadata({
    title: template.seoTitle,
    description: template.description,
    path: '/integrations/n8n/templates/' + template.slug
  });
}
export default async function TemplatePage({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const template = COMMERCIAL_N8N_TEMPLATES.find((item) => item.slug === slug);
  if (!template) notFound();
  return <CommercialN8nTemplatePage template={template} />;
}
