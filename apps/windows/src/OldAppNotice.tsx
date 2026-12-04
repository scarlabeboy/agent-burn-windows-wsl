import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { oldApp, uninstallOldApp, type OldApp } from "./api";
import { t } from "./i18n";
import { MOVING_URL } from "./updater";

/** Shown while Agent Burn Windows, this app's earlier name, is still installed next to it. */
export function OldAppNotice() {
  const [state, setState] = useState<OldApp | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    const check = () =>
      void oldApp()
        .then((next) => {
          if (!live) return;
          setState(next);
          // Checked again while it is installed, so the notice goes once it is uninstalled.
          if (!next.installed) window.clearInterval(timer);
        })
        .catch(() => undefined);
    timer = window.setInterval(check, 5000);
    check();
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  if (!state?.installed) return null;
  const text = t().oldApp;
  return (
    <div className="notice old-app">
      <div>
        {text.body}
        {state.dataCopied && ` ${text.dataCopied}`}
      </div>
      <div className="old-app-actions">
        <button
          className="btn primary"
          onClick={() => {
            setFailed(false);
            void uninstallOldApp().catch(() => setFailed(true));
          }}
        >
          {text.uninstall}
        </button>
        <button className="link" onClick={() => void openUrl(MOVING_URL)}>
          {text.guide}
        </button>
      </div>
      {failed && <div className="old-app-failed">{text.uninstallFailed}</div>}
    </div>
  );
}
