import { AppError } from "@browser-manager/core";

interface LoginApp {
  getLoginItemSettings(o: { path: string; args: string[] }): { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean };
  setLoginItemSettings(o: { openAtLogin: boolean; path: string; args: string[] }): void;
}

/** One entry of ours in Windows, for the file the person starts. Entries of other programs are not looked at. */
export function createAutostart(app: LoginApp, path: string, allowed: boolean) {
  const item = { path, args: ["--hidden"] };
  return {
    get: (): boolean | null => (allowed ? isOn(app.getLoginItemSettings(item)) : null),
    set(on: boolean): void {
      if (!allowed) throw new AppError("invalid", "not available in this copy");
      app.setLoginItemSettings({ openAtLogin: on === true, ...item });
    },
  };
}

/** It may also be switched off by the person in the Task Manager. */
const isOn = (s: { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean }) => s.openAtLogin && s.executableWillLaunchAtLogin !== false;
