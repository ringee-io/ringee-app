'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowRight,
  Cable,
  ChevronDown,
  Globe,
  List,
  Menu,
  Phone,
  PlayCircle,
  X
} from 'lucide-react';
import { AskAi } from '../components/ask-ai';
import { CONTACT_PHONE, DOCS_URL, SIGN_IN_URL, SOURCE_LICENSE } from '../site';
import { cx, LANDING_REQUEST_URL } from './copy';
import { RingeeLogo } from './logo';
import { LandingLink } from './navigate';
import { useShell } from './shell';
import s from './landing.module.css';

type MenuName = 'product' | 'resources';

const BAR = 72;

function Item({
  href,
  title,
  note,
  icon
}: {
  href: string;
  title: string;
  note: string;
  icon?: ReactNode;
}) {
  return (
    <LandingLink className={s.mi} href={href}>
      {icon && <span className={s.tl}>{icon}</span>}
      <span>
        <b>{title}</b>
        <small>{note}</small>
      </span>
    </LandingLink>
  );
}

/**
 * Sticky header. "Request access" joins it once the opening's button has gone
 * past the top, and leaves while any other access button is on screen.
 *
 * On an interior page, `home` is the home's path: the logo and the
 * section links lead back to it. The request page itself goes without the
 * button (`request={false}`).
 */
export function Header({
  home = '',
  request = true,
  pageLinks = false
}: {
  home?: string;
  request?: boolean;
  pageLinks?: boolean;
}) {
  const t = useTranslations('nav');
  const { openDemo } = useShell();
  const bar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<MenuName | null>(null);
  const [mobile, setMobile] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [cta, setCta] = useState(false);

  useEffect(() => {
    const page = bar.current?.parentElement;
    if (!page) return;
    const update = () => {
      const hero = page.querySelector('[data-hero-cta]');
      const past = !hero || hero.getBoundingClientRect().bottom < BAR;
      const height = window.innerHeight;
      const anyIn = Array.from(page.querySelectorAll('[data-access]')).some(
        (button) => {
          const box = button.getBoundingClientRect();
          return box.bottom > BAR && box.top < height;
        }
      );
      setCta(past && !anyIn);
      setScrolled(window.scrollY > 4);
    };
    let ticking = false;
    const schedule = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        update();
      });
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      const target = event.target as Element | null;
      // The Ask AI menu opens in a layer of its own, outside the header.
      if (target?.closest('[data-radix-popper-content-wrapper]')) return;
      if (!target?.closest(`.${s.mn}`)) setOpen(null);
      if (!bar.current?.contains(target)) setMobile(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  // Escape closes the open menu first, then the mobile navigation, and gives
  // focus back to the control that opened it. An Escape a nested menu already
  // handled (Ask the AI, a Radix layer) closes only that menu.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (open) {
        setOpen(null);
        bar.current
          ?.querySelector<HTMLButtonElement>(`[aria-controls='menu-${open}']`)
          ?.focus();
      } else if (mobile) {
        setMobile(false);
        toggle.current?.focus();
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, mobile]);

  function menu(name: MenuName, label: string, panel: ReactNode) {
    const isOpen = open === name;
    return (
      <div className={cx(s.mn, isOpen && s.open)}>
        <button
          type='button'
          className={s.nv}
          aria-expanded={isOpen}
          aria-controls={`menu-${name}`}
          onClick={() => setOpen(isOpen ? null : name)}
        >
          {label} <ChevronDown className={s.ic} aria-hidden />
        </button>
        <div id={`menu-${name}`} className={s.mnP}>
          {panel}
        </div>
      </div>
    );
  }

  return (
    <header
      ref={bar}
      className={cx(s.hd, scrolled && s.scrolled, cta && s.ctaOn)}
    >
      <div className={cx(s.w, s.hdIn)}>
        <div className={s.hdL}>
          <LandingLink
            href={home || '#top'}
            className={s.logo}
            aria-label={t('home')}
          >
            <RingeeLogo />
          </LandingLink>
        </div>
        <nav
          id='landing-nav'
          className={s.nav}
          aria-label={t('main')}
          data-open={mobile}
          onClick={(event) => {
            if (!(event.target as Element).closest('a')) return;
            setOpen(null);
            setMobile(false);
          }}
        >
          {request && (
            <LandingLink
              className={cx(s.btn, s.sm, s.navCta)}
              href={LANDING_REQUEST_URL}
            >
              {t('request')} <ArrowRight className={s.ic} aria-hidden />
            </LandingLink>
          )}
          {menu(
            'product',
            t('product'),
            <>
              <div>
                <p className={s.mnH}>{t('startHere')}</p>
                <button
                  type='button'
                  className={s.mi}
                  onClick={() => {
                    setOpen(null);
                    setMobile(false);
                    openDemo();
                  }}
                >
                  <span className={s.tl}>
                    <PlayCircle className={s.ic} aria-hidden />
                  </span>
                  <span>
                    <b>{t('watchDemo')}</b>
                    <small>{t('watchDemoNote')}</small>
                  </span>
                </button>
                <Item
                  href='/sales-dialer'
                  title={t('dialer')}
                  note={t('dialerNote')}
                  icon={<Phone className={s.ic} aria-hidden />}
                />
                <Item
                  href='/features/campaigns'
                  title={t('campaigns')}
                  note={t('campaignsNote')}
                  icon={<List className={s.ic} aria-hidden />}
                />
                <Item
                  href='/phone-numbers'
                  title={t('numbers')}
                  note={t('numbersNote')}
                  icon={<Globe className={s.ic} aria-hidden />}
                />
                <Item
                  href='/byoc'
                  title={t('byoc')}
                  note={t('byocNote')}
                  icon={<Cable className={s.ic} aria-hidden />}
                />
              </div>
              <div>
                <p className={s.mnH}>{t('allOf')}</p>
                <Item
                  href='/ai-voice-agents'
                  title={t('agents')}
                  note={t('agentsNote')}
                />
                <Item
                  href='/integrations'
                  title={t('integrations')}
                  note={t('integrationsNote')}
                />
                <Item
                  href='/integrations/mcp'
                  title={t('withAi')}
                  note={t('withAiNote')}
                />
                <Item
                  href='/use-cases'
                  title={t('useCases')}
                  note={t('useCasesNote')}
                />
                <Item
                  href='/features'
                  title={t('features')}
                  note={t('featuresNote')}
                />
              </div>
            </>
          )}
          <LandingLink
            className={s.nv}
            href={pageLinks ? '/ai-voice-agents' : `${home}#ai-voice-agents`}
          >
            {t('voiceAgents')}
          </LandingLink>
          <LandingLink
            className={s.nv}
            href={pageLinks ? '/integrations' : `${home}#integrations`}
          >
            {t('integrations')}
          </LandingLink>
          <LandingLink
            className={s.nv}
            href={pageLinks ? '/pricing' : `${home}#team-pricing`}
          >
            {t('pricing')}
          </LandingLink>
          {menu(
            'resources',
            t('resources'),
            <>
              <div>
                <p className={s.mnH}>{t('help')}</p>
                <Item
                  href='/support'
                  title={t('support')}
                  note={t('supportNote')}
                />
                <Item
                  href={`tel:${CONTACT_PHONE.e164}`}
                  title={t('call')}
                  note={t('callNote', { phone: CONTACT_PHONE.display })}
                />
                <AskAi
                  trigger={{
                    className: s.mi,
                    children: (
                      <span>
                        <b>{t('ask')}</b>
                        <small>{t('askNote')}</small>
                      </span>
                    )
                  }}
                />
              </div>
              <div>
                <p className={s.mnH}>{t('developers')}</p>
                <Item href={DOCS_URL} title={t('docs')} note={t('docsNote')} />
                <Item
                  href='/dialer-sdk'
                  title={t('dialerSdk')}
                  note={t('dialerSdkNote')}
                />
                <Item
                  href='/open-source'
                  title={t('openSource')}
                  note={t('openSourceNote', { license: SOURCE_LICENSE.name })}
                />
                <Item
                  href='/self-hosted'
                  title={t('selfHosted')}
                  note={t('selfHostedNote')}
                />
                <Item
                  href='/machine'
                  title={t('machine')}
                  note={t('machineNote')}
                />
              </div>
            </>
          )}
        </nav>
        <div className={s.hdR}>
          {request && (
            <LandingLink
              className={cx(s.btn, s.sm, s.hdCta)}
              href={LANDING_REQUEST_URL}
            >
              {t('request')} <ArrowRight className={s.ic} aria-hidden />
            </LandingLink>
          )}
          <a className={s.login} href={SIGN_IN_URL}>
            {t('login')}
          </a>
          <button
            ref={toggle}
            type='button'
            className={s.menuBtn}
            aria-controls='landing-nav'
            aria-expanded={mobile}
            aria-label={t(mobile ? 'closeMenu' : 'openMenu')}
            onClick={() => setMobile(!mobile)}
          >
            {mobile ? (
              <X className={s.ic} aria-hidden />
            ) : (
              <Menu className={s.ic} aria-hidden />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
