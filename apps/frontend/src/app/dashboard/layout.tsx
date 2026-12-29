import KBar from '@ringee/frontend-shared/components/kbar';
import AppMainSidebar from '@/components/layout/app.main.sidebar';
import ClerkAppProvider from '@/components/layout/clerk-app-provider';
import { DashboardOfferBanner } from '@/components/layout/dashboard-offer-banner';
// import Header from '@/components/layout/header';
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger
} from '@ringee/frontend-shared/components/ui/sidebar';
import { DialerShortcutView } from '@/features/calls/components/dialer.shortcut.view';
import { VoiceAgentsRail } from '@/features/ai-voice-agents/automations/components/voice-agents-rail';
import { Assistant } from '@/features/assistant/components/assistant';
import { TOOLBAR_SLOT } from '@/features/assistant/lib/page';
import { OnboardingGuideWrapper } from '@/features/onboarding/components/onboarding-guide-wrapper';
import { AccountLockdownProvider } from '@/features/security';
import { CreditBalanceLoader } from '@/features/credit/components/credit-balance-loader';
import { cookies } from 'next/headers';
import { currentUser } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { needsPhoneVerification } from '@/features/auth/lib/phone-access.server';

export default async function DashboardLayout({
  children
}: {
  children: React.ReactNode;
}) {
  const user = await currentUser();

  if (user && (await needsPhoneVerification(user.phoneNumbers))) {
    redirect('/auth/sign-up/continue');
  }

  // Saved per person, not per browser, so nobody starts from what somebody
  // else left. On a first visit the sidebar is open and quick call is closed.
  const sidebarCookie = `sidebar_state_${user?.id}`;
  const quickDialCookie = `quick_dial_state_${user?.id}`;

  const cookieStore = await cookies();
  const defaultOpen = cookieStore.get(sidebarCookie)?.value !== 'false';
  const defaultDialerOpen = cookieStore.get(quickDialCookie)?.value === 'true';

  return (
    <ClerkAppProvider>
      {/* Single realtime socket for this device: hangs up and locks the UI the
          instant the backoffice bans the account. */}
      <AccountLockdownProvider>
        <KBar>
          <SidebarProvider defaultOpen={defaultOpen} cookieName={sidebarCookie}>
            <AppMainSidebar />
            {/* min-w-0: the page shrinks beside the voice agents strip
                instead of pushing it off screen. */}
            <SidebarInset className='min-w-0'>
              {/* The banner sits above the toolbar and reports its height to
                  PageContainer. */}
              <DashboardOfferBanner />
              {/* <Header /> */}
              {/* The toolbar and the gap below fit the 52px that PageContainer
                  reserves above its scroll area. */}
              <div className='flex h-12 shrink-0 items-center px-2'>
                <SidebarTrigger className='size-9 cursor-pointer' />
                {/* The assistant's button, on the pages that write below. */}
                <div id={TOOLBAR_SLOT} className='ml-auto pr-2' />
              </div>
              {/* The balance's first load, which the header's credit popover
                  used to do. Renders nothing. */}
              <CreditBalanceLoader />
              <div className='mt-1 flex flex-1 gap-4'>
                <div className='flex w-full min-w-0 flex-col'>
                  <div className='min-w-0 flex-1'>{children}</div>
                  {/* Centered on the page, not on the window: beside quick
                      call and the voice agents, never over them. */}
                  <Assistant />
                </div>
                <DialerShortcutView
                  defaultOpen={defaultDialerOpen}
                  cookieName={quickDialCookie}
                />
              </div>
            </SidebarInset>
            {/* "Trigger AI Voice Agents": full height beside the header and the
                page. Renders nothing unless the workspace is in the
                automations pilot (AGENT-018). */}
            <VoiceAgentsRail />
            <OnboardingGuideWrapper />
            {/* <SupportButton /> */}
          </SidebarProvider>
        </KBar>
      </AccountLockdownProvider>
    </ClerkAppProvider>
  );
}
