import { IconBrandGithub } from '@tabler/icons-react';
import type { MarketingLocale } from '../locale';
import {
  CHROME_EXTENSION_URL,
  DOCS_URL,
  GITHUB_URL,
  ROADMAP_URL
} from '../site';
import { cx } from './copy';
import { landingText } from './copy.server';
import { LandingLink } from './navigate';
import s from './landing.module.css';

/** Six columns, then the legal strip. */
export async function SiteFooter({ locale }: { locale?: MarketingLocale }) {
  const t = await landingText(locale);
  const year = new Date().getFullYear();
  const columns: Array<{ title: string; links: Array<[string, string]> }> = [
    {
      title: t('footer.product'),
      links: [
        [t('footer.voiceAgents'), '/ai-voice-agents'],
        [t('footer.dialer'), '/sales-dialer'],
        [t('footer.campaigns'), '/features/campaigns'],
        [t('footer.numbers'), '/phone-numbers'],
        [t('nav.byoc'), '/byoc'],
        [t('footer.recording'), '/features/call-recording'],
        [t('footer.features'), '/features']
      ]
    },
    {
      title: t('footer.integrations'),
      links: [
        ['HubSpot', '/integrations/hubspot'],
        ['Attio', '/integrations/attio'],
        ['Google Calendar', '/integrations/google-calendar'],
        ['Odoo', '/integrations/odoo'],
        ['n8n', '/integrations/n8n'],
        [t('footer.assistants'), '/integrations/mcp'],
        [t('footer.allIntegrations'), '/integrations']
      ]
    },
    {
      title: t('footer.useCases'),
      links: [
        [t('footer.sdr'), '/use-cases/sdr-teams'],
        [t('footer.agencies'), '/use-cases/agencies'],
        [t('footer.freelancers'), '/use-cases/freelancers'],
        [t('footer.startups'), '/use-cases/startups'],
        [t('footer.recruiters'), '/use-cases/recruiters']
      ]
    },
    {
      title: t('footer.resources'),
      links: [
        [t('footer.docs'), DOCS_URL],
        [t('nav.dialerSdk'), '/dialer-sdk'],
        [t('footer.guides'), '/guides'],
        [t('footer.pricingGuides'), '/pricing-guides'],
        [t('footer.roadmap'), ROADMAP_URL],
        [t('footer.extension'), CHROME_EXTENSION_URL],
        [t('footer.apps'), '/apps']
      ]
    },
    {
      title: t('footer.comparisons'),
      links: [
        [t('footer.vsAircall'), '/compare/aircall'],
        [t('footer.vsRingover'), '/compare/ringover'],
        [t('footer.vsJustCall'), '/compare/justcall'],
        [t('footer.allComparisons'), '/alternatives']
      ]
    },
    {
      title: t('footer.company'),
      links: [
        [t('footer.about'), '/about'],
        [t('footer.reviews'), '/wall-of-love'],
        [t('footer.security'), '/security'],
        [t('footer.openSource'), '/open-source'],
        [t('nav.selfHosted'), '/self-hosted'],
        [t('footer.support'), '/support']
      ]
    }
  ];

  return (
    <footer className={s.ft} id='footer'>
      <div className={s.w}>
        <div className={s.ftG}>
          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title} data-rv=''>
              <h3>{column.title}</h3>
              {column.links.map(([label, href]) => (
                <LandingLink key={href} href={href}>
                  {label}
                </LandingLink>
              ))}
            </nav>
          ))}
        </div>
        <div className={cx(s.ftB, s.rx)} data-rv=''>
          <span>{t('footer.copyright', { year })}</span>
          <nav aria-label={t('footer.legal')}>
            <LandingLink href='/privacy'>{t('footer.privacy')}</LandingLink>
            <LandingLink href='/terms'>{t('footer.terms')}</LandingLink>
            <LandingLink href='/security'>{t('footer.security')}</LandingLink>
            <LandingLink href='/support'>{t('footer.support')}</LandingLink>
          </nav>
          <nav aria-label={t('footer.social')}>
            <a href={GITHUB_URL} target='_blank' rel='noopener noreferrer'>
              <IconBrandGithub className={s.ic} aria-hidden />
              GitHub
            </a>
            <a
              href='https://x.com/ringeeio'
              target='_blank'
              rel='noopener noreferrer'
            >
              X
            </a>
            <a
              href='https://www.reddit.com/r/ringee/'
              target='_blank'
              rel='noopener noreferrer'
            >
              Reddit
            </a>
          </nav>
        </div>
      </div>
    </footer>
  );
}
