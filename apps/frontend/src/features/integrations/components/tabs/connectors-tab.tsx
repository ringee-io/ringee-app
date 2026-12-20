'use client';

import {
  Alert,
  AlertDescription,
  AlertTitle
} from '@ringee/frontend-shared/components/ui/alert';
import { Badge } from '@ringee/frontend-shared/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@ringee/frontend-shared/components/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '@ringee/frontend-shared/components/ui/collapsible';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { Input } from '@ringee/frontend-shared/components/ui/input';
import { Label } from '@ringee/frontend-shared/components/ui/label';
import { Skeleton } from '@ringee/frontend-shared/components/ui/skeleton';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import {
  AlertCircle,
  Bot,
  Building2,
  ChevronRight,
  ExternalLink,
  ShieldAlert,
  Terminal,
  User as UserIcon
} from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ApiKeysSection,
  CodeBlock,
  CopyButton
} from '@/features/agent-access/components/api-keys-section';

type ConnectionMode = 'organization' | 'freelancer';

interface ConnectionInfo {
  mode: ConnectionMode;
  userId: string;
  organizationId: string | null;
  /**
   * The old id-based capability URL, while the server still answers it;
   * `null` once it was retired.
   */
  url: string | null;
  /** Streamable HTTP accepts OAuth and API keys. */
  endpoint?: string;
  oauthOffered?: boolean;
}

export function ConnectorsTab() {
  const t = useTranslations('integrations.connectors');
  const api = useApi();
  const [info, setInfo] = useState<ConnectionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInfo(await api.get<ConnectionInfo>('/mcp/connection-info'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('mcp.loadError'));
    } finally {
      setLoading(false);
    }
  }, [api, t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className='flex flex-col gap-6'>
      <header className='flex flex-col gap-1'>
        <h2 className='text-muted-foreground text-sm font-semibold tracking-wide uppercase'>
          {t('title')}
        </h2>
        <p className='text-muted-foreground max-w-2xl text-xs'>
          {t('description')}
        </p>
      </header>

      <McpCard info={info} loading={loading} error={error} />
      <CliCard />
      {info && <LegacyUrl info={info} />}
    </div>
  );
}

function McpCard({
  info,
  loading,
  error
}: {
  info: ConnectionInfo | null;
  loading: boolean;
  error: string | null;
}) {
  const t = useTranslations('integrations.connectors');
  const endpointId = useId();
  const [apiKeysOpen, setApiKeysOpen] = useState<boolean>();
  const endpoint = info?.endpoint ?? null;
  // Older API responses did not report availability and already showed OAuth guidance.
  const oauthOffered = info?.oauthOffered !== false;

  return (
    <Card>
      <CardHeader>
        <div className='flex items-start gap-3'>
          <div className='bg-primary/10 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg'>
            <Bot className='text-primary h-5 w-5' />
          </div>
          <div className='flex flex-col gap-1'>
            <CardTitle className='text-base'>{t('mcp.title')}</CardTitle>
            <CardDescription className='max-w-xl'>
              {t('mcp.description')}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className='flex flex-col gap-6'>
        {loading ? (
          <Skeleton className='h-9 w-full' />
        ) : error ? (
          <Alert variant='destructive'>
            <AlertCircle className='h-4 w-4' />
            <AlertTitle>{t('mcp.loadError')}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : endpoint ? (
          <div className='flex min-w-0 flex-col gap-4'>
            {oauthOffered && (
              <div className='flex flex-col gap-1'>
                <div className='flex flex-wrap items-center gap-2'>
                  <h3 className='text-sm font-semibold'>
                    {t('mcp.oauth.title')}
                  </h3>
                  <Badge variant='secondary'>
                    {t('mcp.oauth.recommended')}
                  </Badge>
                </div>
                <p className='text-muted-foreground text-xs'>
                  {t('mcp.oauth.description')}
                </p>
              </div>
            )}
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor={endpointId} className='text-xs'>
                {t('mcp.endpointLabel')}
              </Label>
              <div className='flex items-center gap-2'>
                <Input
                  id={endpointId}
                  readOnly
                  value={endpoint}
                  onFocus={(e) => e.currentTarget.select()}
                  className='min-w-0 font-mono text-xs'
                />
                <CopyButton value={endpoint} label={t('mcp.copyEndpoint')} />
              </div>
            </div>
            {oauthOffered && <OAuthSetup endpoint={endpoint} />}
          </div>
        ) : null}

        <Collapsible
          open={apiKeysOpen ?? !oauthOffered}
          onOpenChange={setApiKeysOpen}
          className='border-t pt-4'
        >
          <CollapsibleTrigger className='group hover:bg-muted flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium'>
            <ChevronRight
              aria-hidden='true'
              className='text-muted-foreground size-4 transition-transform group-data-[state=open]:rotate-90'
            />
            {t('apiKeys.title')}
          </CollapsibleTrigger>
          <CollapsibleContent
            forceMount
            className='mt-3 flex flex-col gap-3 data-[state=closed]:hidden'
          >
            <ApiKeysSection endpoint={endpoint} />
            {endpoint && (
              <p className='text-muted-foreground text-xs'>
                {t.rich('mcp.endpointHint', {
                  code: (chunks) => (
                    <code className='bg-muted rounded px-1 font-mono'>
                      {chunks}
                    </code>
                  )
                })}
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}

function OAuthSetup({ endpoint }: { endpoint: string }) {
  const t = useTranslations('integrations.connectors.mcp.oauth');

  return (
    <div className='grid gap-4 sm:grid-cols-2'>
      <div className='flex flex-col gap-1'>
        <h4 className='text-sm font-medium'>
          <a
            href='https://claude.ai/customize/connectors'
            target='_blank'
            rel='noopener noreferrer'
            className='text-primary inline-flex items-center gap-1 underline-offset-4 hover:underline'
          >
            Claude <ExternalLink className='size-3' aria-hidden='true' />
          </a>
        </h4>
        <p className='text-muted-foreground text-xs'>{t('claude')}</p>
      </div>
      <div className='flex flex-col gap-1'>
        <h4 className='text-sm font-medium'>ChatGPT</h4>
        <p className='text-muted-foreground text-xs'>{t('chatgpt')}</p>
      </div>
      <div className='flex min-w-0 flex-col gap-1.5 sm:col-span-2'>
        <h4 className='text-sm font-medium'>Claude Code</h4>
        <CodeBlock
          code={`claude mcp add --transport http ringee ${endpoint}`}
        />
        <p className='text-muted-foreground text-xs'>
          {t.rich('claudeCode', {
            code: (chunks) => (
              <code className='bg-muted rounded px-1 font-mono'>{chunks}</code>
            )
          })}
        </p>
      </div>
    </div>
  );
}

function CliCard() {
  const t = useTranslations('integrations.connectors.cli');
  return (
    <Card>
      <CardHeader>
        <div className='flex items-start gap-3'>
          <div className='bg-primary/10 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg'>
            <Terminal className='text-primary h-5 w-5' />
          </div>
          <div className='flex flex-col gap-1'>
            <CardTitle className='text-base'>{t('title')}</CardTitle>
            <CardDescription className='max-w-xl'>
              {t.rich('description', {
                code: (chunks) => (
                  <code className='bg-muted rounded px-1 font-mono'>
                    {chunks}
                  </code>
                )
              })}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-2'>
        <CodeBlock code={'npm i -g ringee\nringee login'} />
        <p className='text-muted-foreground text-xs'>{t('hint')}</p>
      </CardContent>
    </Card>
  );
}

interface ConnectorUrl {
  url: string;
  streamableUrl: string;
  prefix: string;
}

function LegacyUrl({ info }: { info: ConnectionInfo }) {
  const t = useTranslations('integrations.connectors.legacy');
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<ConnectorUrl | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  // A URL carrying a fresh API key: a secret the user can revoke, unlike the
  // old one built from their ids. The key is shown once, so the URL is too.
  const create = async () => {
    setCreating(true);
    setCreateError(null);
    try {
      setCreated(await api.post<ConnectorUrl>('/mcp/connector-url', {}));
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : t('createError'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className='text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-xs font-medium'>
        <ChevronRight
          className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`}
        />
        {t('toggle')}
      </CollapsibleTrigger>
      <CollapsibleContent className='mt-3 flex flex-col gap-3 rounded-lg border p-4'>
        <p className='text-muted-foreground text-xs'>{t('description')}</p>
        {created ? (
          <div className='flex flex-col gap-1.5'>
            <div className='flex items-center gap-2'>
              <Input
                readOnly
                value={created.url}
                onFocus={(e) => e.currentTarget.select()}
                className='font-mono text-xs'
              />
              <CopyButton value={created.url} />
            </div>
            <p className='text-muted-foreground text-xs'>
              {t('createdHint', { prefix: created.prefix })}
            </p>
          </div>
        ) : (
          <div className='flex flex-col gap-1.5'>
            <Button
              size='sm'
              variant='outline'
              className='self-start'
              onClick={() => void create()}
              disabled={creating}
            >
              {creating ? t('creating') : t('create')}
            </Button>
            {createError && (
              <p className='text-destructive text-xs'>{createError}</p>
            )}
          </div>
        )}
        <Alert>
          <ShieldAlert className='h-4 w-4' />
          <AlertTitle className='text-sm'>{t('warningTitle')}</AlertTitle>
          <AlertDescription className='text-xs'>
            {t('warningDescription')}
          </AlertDescription>
        </Alert>
        {info.url && (
          <div className='flex flex-col gap-1.5 border-t pt-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <ModeBadge mode={info.mode} />
              <span className='text-muted-foreground text-xs'>
                {t('oldUrlLabel')}
              </span>
            </div>
            <div className='flex items-center gap-2'>
              <Input
                readOnly
                value={info.url}
                onFocus={(e) => e.currentTarget.select()}
                className='font-mono text-xs'
              />
              <CopyButton value={info.url} />
            </div>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

function ModeBadge({ mode }: { mode: ConnectionMode }) {
  const t = useTranslations('integrations.connectors.legacy');
  if (mode === 'organization') {
    return (
      <Badge variant='default' className='gap-1.5'>
        <Building2 className='h-3 w-3' /> {t('modeOrganization')}
      </Badge>
    );
  }
  return (
    <Badge variant='outline' className='gap-1.5'>
      <UserIcon className='h-3 w-3' /> {t('modeFreelancer')}
    </Badge>
  );
}
