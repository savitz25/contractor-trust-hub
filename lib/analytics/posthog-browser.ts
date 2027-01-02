'use client';

import type { CaptureResult, PostHog } from 'posthog-js';
import {
  analyticsEnvironment,
  currentExclusionPath,
  isPosthogExcludedPath,
  posthogHonorsPrivacySignals,
  posthogHost,
  posthogProjectToken,
  shouldEnablePosthog,
} from './environment';
import { ANALYTICS_AUTOCAPTURE_ELEMENT_ALLOWLIST, ANALYTICS_HUB, ANALYTICS_SESSION_REPLAY } from './hub-config';
import { createPosthogClientGate } from './posthog-gate';
import {
  installAnalyticsTransportGuard,
  isReplayEvent,
  maskReplayDomAttribute,
  sanitizeCaptureResult,
  sanitizeCapturedNetworkRequest,
  suppressExceptionCapture,
} from './privacy';
import { clearPosthogBrowserStorage, subscribeAnalyticsOptOut } from './privacy-choices';

function maskReplayText(text: string): string {
  return '*'.repeat(text.length);
}

/**
 * No consent popup and no survey popup. Page views are sent on App Router
 * pathname changes, so capture_pageview stays false. Campaign parameters are
 * never saved, heatmaps, dead clicks, surveys, and exception capture are off,
 * and autocapture never records element text.
 */
export const POSTHOG_INIT_CONFIG = {
  person_profiles: 'identified_only',
  save_campaign_params: false,
  custom_campaign_params: [],
  capture_pageview: false,
  capture_pageleave: true,
  capture_exceptions: false,
  capture_dead_clicks: false,
  // Remote project config can turn heatmaps on. Keep both names false.
  capture_heatmaps: false,
  enable_heatmaps: false,
  disable_surveys: true,
  respect_dnt: true,
  persistence: 'localStorage+cookie',
  mask_all_text: true,
  autocapture: {
    capture_copied_text: false,
    capture_value_css_selector_allowlist: [],
    ...(ANALYTICS_AUTOCAPTURE_ELEMENT_ALLOWLIST ? { element_allowlist: ANALYTICS_AUTOCAPTURE_ELEMENT_ALLOWLIST } : {}),
  },
  disable_session_recording: !ANALYTICS_SESSION_REPLAY,
  session_recording: {
    maskAllInputs: true,
    maskInputOptions: {
      password: true,
      email: true,
      text: true,
      tel: true,
      search: true,
      number: true,
      url: true,
      textarea: true,
      select: true,
    },
    maskTextSelector: '*',
    maskTextFn: maskReplayText,
    maskInputFn: maskReplayText,
    maskAttributeFn: (name: string, value: string, element?: Element) => maskReplayDomAttribute(name, value, element),
    maskCapturedNetworkRequestFn: <T extends { name?: string }>(request: T) => sanitizeCapturedNetworkRequest(request),
    blockSelector:
      'input[type="password"], input[type="file"], input[type="hidden"], input[autocomplete="cc-number"], input[autocomplete="cc-csc"], input[autocomplete="cc-exp"], input[name*="card"], input[name*="cvv"], input[name*="cvc"]',
  },
} as const;

/**
 * Runs on every event, including $pageview, $pageleave, $identify, $set,
 * $set_once, and $groupidentify. The gate is checked again here so a GPC/DNT
 * signal, an opt-out in any tab, or a client-side navigation to an excluded
 * route stops collection before anything is queued.
 */
export function posthogBeforeSend(event: CaptureResult | null): CaptureResult | null {
  try {
    if (!event) return null;
    if (!shouldEnablePosthog()) return null;
    if (typeof window !== 'undefined' && isPosthogExcludedPath(currentExclusionPath())) return null;
    // Replay is off for this hub: drop any replay payload outright.
    if (!ANALYTICS_SESSION_REPLAY && isReplayEvent(event.event)) return null;
    const kept = suppressExceptionCapture(event);
    if (!kept) return null;
    return sanitizeCaptureResult(kept) as CaptureResult | null;
  } catch {
    return null;
  }
}

async function loadPosthog(): Promise<PostHog | null> {
  if (!shouldEnablePosthog()) return null;
  const token = posthogProjectToken();
  const host = posthogHost();
  if (!token || !host) return null;
  // The guard wraps fetch, XHR, and sendBeacon before the SDK can send anything.
  installAnalyticsTransportGuard();
  const posthog = (await import('posthog-js')).default;
  if (!shouldEnablePosthog()) return null;
  posthog.init(token, {
    ...POSTHOG_INIT_CONFIG,
    custom_campaign_params: [...POSTHOG_INIT_CONFIG.custom_campaign_params],
    autocapture: {
      capture_copied_text: false,
      capture_value_css_selector_allowlist: [],
      ...(ANALYTICS_AUTOCAPTURE_ELEMENT_ALLOWLIST
        ? { element_allowlist: [...ANALYTICS_AUTOCAPTURE_ELEMENT_ALLOWLIST] as Array<'a' | 'button' | 'form' | 'input' | 'select' | 'textarea' | 'label'> }
        : {}),
    },
    api_host: host,
    respect_dnt: posthogHonorsPrivacySignals(),
    before_send: posthogBeforeSend,
    loaded: (instance) => {
      registerHubTags(instance);
      if (!ANALYTICS_SESSION_REPLAY || isPosthogExcludedPath(currentExclusionPath())) {
        instance.stopSessionRecording();
      }
    },
  });
  return posthog;
}

const gate = createPosthogClientGate<PostHog>(loadPosthog);

function registerHubTags(instance: Pick<PostHog, 'register'>): void {
  instance.register({ hub: ANALYTICS_HUB, environment: analyticsEnvironment() });
}

/** Already loaded client, if any. Does not initialize PostHog. */
export function peekPosthogBrowser(): PostHog | null {
  if (typeof window === 'undefined') return null;
  return gate.peek();
}

export async function getPosthogBrowser(): Promise<PostHog | null> {
  try {
    if (typeof window === 'undefined') return null;
    if (!shouldEnablePosthog()) return null;
    if (isPosthogExcludedPath(currentExclusionPath())) return null;
    return await gate.get();
  } catch {
    return null;
  }
}

/**
 * Privacy choice or signal: stop collection now, forget the identity, stop
 * persisting, and clear PostHog storage. Safe to call when PostHog never loaded.
 */
export function shutdownPosthogForPrivacy(): void {
  const client = peekPosthogBrowser();
  if (client) {
    try {
      client.opt_out_capturing();
    } catch {
      /* already stopped */
    }
    try {
      client.stopSessionRecording();
    } catch {
      /* replay off */
    }
    try {
      client.reset();
    } catch {
      /* ignore */
    }
    try {
      client.set_config({ disable_persistence: true });
    } catch {
      /* ignore */
    }
  }
  clearPosthogBrowserStorage();
}

/** Sign-out: forget the person, then put the hub and environment tags back. */
export function resetPosthogIdentity(): void {
  const client = peekPosthogBrowser();
  if (!client) return;
  try {
    client.reset();
    if (shouldEnablePosthog()) registerHubTags(client);
  } catch {
    /* ignore */
  }
}

let optOutWatch = false;

/** Stop collection in this tab when the visitor opts out here or in another tab. */
export function watchPosthogOptOut(): void {
  if (optOutWatch || typeof window === 'undefined') return;
  optOutWatch = true;
  subscribeAnalyticsOptOut((state) => {
    if (state !== 'not_opted_out') shutdownPosthogForPrivacy();
  });
}
