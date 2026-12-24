import { useEffect, useState } from "react";
import { AppWindow, Check } from "../../../shared/ui/icons";
import { checkPermissions, type Permissions } from "../model/client";

const ROWS: [keyof Permissions, string, string][] = [
  ["accessibility", "Accessibility", "to click and type. macOS 27 calls the page Device Control and Data Access."],
  ["screenRecording", "Screen Recording", "to see the app's window"],
];

/**
 * macOS lets nobody use other apps before the person switches it on in System
 * Settings. This shows what is missing, opens the right page, and goes by
 * itself once both are on.
 */
export function PermissionCard({ permissions }: { permissions: Permissions }) {
  const [asked, setAsked] = useState<keyof Permissions | null>(null);
  useEffect(() => {
    const timer = setInterval(() => void checkPermissions(), 2000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div role="alertdialog" aria-label="macOS has to allow this first" data-permission-card className="pointer-events-auto w-full max-w-md rounded-xl border border-content/15 bg-background-base/95 p-3 text-[13px] text-content shadow-xl backdrop-blur-xl">
      <div className="flex items-start gap-2">
        <AppWindow className="mt-0.5 size-4 shrink-0 text-content/60" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">macOS has to allow this first</p>
          <p className="mt-1 text-content/70">Switch on “Fibril Computer Use” in System Settings for both. This goes away by itself.</p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {ROWS.map(([id, title, why]) => (
              <li key={id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md bg-content/5 px-2 py-1.5">
                <span className="min-w-0">
                  {title} <span className="text-content/55">{why}</span>
                </span>
                {permissions[id] ? (
                  <span className="flex items-center gap-1 text-content/70">
                    <Check className="size-3.5" /> On
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAsked(id);
                      void checkPermissions(id);
                    }}
                    className="rounded-md bg-accent px-2 py-0.5 text-[12px] font-medium text-white hover:opacity-90"
                  >
                    {asked === id ? "Open again" : "Open settings"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
