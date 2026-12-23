import { invoke } from "@tauri-apps/api/core";
import { isTopic, loadShellSettings, mayAlert, type AlertKind } from "./shellSettings";

/** One line to your phone through ntfy.sh. Off until you turn it on and name a topic. */
export function sendToPhone(line: string): Promise<boolean> {
  const { phone } = loadShellSettings();
  if (!phone.on || !isTopic(phone.topic)) return Promise.resolve(false);
  return invoke("ntfy_send", { topic: phone.topic, line: line.slice(0, 200) }).then(() => true, () => false);
}

/** An alert that is about the app or a scheduled task, not one open chat. */
export function announceApp(kind: AlertKind, title: string, body: string, sessionId = "") {
  if (!mayAlert(kind)) return;
  // The body can quote a file or a command; the phone line goes through a public server.
  void sendToPhone(title);
  void import("../../notifications/model/notifications").then(({ loadNotificationsEnabled }) => {
    if (loadNotificationsEnabled()) void invoke("show_notification", { sessionId, title, subtitle: "", body, sound: false }).catch(() => undefined);
  });
}
