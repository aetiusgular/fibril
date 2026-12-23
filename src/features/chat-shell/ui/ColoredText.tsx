import { memo } from "react";
import { coloredText } from "../model/commandText";

/** Command output with the colors the program gave it. */
export const ColoredText = memo(function ColoredText({ text }: { text: string }) {
  return coloredText(text).map((part, at) => (part.color || part.bold || part.dim ? <span key={at} style={{ color: part.color, fontWeight: part.bold ? 600 : undefined, opacity: part.dim ? 0.7 : undefined }}>{part.text}</span> : part.text));
});
