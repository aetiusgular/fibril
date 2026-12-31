import { LAYER } from "../../shared/lib/layers";
import { holdOffer, takeBack, useOffer } from "./undo";

export function UndoToast() {
  const offer = useOffer();
  if (!offer) return null;
  return (
    <div role="status" key={offer.id} onPointerEnter={() => holdOffer(true)} onPointerLeave={() => holdOffer(false)} onFocus={() => holdOffer(true)} onBlur={() => holdOffer(false)} style={{ zIndex: LAYER.popover }} className="fixed bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-xl border border-cs-line bg-cs-raised py-1.5 pl-4 pr-1.5 text-[13px] text-cs-text shadow-lg">
      {offer.text}
      <button type="button" onClick={takeBack} className="h-7 cursor-default rounded-lg bg-cs-selected px-2.5 font-medium outline-none hover:bg-cs-line focus-visible:ring-1 focus-visible:ring-cs-local">Undo</button>
    </div>
  );
}
