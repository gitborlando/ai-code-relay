// 工作台亮色与暗色的公共间距和字体。
const scales = {
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  radius: { sm: 8, md: 12, lg: 20 },
  shadow: { popover: '0 8px 28px #0002' },
  font: {
    body: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    xs: 11,
    mono: '"IBM Plex Mono", Consolas, monospace',
    sm: 13,
    md: 14,
    lg: 17,
    xl: 24,
  },
  layer: { menu: 30, dialog: 40, toast: 50 },
}

// Emotion 组件共享的语义颜色与尺寸。
interface WorkbenchTheme extends typeofScales {
  mode: 'light' | 'dark'
  bg: {
    canvas: string
    surface: string
    elevated: string
    sidebar: string
    hover: string
    selected: string
  }
  text: { primary: string; secondary: string; muted: string; inverse: string }
  border: { subtle: string; strong: string }
  accent: {
    primary: string
    danger: string
    success: string
    warning: string
    soft: string
  }
}

// 从公共尺寸推导主题字段。
type typeofScales = typeof scales

declare module '@emotion/react' {
  // 为 css 主题回调提供类型。
  export interface Theme extends WorkbenchTheme {}
}

// 提供连续使用时对比度较柔和的浅色主题。
export const lightTheme: WorkbenchTheme = {
  ...scales,
  mode: 'light',
  bg: {
    canvas: '#ffffff',
    surface: '#ffffff',
    elevated: '#f7f7f8',
    sidebar: '#f9f9f9',
    hover: '#efefef',
    selected: '#ececec',
  },
  text: {
    primary: '#0d0d0d',
    secondary: '#5d5d5d',
    muted: '#6e6e6e',
    inverse: '#ffffff',
  },
  border: { subtle: '#ebebeb', strong: '#dedede' },
  accent: {
    primary: '#171717',
    danger: '#b42318',
    success: '#15773b',
    warning: '#855208',
    soft: '#ededed',
  },
}

// 提供暗色主题并保持控件和内容可区分。
export const darkTheme: WorkbenchTheme = {
  ...scales,
  mode: 'dark',
  bg: {
    canvas: '#10181f',
    surface: '#18232d',
    elevated: '#202d38',
    sidebar: '#18232d',
    hover: '#263543',
    selected: '#2b3d49',
  },
  text: {
    primary: '#edf4f8',
    secondary: '#c2d1dc',
    muted: '#a5b8c8',
    inverse: '#142922',
  },
  border: { subtle: '#334553', strong: '#526879' },
  accent: {
    primary: '#8bd4c0',
    danger: '#ff9b9f',
    success: '#a0d7b4',
    warning: '#ffca80',
    soft: '#223f3a',
  },
}
