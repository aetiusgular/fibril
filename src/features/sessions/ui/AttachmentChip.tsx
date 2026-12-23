import { useState, type ReactNode } from "react";
import { X } from "../../../shared/ui/icons";
import { attachmentPreviewSrc, isAttachmentFolder } from "../model/attachments";
import type { Attachment } from "../model/session";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import { ImageLightbox } from "../../../shared/ui/ImageLightbox";
import { useToolImage, useToolImageThumbnail } from "../../tool-images/ui/useToolImage";

type Props = {
  attachment: Attachment;
  onRemove?: () => void;
  /** A sent image shown large on its own, like a photo in a messaging app. */
  photo?: boolean;
  /** Opens a file that is still on disk. */
  onOpen?: (path: string) => void;
};

export function AttachmentChip({ attachment, onRemove, photo = false, onOpen }: Props) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const own = attachmentPreviewSrc(attachment);
  // Opened again after a restart, the chat has the copy it kept.
  const kept = attachment.kind === "image" && !own ? attachment.kept : undefined;
  const small = useToolImageThumbnail(kept ?? "", !!kept);
  const large = useToolImage(kept && (photo || previewOpen) ? kept : null);
  const preview = own ?? (photo ? large.url : undefined) ?? small.url;
  const image = attachment.kind === "image" && preview;

  return (
    <>
      <div
        className={`group relative flex min-w-0 items-center gap-1.5 rounded-md ${
          image ? "" : "bg-content/10 py-0.5 pl-1 pr-1"
        }`}
        title={attachment.path ?? attachment.name}
      >
        {image ? (
          <button
            type="button"
            aria-label={`Open ${attachment.name} full screen`}
            title={`Open ${attachment.name} full screen`}
            onClick={(event) => {
              event.stopPropagation();
              setPreviewOpen(true);
            }}
            className={`${photo ? "min-w-0 rounded-2xl" : "shrink-0 rounded-lg"} cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent`}
          >
            <img
              src={preview}
              alt=""
              draggable={false}
              className={
                photo
                  ? "block max-h-60 max-w-60 rounded-2xl object-cover"
                  : "size-9 rounded-lg object-cover"
              }
            />
          </button>
        ) : (
          <Name
            onClick={
              onOpen && attachment.path && !isAttachmentFolder(attachment)
                ? () => onOpen(attachment.path!)
                : undefined
            }
          >
            <span className="grid size-5 shrink-0 place-items-center">
              <FileTypeIcon
                name={attachment.name}
                isDir={isAttachmentFolder(attachment)}
                size={16}
              />
            </span>
            <span className="min-w-0 max-w-[140px] truncate leading-label text-[11px] text-content/80">
              {attachment.name}
            </span>
          </Name>
        )}
        {onRemove ? (
          <button
            type="button"
            title="Remove"
            aria-label={`Remove ${attachment.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
            className={`grid shrink-0 place-items-center rounded-full text-content/70 hover:bg-content/15 hover:text-content ${
              image
                ? "absolute -right-1 -top-1 size-5 bg-content/20 opacity-100 shadow-sm backdrop-blur-sm"
                : "size-4 text-content/40"
            }`}
          >
            <X className="size-3" strokeWidth={2} />
          </button>
        ) : null}
      </div>
      {image && previewOpen ? (
        <ImageLightbox
          src={own ?? large.url ?? preview}
          alt={attachment.name}
          onClose={() => setPreviewOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The file's mark and name, as a button when it can be opened. */
function Name({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  if (!onClick) return <>{children}</>;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="flex min-w-0 cursor-default items-center gap-1.5 rounded hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
    >
      {children}
    </button>
  );
}
