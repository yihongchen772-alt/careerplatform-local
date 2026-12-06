// Geometry for the 网申浏览器. The web page is a native layer (WebContentsView)
// drawn above the whole App window, so anything of the App's own that ends up
// under it — the tab row, the toolbar, an open menu, a toast — can't be seen
// or clicked. These helpers keep the page inside its own box and keep the
// App's own pieces out of the box.

export const MIN_BROWSER_VIEW_SIZE = 24;

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface BrowserViewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the native page goes: the page box, cut to the window and never above
 * the bottom edge of the browser's controls (tabs, toolbar, find bar, 领航 bar,
 * infobars). Null when there's nothing worth showing.
 */
export function computeBrowserViewBounds(
  panelRect: RectLike | null | undefined,
  chromeRect: RectLike | null | undefined,
  viewport: { width: number; height: number }
): BrowserViewBounds | null {
  if (!panelRect) return null;
  const vpWidth = Number.isFinite(viewport.width) ? viewport.width : 0;
  const vpHeight = Number.isFinite(viewport.height) ? viewport.height : 0;
  if (vpWidth <= 0 || vpHeight <= 0) return null;
  if (
    !Number.isFinite(panelRect.left) ||
    !Number.isFinite(panelRect.right) ||
    !Number.isFinite(panelRect.top) ||
    !Number.isFinite(panelRect.bottom)
  ) {
    return null;
  }

  const minTop =
    chromeRect && Number.isFinite(chromeRect.bottom) ? Math.ceil(chromeRect.bottom) : 0;
  const x = Math.max(0, Math.floor(panelRect.left));
  const y = Math.max(0, Math.ceil(panelRect.top), minTop);
  const width = Math.floor(Math.min(panelRect.right, vpWidth) - x);
  const height = Math.floor(Math.min(panelRect.bottom, vpHeight) - y);

  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return null;
  }
  return width >= MIN_BROWSER_VIEW_SIZE && height >= MIN_BROWSER_VIEW_SIZE
    ? { x, y, width, height }
    : null;
}

/** Same key, same place: lets the caller skip telling the main process again. */
export function boundsKey(bounds: BrowserViewBounds | null): string {
  return bounds ? `${bounds.x},${bounds.y},${bounds.width},${bounds.height}` : "none";
}

export const MIN_USABLE_PAGE_HEIGHT = 240;

/**
 * Caps expandable drawers inside the browser's top chrome (such as Autopilot's
 * validation issue list or step logs) so they never push the native page view
 * below a usable height on compact windows.
 */
export function computeMaxChromeDrawerHeight(
  viewportHeight: number,
  baseChromeHeight: number,
  minPageHeight = MIN_USABLE_PAGE_HEIGHT
): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 112;
  const base = Number.isFinite(baseChromeHeight) ? Math.max(0, baseChromeHeight) : 0;
  const headroom = Math.floor(viewportHeight - base - minPageHeight);
  return Math.max(64, Math.min(160, headroom));
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

/**
 * full: every label. compact: status pills and 领航 shrink to icon + count.
 * tight: 一键填写 also goes icon-only and the address bar takes what's left.
 */
export type ToolbarDensity = "full" | "compact" | "tight";

export interface ToolbarContent {
  password: boolean;
  pending: boolean;
  confirm: boolean;
  nextReady: boolean;
  autopilot: boolean;
  busy: boolean;
  /** Characters in the fill button's label (一键填写 = 4, 填写所选模块 = 6). */
  fillLabelChars: number;
}

// Rough widths in CSS px, on the generous side so labels give way a little
// before anything would actually be pushed out of the bar.
const ICON = 32;
const GAP = 4;
const CHAR = 13;
const PILL_PAD = 24;
const OMNIBOX_MIN: Record<ToolbarDensity, number> = { full: 260, compact: 200, tight: 120 };

export function toolbarWidthNeeded(density: ToolbarDensity, content: ToolbarContent): number {
  const full = density === "full";
  const widths: number[] = [
    ICON, // 收起 / 展开主侧栏
    ICON, // 后退
    ICON, // 前进
    ICON, // 重新加载
    OMNIBOX_MIN[density],
  ];
  if (content.password) widths.push(full ? 32 : 28);
  if (content.pending) widths.push(full ? PILL_PAD + 18 + 3 * CHAR + 20 : PILL_PAD + 18 + 20);
  if (content.confirm) widths.push(full ? PILL_PAD + 18 + 5 * CHAR + 36 : PILL_PAD + 18 + 36);
  if (content.nextReady) widths.push(full ? PILL_PAD + 18 + 5 * CHAR + 26 : PILL_PAD + 18 + 26);
  if (content.busy) widths.push(density === "tight" ? PILL_PAD + 22 + 2 * CHAR : PILL_PAD + 22 + 7 * CHAR);
  else widths.push(density === "tight" ? 34 + 30 : 22 + PILL_PAD + Math.max(2, content.fillLabelChars) * CHAR + 30);
  if (content.autopilot) widths.push(full ? PILL_PAD + 18 + 3 * CHAR : ICON + 4);
  widths.push(ICON, ICON, ICON); // 小欧, 填写助手, 更多
  return 16 + widths.reduce((sum, w) => sum + w, 0) + GAP * (widths.length - 1);
}

export function pickToolbarDensity(available: number, content: ToolbarContent): ToolbarDensity {
  if (!Number.isFinite(available) || available <= 0) return "full";
  if (available >= toolbarWidthNeeded("full", content)) return "full";
  if (available >= toolbarWidthNeeded("compact", content)) return "compact";
  return "tight";
}

// ── Toasts ──────────────────────────────────────────────────────────────────

export const TOAST_WIDTH = 356;

export interface ToastSlot {
  position: "bottom-left" | "bottom-right" | "top-right";
  offset: { top?: number; right?: number; bottom?: number; left?: number };
  width: number;
  /** Over the browser's own tab row: one at a time, slim, clicks go through to what's under it. */
  compact: boolean;
}

function widthOf(rect: RectLike | null | undefined) {
  return rect ? rect.right - rect.left : 0;
}
function heightOf(rect: RectLike | null | undefined) {
  return rect ? rect.bottom - rect.top : 0;
}

/**
 * Where toasts go while the 网申浏览器 is on screen: somewhere the page can't
 * cover and that isn't the toolbar. First the App's own sidebar beside the
 * browser, then the browser's side panel (填写助手 / 小欧), and only when
 * neither is there a slim line over the right end of the tab row.
 */
export function pickBrowserToastSlot(input: {
  viewport: { width: number; height: number };
  root: RectLike | null;
  sidebar: RectLike | null;
  sidePanel: RectLike | null;
  header: RectLike | null;
}): ToastSlot {
  const { viewport, root, sidebar, sidePanel, header } = input;
  const vw = Math.max(0, viewport.width);
  const vh = Math.max(0, viewport.height);
  const margin = 12;

  if (sidebar && root && widthOf(sidebar) >= 200 && heightOf(sidebar) >= 240 && sidebar.right <= root.left + 1) {
    return {
      position: "bottom-left",
      offset: { left: Math.max(8, Math.round(sidebar.left) + margin), bottom: Math.max(margin, Math.round(vh - Math.min(sidebar.bottom, vh)) + margin) },
      width: Math.min(TOAST_WIDTH, Math.floor(widthOf(sidebar) - margin * 2)),
      compact: false,
    };
  }

  if (sidePanel && widthOf(sidePanel) >= 280 && heightOf(sidePanel) >= 260) {
    return {
      position: "bottom-right",
      // Clear of the panel's own footer (小欧's input box, the assistant's buttons).
      offset: { right: Math.max(8, Math.round(vw - sidePanel.right) + margin), bottom: Math.max(margin, Math.round(vh - Math.min(sidePanel.bottom, vh)) + 76) },
      width: Math.min(TOAST_WIDTH, Math.floor(widthOf(sidePanel) - margin * 2)),
      compact: false,
    };
  }

  const top = header ? Math.max(4, Math.round(header.top) + 4) : 4;
  const right = header ? Math.max(8, Math.round(vw - header.right) + 44) : 44;
  return {
    position: "top-right",
    offset: { top, right },
    width: Math.max(220, Math.min(380, Math.floor(vw - right - margin))),
    compact: true,
  };
}

export function toastSlotKey(slot: ToastSlot | null): string {
  return slot ? JSON.stringify(slot) : "none";
}
