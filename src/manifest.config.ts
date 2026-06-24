import { defineManifest } from '@crxjs/vite-plugin'
import pkg from '../package.json'

/**
 * Margin — Manifest V3.
 *
 * Design constraints encoded here:
 *  - The notes UI is the New Tab page (chrome_url_overrides), shown as a grid
 *    of cards. No content script is injected into web pages.
 *  - Permissions are scoped to exactly what the feature set needs. No
 *    network/host fetch is ever performed — Margin is local-first & offline.
 */
export default defineManifest({
  manifest_version: 3,
  name: 'Margin',
  version: pkg.version,
  description:
    'Your notes on every New Tab — a calm, local-first notes board organised into groups.',
  minimum_chrome_version: '116',

  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },

  action: {
    default_title: 'Margin — open notes',
    default_popup: 'src/popup/popup.html',
    default_icon: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
  },

  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },

  // The notes dashboard takes over the New Tab page.
  chrome_url_overrides: {
    newtab: 'src/newtab/newtab.html',
  },

  options_ui: {
    page: 'src/options/options.html',
    open_in_tab: true,
  },

  // The `commands` manifest key enables the Commands API (no permission needed).
  commands: {
    'quick-capture': {
      suggested_key: { default: 'Alt+Shift+N' },
      description: 'Margin: quick-capture a note',
    },
    'open-notes': {
      suggested_key: { default: 'Alt+Shift+M' },
      description: 'Margin: open the notes dashboard',
    },
  },

  // No host_permissions / content scripts: Margin never touches web pages.
  // activeTab lets the context menu read the current tab's URL when you save a
  // selection.
  permissions: ['storage', 'contextMenus', 'activeTab', 'alarms', 'notifications'],
})
