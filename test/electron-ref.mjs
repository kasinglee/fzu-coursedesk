// Run only the immutable Electron reference with the same generated sample.
import { app } from "electron";
import { tmpdir } from "node:os";
import { dirname, basename } from "node:path";
import { load } from "./versions.mjs";
const {
  DESK_PROBE: profile,
  DESK_PORT: port,
  DESK_REFERENCE: root,
} = process.env;
if (
  dirname(profile) !== tmpdir() ||
  !basename(profile).startsWith("desk-compare-")
)
  throw Error("Missing isolated fixture");
app.setPath("userData", profile);
app.commandLine.appendSwitch(
  "force-device-scale-factor",
  process.env.DESK_SCALE || "1.5",
);
app.commandLine.appendSwitch("remote-debugging-port", port);
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
if (process.env.DESK_SW) app.disableHardwareAcceleration();
app
  .whenReady()
  .then(async () => {
    const { startWindow } = await load(root, "desktop/app.mjs");
    const win = startWindow({
      profile,
      hidden: false,
      projectTools: true,
      legacy: [],
      updateOptions: {
        fetcher: () => {
          throw Error("Offline fixture");
        },
      },
    });
    win.removeAllListeners("ready-to-show");
    win.webContents.setBackgroundThrottling(false);
    win.setSkipTaskbar(true);
    win.setOpacity(0);
    win.setContentSize(1426, 904);
    win.showInactive();
    app.on("window-all-closed", () => app.exit(0));
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
