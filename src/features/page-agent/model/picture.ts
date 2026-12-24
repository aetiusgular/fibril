/** The longest side of a picture for a model. More pixels cost more and are scaled down there anyway. */
const LONGEST = 1280;
const QUALITY = 0.82;

/**
 * A page's picture as a model wants it: not larger than it can use, and
 * without the parts nobody asked for. `cut` is in the page's own pixels, out
 * of `view`, which is all that the picture shows.
 */
export async function smallPicture(
  bytes: ArrayBuffer,
  cut?: { left: number; top: number; width: number; height: number },
  view?: { width: number; height: number },
): Promise<{ data: string; mimeType: string }> {
  const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  try {
    const scale = view ? image.width / view.width : 1;
    const from = cut ? { x: Math.max(0, cut.left * scale), y: Math.max(0, cut.top * scale), w: cut.width * scale, h: cut.height * scale } : { x: 0, y: 0, w: image.width, h: image.height };
    const w = Math.max(1, Math.min(from.w, image.width - from.x));
    const h = Math.max(1, Math.min(from.h, image.height - from.y));
    // Never larger than it was on the screen.
    const by = Math.min(1 / scale, LONGEST / Math.max(w, h), 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * by));
    canvas.height = Math.max(1, Math.round(h * by));
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("No picture could be made.");
    pen.imageSmoothingQuality = "high";
    pen.drawImage(image, from.x, from.y, w, h, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", QUALITY);
    return { data: url.slice(url.indexOf(",") + 1), mimeType: "image/jpeg" };
  } finally {
    image.close();
  }
}
