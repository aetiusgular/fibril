// Ported from OpenWork, packages/artifacts/src/artifact.ts at b998d4a.
// Copyright (c) 2026 Different AI. MIT License, see NOTICE.
import { leafName } from "../../files/model/fileName";

/** What a file is, in the words the library shows. */
export type LibraryKind =
  | "page"
  | "note"
  | "document"
  | "pdf"
  | "spreadsheet"
  | "presentation"
  | "image"
  | "video"
  | "audio"
  | "text";

export const LIBRARY_KIND_LABELS: Record<LibraryKind, string> = {
  page: "Web page",
  note: "Note",
  document: "Document",
  pdf: "PDF",
  spreadsheet: "Spreadsheet",
  presentation: "Presentation",
  image: "Image",
  video: "Video",
  audio: "Audio",
  text: "Text",
};

const EXTENSIONS: Record<string, LibraryKind> = {
  ...of("page", "html htm"),
  ...of("note", "md mdx markdown"),
  ...of("document", "docx rst adoc"),
  ...of("pdf", "pdf"),
  ...of("spreadsheet", "csv tsv xlsx"),
  ...of("presentation", "pptx potx"),
  ...of("image", "png jpg jpeg gif webp"),
  ...of("video", "mp4 mov webm m4v"),
  ...of("audio", "mp3 wav m4a ogg"),
  ...of("text", "txt"),
};

function of(kind: LibraryKind, extensions: string) {
  return Object.fromEntries(extensions.split(" ").map((ext) => [ext, kind]));
}

/** Undefined for source code and configuration, which are work, not results. */
export function libraryKind(path: string): LibraryKind | undefined {
  const extension = /.\.([A-Za-z0-9]+)$/.exec(leafName(path))?.[1];
  const kind = extension && EXTENSIONS[extension.toLowerCase()];
  return kind || undefined;
}
