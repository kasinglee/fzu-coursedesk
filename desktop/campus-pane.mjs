import { WebContentsView } from "electron";

// A normal, sandboxed school page hosted in the app. The app renderer cannot
// access its DOM. Hide the pane during the automatic menu navigation.
export class CampusPane {
  constructor(parent, preferences, offscreen, bounds) {
    this.parent = parent;
    this.offscreen = offscreen;
    this.view = new WebContentsView({
      webPreferences: {
        ...preferences,
        offscreen,
        backgroundThrottling: false,
      },
    });
    this.webContents = this.view.webContents;
    this.view.setVisible(false);
    this.view.setBorderRadius?.(10);
    if (!offscreen) parent.contentView.addChildView(this.view);
    this.place(bounds);
  }
  place(rect) {
    if (this.isDestroyed() || this.parent.isDestroyed() || !rect) return;
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every(Number.isFinite)) return;
    const [w, h] = this.parent.getContentSize();
    const left = Math.max(0, Math.round(x)),
      top = Math.max(0, Math.round(y));
    const size = {
      x: left,
      y: top,
      width: Math.min(w - left, Math.round(width)),
      height: Math.min(h - top, Math.round(height)),
    };
    if (size.width >= 220 && size.height >= 120) this.view.setBounds(size);
  }
  on(event, callback) {
    if (event !== "closed") throw Error("无效的窗口事件");
    this.webContents.once("destroyed", () => {
      if (!this.offscreen && !this.parent.isDestroyed())
        this.parent.contentView.removeChildView(this.view);
      callback();
    });
  }
  isDestroyed() {
    return this.webContents.isDestroyed();
  }
  isMinimized() {
    return false;
  }
  loadURL(url) {
    return this.webContents.loadURL(url);
  }
  show(focus = true) {
    if (!this.isDestroyed()) {
      this.view.setVisible(true);
      if (focus) this.focus();
    }
  }
  hide() {
    if (!this.isDestroyed()) this.view.setVisible(false);
  }
  focus() {
    if (!this.offscreen && !this.isDestroyed()) this.webContents.focus();
  }
  destroy() {
    if (this.isDestroyed()) return;
    this.hide();
    this.webContents.close({ waitForBeforeUnload: false });
  }
}
