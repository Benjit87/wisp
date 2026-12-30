import React, { createContext, useContext, useRef, useSyncExternalStore } from 'react';
import { ConfigProvider, theme } from 'antd';
import { defaults, resolveTheme, variables, wispTokens, type Layers, type Tokens } from '../../shared/design';
import { appDark, observe, systemDark } from './appearance';

const PageTokens = createContext(defaults(false));
export const usePageTheme = () => useContext(PageTokens);
export const useSystemDark = () => useSyncExternalStore(observe, systemDark);
export const useWispDark = () => useSyncExternalStore(observe, appDark);

export function antTheme(t: Tokens, dark: boolean) {
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: t.colors.primary,
      motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
      colorBgBase: t.colors.background,
      colorBgLayout: t.colors.background,
      colorBgContainer: t.colors.surface,
      colorBgElevated: t.colors.surface,
      colorText: t.colors.text,
      colorTextSecondary: t.colors.muted,
      colorBorder: t.colors.border,
      colorBorderSecondary: t.colors.border,
      fontFamily: t.typography.family,
      fontSize: t.typography.size,
      lineHeight: t.typography.lineHeight,
      fontSizeHeading1: t.typography.heading,
      fontWeightStrong: t.typography.weight,
      borderRadius: t.radius.medium,
      borderRadiusSM: t.radius.small,
      borderRadiusLG: t.radius.large,
      boxShadow: t.shadows.card,
      boxShadowSecondary: t.shadows.card,
      controlHeight: t.sizes.medium,
      controlHeightLG: t.sizes.large,
      controlHeightSM: t.sizes.small,
      padding: t.spacing.medium,
      paddingSM: t.spacing.small,
      paddingLG: t.spacing.large,
      motionDurationFast: t.motion.fast + 'ms',
      motionDurationMid: t.motion.normal + 'ms',
      screenXS: t.breakpoints.mobile,
      screenMD: t.breakpoints.tablet,
      screenLG: t.breakpoints.desktop,
    },
  };
}

export function WispProvider({ children }: React.PropsWithChildren) {
  const dark = useWispDark();
  return <ConfigProvider theme={antTheme(wispTokens(dark), dark)}>{children}</ConfigProvider>;
}

export function PageProvider({ layers, children }: React.PropsWithChildren<{ layers: Layers }>) {
  const root = useRef<HTMLDivElement>(null);
  const { tokens, dark } = resolveTheme(layers, useSystemDark());
  return (
    <div
      ref={root}
      style={{
        ...variables(tokens),
        colorScheme: dark ? 'dark' : 'light',
        background: tokens.colors.background,
        color: tokens.colors.text,
        fontSize: tokens.typography.size,
        fontFamily: tokens.typography.family,
        lineHeight: tokens.typography.lineHeight,
      }}
    >
      <PageTokens.Provider value={tokens}>
        <ConfigProvider
          theme={{ ...antTheme(tokens, dark), inherit: false }}
          getPopupContainer={() => root.current!}
        >
          {children}
        </ConfigProvider>
      </PageTokens.Provider>
    </div>
  );
}
