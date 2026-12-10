interface Window {
  __POWERED_BY_WUJIE__?: boolean;
  $wujie?: {
    bus?: {
      $on: (event: string, callback: (...args: unknown[]) => void) => unknown;
      $off: (event: string, callback: (...args: unknown[]) => void) => unknown;
      $emit: (event: string, ...args: unknown[]) => unknown;
    };
    props?: { getThemeSnapshot?: () => unknown };
    shadowRoot?: ShadowRoot;
  };
}
