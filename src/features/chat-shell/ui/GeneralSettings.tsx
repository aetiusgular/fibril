import { useState } from "react";
import { IS_MAC, IS_WIN } from "../../../platform/tauri/platform";
import {
  loadCloseToTray, loadFollowUpBehavior, loadFormatOnSave, loadNotesEnabled, loadQuickComposerEnabled, loadQuickComposerShortcut, saveCloseToTray, saveQuickComposerEnabled, saveFollowUpBehavior, saveFormatOnSave, saveNotesEnabled,
} from "../../settings/model/settings";
import { saveComposerAutocorrect, useComposerAutocorrect } from "../../settings/model/displayPrefs";
import { setQuickComposerShortcut } from "../../quick-composer/model/quickComposer";
import { quickComposerShortcutLabel } from "../../quick-composer/model/quickComposerShortcut";
import { FILE_MANAGER, LOOK_NAMES, saveLookChoice, saveSystemChooser, useLookChoice, useSystemChooser, type LookChoice } from "../../files-window/model/looks";
import { SEARCHES, type SearchEngine } from "../model/address";
import { saveShellSettings, useShellSettings } from "../model/shellSettings";
import { Choice, Pick, SettingRow, Switch } from "./SettingsPages";

const ENGINES = Object.fromEntries(Object.entries(SEARCHES).map(([id, { name }]) => [id, name])) as Record<SearchEngine, string>;
const LOOKS: Record<LookChoice, string> = { system: "This computer", ...LOOK_NAMES };

/** What the app does everywhere. Alerts, looks and permissions have pages of their own. */
export function GeneralSettings() {
  const [followUp, setFollowUp] = useState(loadFollowUpBehavior);
  const [notes, setNotes] = useState(loadNotesEnabled);
  const [format, setFormat] = useState(loadFormatOnSave);
  const [tray, setTray] = useState(loadCloseToTray);
  const [quick, setQuick] = useState(loadQuickComposerEnabled);
  const [quickError, setQuickError] = useState<string | null>(null);
  const autocorrect = useComposerAutocorrect();
  const look = useLookChoice();
  const systemChooser = useSystemChooser();
  const { search, guess, awake } = useShellSettings();
  return (
    <>
      <SettingRow title="A message sent while the agent works" note="The agent reads it between two steps and goes on, or it waits until the turn is over. Send now, on the message, goes before either.">
        <Choice label="A message sent while the agent works" value={followUp} options={[["steer", "At its next step"], ["queue", "When it is done"]]} onChange={(value) => { saveFollowUpBehavior(value); setFollowUp(value); }} />
      </SettingRow>
      <SettingRow title="Spelling and autocorrect" note="In the message box. Off keeps your text exactly as typed.">
        <Switch label="Spelling and autocorrect" on={autocorrect} onChange={saveComposerAutocorrect} />
      </SettingRow>
      <SettingRow title="Suggest the next message" note="Grey in the empty box when an answer is done. Tab takes it, nothing is sent. The chat's own agent writes it, which uses a little of your plan.">
        <Switch label="Suggest the next message" on={guess} onChange={(on) => saveShellSettings({ guess: on })} />
      </SettingRow>
      {IS_MAC ? (
        <SettingRow title="Keep the Mac awake while an agent works" note="Until the last agent on it is done. The screen may still turn off, and closing the lid still puts the Mac to sleep.">
          <Switch label="Keep the Mac awake while an agent works" on={awake} onChange={(on) => saveShellSettings({ awake: on })} />
        </SettingRow>
      ) : null}
      <SettingRow title="Format files on save" note="Runs Prettier on files it knows, before writing them.">
        <Switch label="Format files on save" on={format} onChange={(on) => { saveFormatOnSave(on); setFormat(on); }} />
      </SettingRow>
      <SettingRow title="Browser tabs search with" note="For words typed into the address field.">
        <Pick label="Browser tabs search with" value={search} names={ENGINES} onChange={(next) => saveShellSettings({ search: next })} />
      </SettingRow>
      <SettingRow title="Files window looks like" note="Where you browse, choose and save files. Its words, order and keys change, never the colors.">
        <Pick label="Files window looks like" value={look} names={LOOKS} onChange={saveLookChoice} />
      </SettingRow>
      <SettingRow title="Choose files in the system's own window" note={`Opens the one from ${FILE_MANAGER} every time instead.`}>
        <Switch label="Choose files in the system's own window" on={systemChooser} onChange={saveSystemChooser} />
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
