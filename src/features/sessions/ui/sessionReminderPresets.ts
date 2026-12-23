import type { ExplorerMenuItem } from "../../files/ui/ExplorerMenu";
import { reminderTime } from "../model/sessionReminders";

export function sessionReminderPresets(now = new Date()) {
  const clock = (date: Date) =>
    date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const inHours = (hours: 1 | 3) =>
    clock(new Date(reminderTime(`reminder:${hours}h`, now)!));
  const sharp = (hour: number) => {
    const date = new Date(now);
    date.setHours(hour, 0, 0, 0);
    return clock(date);
  };

  return [
    { kind: "item", id: "reminder:1h", label: `In 1 hour (${inHours(1)})` },
    { kind: "item", id: "reminder:3h", label: `In 3 hours (${inHours(3)})` },
    {
      kind: "item",
      id: "reminder:evening",
      label: `This evening (${sharp(18)})`,
      disabled: reminderTime("reminder:evening", now) == null,
    },
    {
      kind: "item",
      id: "reminder:tomorrow",
      label: `Tomorrow (${sharp(9)})`,
    },
    {
      kind: "item",
      id: "reminder:next-week",
      label: `Next week (Mon ${sharp(9)})`,
    },
  ] satisfies ExplorerMenuItem[];
}
