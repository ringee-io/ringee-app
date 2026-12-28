import { redirect } from 'next/navigation';

export function GET() {
  redirect('/dashboard/settings/integrations?install=pipedrive');
}
