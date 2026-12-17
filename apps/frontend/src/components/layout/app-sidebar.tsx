'use client';

import { useTranslations } from 'next-intl';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@ringee/frontend-shared/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar
} from '@ringee/frontend-shared/components/ui/sidebar';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@ringee/frontend-shared/components/ui/tooltip';
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@ringee/frontend-shared/components/ui/popover';
import { Button } from '@ringee/frontend-shared/components/ui/button';
import { UserAvatarProfile } from '@ringee/frontend-shared/components/user-avatar-profile';
import { navGroups } from '@ringee/frontend-shared/constants/data';
import type { NavItem } from '@ringee/frontend-shared/types';
import { useUser, useOrganization } from '@clerk/nextjs';
import {
  IconAddressBook,
  IconArrowsShuffle,
  IconChevronsDown,
  IconLogout,
  IconMail,
  IconPhoneCalling,
  IconShieldLock,
  IconTopologyStar3
} from '@tabler/icons-react';
import { useIsSuperAdmin } from '@/features/backoffice/lib/use-is-super-admin';
import { SidebarUpdates } from '@/features/offers/components/sidebar-updates';
import { useSettingsDialogStore } from '@/features/settings/store/settings-dialog.store';

import { SignOutButton } from '@clerk/nextjs';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import { Icons } from '@ringee/frontend-shared/components/icons';
import { OrgSwitcher } from '@ringee/frontend-shared/components/org-switcher';
import { useDialerStore } from '@/features/calls/store/dialer.store';
import { useUnreadCount } from '@/features/inbox/hooks/use-inbox';
import { useOrgRole } from '@ringee/frontend-shared/hooks/use-org-role';
import {
  isNavItemAvailable,
  useVoiceAgentModuleAccess
} from '@ringee/frontend-shared/hooks/use-voice-agent-access';
import { useApi } from '@ringee/frontend-shared/hooks/use.api';
import { cn } from '@ringee/frontend-shared/lib/utils';

/** Groups that require an active organization session */
const ORG_ONLY_GROUPS = [''];

/** Direct support contact shown at the bottom of the sidebar. */
const SUPPORT_EMAIL = 'edison@getringee.com';

/** Maps the English labels in the shared `navGroups` constant to translation keys. */
const GROUP_LABEL_KEYS: Record<string, string> = {
  General: 'groups.general',
  Communication: 'groups.communication',
  Outreach: 'groups.outreach',
  Settings: 'groups.settings'
};

const ITEM_TITLE_KEYS: Record<string, string> = {
  Dashboard: 'items.dashboard',
  Lists: 'items.lists',
  Contacts: 'items.contacts',
  Activities: 'items.activities',
  Meetings: 'items.meetings',
  Call: 'items.call',
  Inbox: 'items.inbox',
  Campaigns: 'items.campaigns',
  Callbacks: 'items.callbacks',
  DNC: 'items.dnc',
  'AI Agents': 'items.aiAgents',
  Overview: 'items.overview',
  Integrations: 'items.integrations'
};

function OutreachLockOverlay({ collapsed }: { collapsed: boolean }) {
  const api = useApi();
  const t = useTranslations('navigation.sidebar');
  const tUpgrade = useTranslations('organizations.upgrade');
  const [loading, setLoading] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [billingInterval, setBillingInterval] = React.useState<
    'month' | 'year'
  >('month');

  const handleUpgrade = async () => {
    setLoading(true);
    try {
      // Send the chosen cadence so the backend prices the subscription as
      // monthly ($20) or annual ($200). Omitting it defaulted to "month",
      // which is why an annual upgrade was still charged $20/mo.
      const res = await api.post<{ url: string }>(
        '/stripe/checkout/organization',
        { billingInterval }
      );
      if (res.url) window.location.href = res.url;
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  };

  // When sidebar is collapsed to icon mode, suppress the text overlay
  if (collapsed) return null;

  return (
    <div className='absolute inset-0 z-10 flex flex-col items-center justify-center backdrop-blur-[0.5px]'>
      <p className='text-foreground text-[11px] font-semibold'>
        {t('outreachLocked')}
      </p>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button className='mt-0.5 text-xs text-emerald-500 transition-colors hover:text-emerald-400 hover:underline'>
            {t('upgradeNow')}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align='center'
          sideOffset={8}
          className='border-border/50 bg-background w-[280px] rounded-xl border p-4 shadow-2xl'
        >
          <div className='space-y-4'>
            {/* Billing interval toggle */}
            <div className='border-border/50 bg-muted/50 inline-flex w-full rounded-lg border p-1'>
              <button
                type='button'
                onClick={() => setBillingInterval('month')}
                className={cn(
                  'flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  billingInterval === 'month'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {tUpgrade('billingMonthly')}
              </button>
              <button
                type='button'
                onClick={() => setBillingInterval('year')}
                className={cn(
                  'flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  billingInterval === 'year'
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {tUpgrade('billingAnnual')}
                <span className='rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400'>
                  {tUpgrade('annualSavings')}
                </span>
              </button>
            </div>

            {/* Pricing */}
            <div className='flex items-baseline gap-1'>
              <span className='text-foreground text-2xl font-bold'>
                {billingInterval === 'year' ? '$200' : '$20'}
              </span>
              <span className='text-muted-foreground text-xs'>
                {billingInterval === 'year'
                  ? tUpgrade('perYear')
                  : tUpgrade('perMonth')}
              </span>
            </div>

            <Button
              onClick={handleUpgrade}
              disabled={loading}
              size='sm'
              className='w-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 font-semibold text-white'
            >
              {loading ? t('redirecting') : tUpgrade('proceedToUpgrade')}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export default function AppSidebar({ useMock }: { useMock?: boolean }) {
  const pathname = usePathname();
  const dialer = useDialerStore();
  const inboxUnread = useUnreadCount();
  const tNav = useTranslations('navigation');
  const tRotation = useTranslations('numberRotation');
  const tCommon = useTranslations('common');
  const supportTitle = tNav('sidebar.support');
  const supportLabel = `${supportTitle} — ${SUPPORT_EMAIL}`;

  const { user } = useMock
    ? {
        user: {
          id: 'mock',
          imageUrl: '/edison.jpg',
          fullName: 'Edison J. Padilla',
          emailAddresses: [{ emailAddress: 'edisonjpp@gmail.com' }]
        }
      }
    : useUser();

  const router = useRouter();

  // Settings opens the dialog instead of navigating — Integrations, Recordings
  // & transcriptions and Desk phones are panes inside it now. The standalone
  // pages stay reachable for deep links and the command bar.
  const openSettings = useSettingsDialogStore((s) => s.openSettings);

  // Resolved by the API (single allowlist) rather than a copy of the list here.
  // The mock preview keeps showing the backoffice entry as it always did.
  const resolvedSuperAdmin = useIsSuperAdmin(!useMock);
  const isSuperAdmin = useMock ? true : resolvedSuperAdmin;

  const { canAccessAdminFeatures } = useMock
    ? { canAccessAdminFeatures: true }
    : useOrgRole();

  // Lock Outreach when there is no active organization session
  const { organization: activeOrg } = useMock
    ? { organization: { id: 'mock' } }
    : useOrganization();

  const hasActiveOrg = !!activeOrg;
  // A personal workspace may be granted AI Voice Agents (the pilot); the API
  // answers, never a client-side list. The mock preview asks nothing.
  const voiceAgentAccess = useVoiceAgentModuleAccess(!useMock);
  const { state: sidebarState, isMobile, setOpenMobile } = useSidebar();
  const isCollapsed = sidebarState === 'collapsed';
  const closeMobileSidebar = () => setOpenMobile(false);

  // On a phone the sidebar is a sheet over the page: a navigation from it (or
  // from anywhere else) closes it, or it stays on top of the page just opened.
  React.useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  const sidebarNavGroups = React.useMemo(
    () => navGroups.filter((group) => group.label !== 'Settings'),
    []
  );

  return (
    <Sidebar collapsible='icon'>
      <SidebarHeader>
        <div className='flex items-center gap-1'>
          <div className='min-w-0 flex-1'>
            <OrgSwitcher useMock={useMock} />
          </div>
          {/* The same control that opened the sheet closes it. Desktop keeps
              the rail and ⌘B. */}
          {isMobile ? <SidebarTrigger className='size-9 shrink-0' /> : null}
        </div>

        <SidebarMenuButton
          className='mt-4 cursor-pointer'
          onClick={() => dialer.setQuickDial(!dialer.quickDial)}
        >
          <IconPhoneCalling className='size-4' />
          <span>{tNav('sidebar.openQuickCall')}</span>
        </SidebarMenuButton>
      </SidebarHeader>

      <SidebarContent className='overflow-x-hidden group-data-[collapsible=icon]:overflow-y-auto'>
        {sidebarNavGroups.map((group) => {
          const isOrgOnly = ORG_ONLY_GROUPS.includes(group.label);
          const isLocked = isOrgOnly && !hasActiveOrg;
          const groupKey = GROUP_LABEL_KEYS[group.label];
          const groupLabel = groupKey ? tNav(groupKey) : group.label;

          return (
            <SidebarGroup key={group.label} className='relative'>
              {/* When collapsed + locked: show tooltip on the group label icon */}
              {isLocked && isCollapsed ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <SidebarGroupLabel>{groupLabel}</SidebarGroupLabel>
                  </TooltipTrigger>
                  <TooltipContent side='right' className='text-xs'>
                    <p className='font-semibold'>
                      {tNav('sidebar.outreachLocked')}
                    </p>
                    <p className='text-background/70 mt-0.5 text-[11px]'>
                      {tNav('sidebar.outreachLockedDescription')}
                    </p>
                  </TooltipContent>
                </Tooltip>
              ) : (
                <SidebarGroupLabel>{groupLabel}</SidebarGroupLabel>
              )}

              {!useMock && isLocked && (
                <OutreachLockOverlay collapsed={isCollapsed} />
              )}

              <SidebarMenu
                className={
                  isLocked
                    ? 'pointer-events-none opacity-50 blur-[0.5px] select-none'
                    : ''
                }
              >
                {group.items
                  .filter(
                    (item: NavItem) =>
                      !item.inUserMenu &&
                      (canAccessAdminFeatures || !item.adminOnly)
                  )
                  .map((item: NavItem) => {
                    // @ts-ignore
                    const Icon = item.icon ? Icons[item.icon] : Icons.logo;
                    const itemKey = ITEM_TITLE_KEYS[item.title];
                    const itemTitle = itemKey ? tNav(itemKey) : item.title;

                    // Organization-only modules stay discoverable from a
                    // personal workspace, but cannot be opened from here —
                    // unless the API grants this workspace that module (the
                    // AI Voice Agents personal pilot). The route layout and
                    // API enforce the same boundary.
                    if (
                      !isNavItemAvailable(item, {
                        hasOrg: hasActiveOrg,
                        voiceAgentAccess
                      })
                    ) {
                      return (
                        <SidebarMenuItem key={item.title}>
                          <Tooltip>
                            {/* span wrapper needed — disabled button swallows pointer events */}
                            <TooltipTrigger asChild>
                              <span className='block w-full'>
                                <SidebarMenuButton
                                  disabled
                                  className='w-full cursor-default opacity-50'
                                >
                                  {/* @ts-ignore */}
                                  <Icon />
                                  <span>{itemTitle}</span>
                                  <span className='bg-muted text-muted-foreground ml-auto rounded-full px-1.5 py-0.5 text-[9px] font-semibold tracking-wide uppercase'>
                                    {tCommon('beta')}
                                  </span>
                                </SidebarMenuButton>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side='right' className='max-w-52'>
                              <p className='text-xs font-semibold'>
                                {tNav('voiceAgentsTooltip.title')}
                              </p>
                              <p className='text-background/70 mt-0.5 text-[11px]'>
                                {tNav('voiceAgentsTooltip.description')}
                              </p>
                            </TooltipContent>
                          </Tooltip>
                        </SidebarMenuItem>
                      );
                    }

                    if (item.disabled) {
                      return (
                        <SidebarMenuItem key={item.title}>
                          <Tooltip>
                            {/* span wrapper needed — disabled button swallows pointer events */}
                            <TooltipTrigger asChild>
                              <span className='block w-full'>
                                <SidebarMenuButton
                                  disabled
                                  className='w-full cursor-default opacity-50'
                                >
                                  {/* @ts-ignore */}
                                  <Icon />
                                  <span>{itemTitle}</span>
                                  <span className='bg-muted text-muted-foreground ml-auto rounded-full px-1.5 py-0.5 text-[9px] font-semibold tracking-wide uppercase'>
                                    {tCommon('comingSoon')}
                                  </span>
                                </SidebarMenuButton>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side='right' className='max-w-52'>
                              <p className='text-xs font-semibold'>
                                {tNav('inboxTooltip.title')}
                              </p>
                              <p className='text-background/70 mt-0.5 text-[11px]'>
                                {tNav('inboxTooltip.description')}
                              </p>
                            </TooltipContent>
                          </Tooltip>
                        </SidebarMenuItem>
                      );
                    }

                    return (
                      <SidebarMenuItem key={item.title}>
                        <SidebarMenuButton
                          asChild
                          // Collapsed to icons the pill is clipped, so the
                          // tooltip is the only place the badge still shows.
                          tooltip={
                            item.badge === 'beta'
                              ? `${itemTitle} · ${tCommon('beta')}`
                              : itemTitle
                          }
                          isActive={pathname === item.url}
                        >
                          {/* @ts-ignore */}
                          <Link href={item.url} onClick={closeMobileSidebar}>
                            {/* @ts-ignore */}
                            <Icon />
                            <span>{itemTitle}</span>
                            {item.badge === 'beta' && (
                              <span className='ml-auto rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-emerald-500 uppercase'>
                                {tCommon('beta')}
                              </span>
                            )}
                            {item.title === 'Inbox' && inboxUnread > 0 && (
                              <span className='bg-primary text-primary-foreground ml-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold'>
                                {inboxUnread > 99 ? '99+' : inboxUnread}
                              </span>
                            )}
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    );
                  })}
              </SidebarMenu>
            </SidebarGroup>
          );
        })}
        {!useMock && user && (
          <SidebarUpdates
            key={`${user.id}:${activeOrg?.id ?? 'personal'}`}
            onNavigate={closeMobileSidebar}
          />
        )}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              size='lg'
              className='group-data-[collapsible=icon]:justify-center'
              tooltip={supportLabel}
            >
              <a href={`mailto:${SUPPORT_EMAIL}`} aria-label={supportLabel}>
                <IconMail aria-hidden='true' className='size-4' />
                <div className='grid min-w-0 flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden'>
                  <span className='truncate text-sm font-medium'>
                    {supportTitle}
                  </span>
                  <span className='text-muted-foreground truncate text-xs'>
                    {SUPPORT_EMAIL}
                  </span>
                </div>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>

          <SidebarSeparator className='my-1' />

          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size='lg'
                  className='data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground'
                >
                  {user && (
                    <UserAvatarProfile
                      className='h-8 w-8 rounded-lg'
                      showInfo
                      user={user}
                    />
                  )}
                  {/* @ts-ignore */}
                  <IconChevronsDown className='ml-auto size-4' />
                </SidebarMenuButton>
              </DropdownMenuTrigger>

              <DropdownMenuContent
                className='w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg'
                side='bottom'
                align='end'
                sideOffset={4}
              >
                <DropdownMenuLabel className='p-0 font-normal'>
                  <div className='px-1 py-1.5'>
                    {user && (
                      <UserAvatarProfile
                        className='h-8 w-8 rounded-lg'
                        showInfo
                        user={user}
                      />
                    )}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />

                {/* Always visible */}
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => router.push('/dashboard/profile')}
                  >
                    {/* @ts-ignore */}
                    <Icons.user className='mr-2 h-4 w-4' />
                    {tNav('userMenu.profile')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => router.push('/dashboard/contact')}
                  >
                    <IconAddressBook className='mr-2 h-4 w-4' />
                    {tNav('items.contacts')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => router.push('/dashboard/history')}
                  >
                    {/* @ts-ignore */}
                    <Icons.history className='mr-2 h-4 w-4' />
                    {tNav('userMenu.history')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => router.push('/dashboard/recordings')}
                  >
                    {/* @ts-ignore */}
                    <Icons.mic className='mr-2 h-4 w-4' />
                    {tNav('userMenu.recordings')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      // A dialog, not a route: the effect above never sees it.
                      closeMobileSidebar();
                      if (useMock) router.push('/dashboard/settings/overview');
                      else openSettings('general');
                    }}
                  >
                    {/* @ts-ignore */}
                    <Icons.settings className='mr-2 h-4 w-4' />
                    {tNav('groups.settings')}
                    <DropdownMenuShortcut>⇧⌘,</DropdownMenuShortcut>
                  </DropdownMenuItem>
                </DropdownMenuGroup>

                {/* Admin-only */}
                {canAccessAdminFeatures && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuItem
                        onClick={() => router.push('/dashboard/rate')}
                      >
                        {/* @ts-ignore */}
                        <Icons.star className='mr-2 h-4 w-4' />
                        {tNav('userMenu.rate')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => router.push('/dashboard/buy-number')}
                      >
                        {/* @ts-ignore */}
                        <Icons.phoneCall className='mr-2 h-4 w-4' />
                        {tNav('userMenu.buyNumber')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() =>
                          router.push('/dashboard/number-rotation')
                        }
                      >
                        <IconArrowsShuffle className='mr-2 h-4 w-4' />
                        {tRotation('header.label')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => router.push('/dashboard/billing')}
                      >
                        <Icons.billing className='mr-2 h-4 w-4' />
                        {tNav('userMenu.billing')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => router.push('/infra')}>
                        <IconTopologyStar3 className='mr-2 h-4 w-4' />
                        Ringee Infra
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </>
                )}

                {/* Super admin (backoffice) — gated by email allowlist */}
                {isSuperAdmin && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => router.push('/backoffice')}
                    >
                      <IconShieldLock className='mr-2 h-4 w-4' />
                      Backoffice
                    </DropdownMenuItem>
                  </>
                )}

                <DropdownMenuSeparator />
                <DropdownMenuItem>
                  {/* @ts-ignore */}
                  <IconLogout className='mr-2 h-4 w-4' />
                  <SignOutButton redirectUrl='/auth/sign-in' />
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
