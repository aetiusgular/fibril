import { useState } from "react";
import { IS_MAC, IS_WIN } from "../../../platform/tauri/platform";
import {
  loadCloseToTray, loadFollowUpBehavior, loadFormatOnSave, loadNotesEnabled, loadQuickComposerEnabled, loadQuickComposerShortcut, saveCloseToTray, saveQuickComposerEnabled, saveFollowUpBehavior, saveFormatOnSave, saveNotesEnabled,
} from "../../settings/model/settings";
import { saveComposerAutocorrect, useComposerAutocorrect } from "../../settings/model/displayPrefs";
import { setQuickComposerShortcut } from "../../quick-composer/model/quickComposer";
import { quickComposerShortcutLabel } from "../../quick-composer/model/quickComposerShortcut";
import { Choice, SettingRow, Switch } from "./SettingsPages";

/** What the app does everywhere. Alerts, looks and permissions have pages of their own. */
export function GeneralSettings() {
  const [followUp, setFollowUp] = useState(loadFollowUpBehavior);
  const [notes, setNotes] = useState(loadNotesEnabled);
  const [format, setFormat] = useState(loadFormatOnSave);
  const [tray, setTray] = useState(loadCloseToTray);
  const [quick, setQuick] = useState(loadQuickComposerEnabled);
  const [quickError, setQuickError] = useState<string | null>(null);
  const autocorrect = useComposerAutocorrect();
  return (
    <>
      <SettingRow title="A message sent while the agent works" note="Wait sends it when the turn ends. Steer gives it to the agent right away.">
        <Choice label="A message sent while the agent works" value={followUp} options={[["queue", "Wait"], ["steer", "Steer"]]} onChange={(value) => { saveFollowUpBehavior(value); setFollowUp(value); }} />
      </SettingRow>
      <SettingRow title="Spelling and autocorrect" note="In the message box. Off keeps your text exactly as typed.">
        <Switch label="Spelling and autocorrect" on={autocorrect} onChange={saveComposerAutocorrect} />
      </SettingRow>
      <SettingRow title="Format files on save" note="Runs Prettier on files it knows, before writing them.">
        <Switch label="Format files on save" on={format} onChange={(on) => { saveFormatOnSave(on); setFormat(on); }} />
      </SettingRow>
      <SettingRow title="Notes" note="One notebook for every project. Mention it in a chat with @note.">
        <Switch label="Notes" on={notes} onChange={(on) => { saveNotesEnabled(on); setNotes(on); }} />
      </SettingRow>
      {IS_MAC ? (
        <SettingRow title="Start a chat from any app" note={quickError ?? `Press ${quickComposerShortcutLabel(loadQuickComposerShortcut())} anywhere to write a message over what you are doing.`}>
          <Switch label="Start a chat from any app" on={quick} onChange={(on) => {
            saveQuickComposerEnabled(on); setQuick(on); setQuickError(null);
            // Another app can hold the keys already.
            void setQuickComposerShortcut(on).catch((error: unknown) => setQuickError(String(error)));
          }} />
        </SettingRow>
      ) : null}
      {IS_WIN ? (
        <SettingRow title="Keep running when the window closes" note="The app stays in the tray, so agents carry on.">
          <Switch label="Keep running when the window closes" on={tray} onChange={(on) => { saveCloseToTray(on); setTray(on); }} />
        </SettingRow>
      ) : null}
    </>
  );
}
