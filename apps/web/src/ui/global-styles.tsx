import { Global, css } from '@emotion/react'

// 提供工作台、设置和弹窗共用的浅色变量。
export function GlobalStyles() {
  const styles = css`
    :root {
      color-scheme: light;
      --bg-main: #fff;
      --bg-sidebar: #f9f9f9;
      --bg-hover: #efefef;
      --bg-active: #ececec;
      --bg-bubble: #f4f4f4;
      --bg-code: #f7f7f8;
      --border: #ebebeb;
      --border-strong: #dedede;
      --text-primary: #0d0d0d;
      --text-secondary: #5d5d5d;
      --text-muted: #6e6e6e;
      --text-inverse: #fff;
      --accent: #171717;
      --accent-hover: #333;
      --accent-soft: #ededed;
      --danger: #b42318;
      --success: #15773b;
      --warning: #855208;
      --radius-sm: 8px;
      --radius-md: 12px;
      --radius-lg: 20px;
      --radius-pill: 999px;
      --space-xs: 4px;
      --space-sm: 8px;
      --space-md: 12px;
      --space-lg: 16px;
      --space-xl: 24px;
      --shadow-popover: 0 8px 28px #0002;
      --font-sans:
        Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI',
        'PingFang SC', 'Microsoft YaHei', sans-serif;
      --font-mono: 'IBM Plex Mono', Consolas, monospace;
      --font-size: 14px;
      --font-xs: 0.79rem;
      --font-sm: 0.93rem;
      --layer-menu: 30;
      --layer-dialog: 40;
      --layer-toast: 50;

      background: var(--bg-main);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: var(--font-size);
    }

    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    body {
      margin: 0;
    }

    button,
    input,
    textarea,
    select {
      font: inherit;
    }

    :focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    ::selection {
      background: var(--accent-soft);
      color: var(--text-primary);
    }
  `

  return <Global styles={styles} />
}
