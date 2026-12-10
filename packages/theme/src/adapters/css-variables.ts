import { CSS_VAR_NAMES } from '../constants';
import type { ColorScheme, ThemeTokens } from '../types';

export function tokensToCssVars(tokens: ThemeTokens): Record<string, string> {
  return {
    [CSS_VAR_NAMES.bgLayout]: tokens.bgLayout,
    [CSS_VAR_NAMES.bgContainer]: tokens.bgContainer,
    [CSS_VAR_NAMES.bgElevated]: tokens.bgElevated,
    [CSS_VAR_NAMES.bgSidebar]: tokens.bgSidebar,
    [CSS_VAR_NAMES.bgHeader]: tokens.bgHeader,
    [CSS_VAR_NAMES.textPrimary]: tokens.textPrimary,
    [CSS_VAR_NAMES.textSecondary]: tokens.textSecondary,
    [CSS_VAR_NAMES.textDisabled]: tokens.textDisabled,
    [CSS_VAR_NAMES.textHeader]: tokens.textHeader,
    [CSS_VAR_NAMES.border]: tokens.border,
    [CSS_VAR_NAMES.primary]: tokens.primary,
    [CSS_VAR_NAMES.primaryHover]: tokens.primaryHover,
    [CSS_VAR_NAMES.primaryActive]: tokens.primaryActive,
    [CSS_VAR_NAMES.primaryText]: tokens.primaryText,
    [CSS_VAR_NAMES.bgHover]: tokens.bgHover,
    [CSS_VAR_NAMES.bgActive]: tokens.bgActive,
    [CSS_VAR_NAMES.bgSelected]: tokens.bgSelected,
    [CSS_VAR_NAMES.focus]: tokens.focus,
    [CSS_VAR_NAMES.success]: tokens.success,
    [CSS_VAR_NAMES.warning]: tokens.warning,
    [CSS_VAR_NAMES.error]: tokens.error,
    [CSS_VAR_NAMES.info]: tokens.info,
    [CSS_VAR_NAMES.skeleton]: tokens.skeleton,
    [CSS_VAR_NAMES.overlay]: tokens.overlay,
    [CSS_VAR_NAMES.codeBg]: tokens.codeBg,
    [CSS_VAR_NAMES.codeText]: tokens.codeText,
    '--nv-bg': tokens.bgLayout,
    '--nv-header': tokens.bgHeader,
  };
}

export function collectThemeStyleTargets(
  win: Window & {
    $wujie?: { shadowRoot?: ShadowRoot };
  } = window,
): HTMLElement[] {
  const targets: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  const add = (node: Element | null | undefined) => {
    if (node instanceof HTMLElement && !seen.has(node)) {
      seen.add(node);
      targets.push(node);
    }
  };
  add(win.document.documentElement);
  add(win.document.body);
  add(win.document.getElementById('root'));
  const host = win.$wujie?.shadowRoot?.host;
  add(host);
  const shadowRoot = win.$wujie?.shadowRoot;
  if (shadowRoot) {
    add(shadowRoot.querySelector('#root'));
    add(shadowRoot.querySelector('html'));
    add(shadowRoot.querySelector('body'));
  }
  return targets;
}

export function applyCssVariables(
  tokens: ThemeTokens,
  scheme: ColorScheme,
  targets: HTMLElement[] = collectThemeStyleTargets(),
): void {
  const vars = tokensToCssVars(tokens);
  for (const target of targets) {
    for (const [name, value] of Object.entries(vars)) {
      target.style.setProperty(name, value);
    }
    target.setAttribute('data-nv-scheme', scheme);
    target.style.colorScheme = scheme;
  }
  if (typeof document !== 'undefined') {
    document.documentElement.style.backgroundColor = tokens.bgLayout;
    document.documentElement.style.color = tokens.textPrimary;
    if (document.body) {
      document.body.style.backgroundColor = tokens.bgLayout;
      document.body.style.color = tokens.textPrimary;
    }
  }
}
