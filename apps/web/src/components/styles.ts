import { css } from '@emotion/react'

export const styles = css`
  * {
    box-sizing: border-box;
  }
  body {
    margin: 0;
    font: 14px/1.5 sans-serif;
  }
  button,
  input,
  textarea,
  select {
    font: inherit;
  }
  input,
  textarea,
  select {
    width: 100%;
  }
  label,
  .stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .layout {
    display: flex;
    min-height: 100vh;
  }
  aside {
    width: 235px;
    flex: none;
    border-right: 1px solid;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  main {
    flex: 1;
    min-width: 0;
    padding: 12px;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .between {
    justify-content: space-between;
  }
  .panel,
  .message,
  .note {
    border: 1px solid;
    padding: 10px;
  }
  .workspace {
    text-align: left;
    width: 100%;
  }
  .active {
    font-weight: bold;
  }
  .board {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    align-items: flex-start;
  }
  .column {
    flex: 1 0 250px;
    min-width: 0;
  }
  .message,
  .note {
    margin-top: 8px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .grid > * {
    flex: 1 1 220px;
  }
  .empty {
    padding: 40px;
  }
  .dialog-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
  }
  .dialog-positioner {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
  }
  .dialog-content {
    background: white;
    width: min(860px, 100%);
    max-height: 90vh;
    overflow: auto;
  }
  @media (max-width: 700px) {
    .layout {
      flex-direction: column;
    }
    aside {
      width: auto;
      border-right: 0;
      border-bottom: 1px solid;
    }
  }
`
