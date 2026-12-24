// A small page of the kind an agent is sent to look at. React owns its fields,
// so a value that is only written into the DOM does not count here.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

declare global { interface Window { seen: string[] } }
window.seen = [];
const note = (what: string) => void window.seen.push(what);

function Badge() {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!host.current || host.current.shadowRoot) return;
    const root = host.current.attachShadow({ mode: "open" });
    root.innerHTML = '<button id="inner">Inside a component</button><slot></slot>';
    root.querySelector("button")!.addEventListener("click", () => note("inner button"));
  }, []);
  return <span ref={host}><b>given from outside</b></span>;
}

function Orders() {
  const [name, setName] = useState("");
  const [size, setSize] = useState("m");
  const [gift, setGift] = useState(false);
  const [sent, setSent] = useState("");
  const [open, setOpen] = useState(false);
  const [covered, setCovered] = useState(false);
  const [rows, setRows] = useState(2);
  return (
    <>
      <header><nav aria-label="Site"><a href="/tests/browser/page-agent.html?page=two">Second page</a> <a href="https://example.com/a">Elsewhere</a></nav></header>
      <main>
        <h1>Your orders</h1>
        <p>Two <b>open</b> orders, see <a href="#help">the help</a> for more.</p>
        <form onSubmit={(event) => { event.preventDefault(); setSent(`${name}, ${size}, ${gift ? "gift" : "no gift"}`); }}>
          <label>Name <input value={name} onChange={(event) => setName(event.target.value)} required /></label>
          <label htmlFor="secret">Password</label><input id="secret" type="password" defaultValue="hunter2" />
          <label>Size <select value={size} onChange={(event) => setSize(event.target.value)}><option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option></select></label>
          <label><span className="box"><input type="checkbox" checked={gift} onChange={(event) => setGift(event.target.checked)} /></span> As a gift</label>
          <textarea aria-label="Note" defaultValue="" onChange={(event) => note(`note ${event.target.value}`)} />
          <input type="date" aria-label="Day" onChange={(event) => note(`day ${event.target.value}`)} />
          <input type="file" aria-label="Receipt" />
          <button disabled={!name}>Order</button>
        </form>
        {sent ? <p role="status">Ordered: {sent}</p> : null}
        <div className="chip" onClick={() => { note("chip"); setRows(rows + 1); }}>More rows</div>
        <div className="chip" onDoubleClick={() => note("twice")} onContextMenu={(event) => { event.preventDefault(); note("menu"); }}>Try both</div>
        <div contentEditable suppressContentEditableWarning aria-label="Letter" onInput={(event) => note(`letter ${event.currentTarget.innerText.trim()}`)}>Dear all</div>
        <table><caption>Open orders</caption><tbody>
          <tr><th>Item</th><th>State</th></tr>
          {Array.from({ length: rows }, (_, index) => <tr key={index}><td>Kettle {index + 1}</td><td>On its way</td></tr>)}
        </tbody></table>
        <Badge />
        <button onClick={() => setOpen(true)}>Open the dialog</button>
        <button onClick={() => { setCovered(true); window.setTimeout(setCovered, 60_000, false); }}>Cover everything</button>
        {open ? <dialog ref={(dialog) => { if (dialog && !dialog.open) dialog.showModal(); }} onClose={() => setOpen(false)} aria-label="Sure?"><p>Really?</p><button onClick={() => { note("yes"); setOpen(false); }}>Yes, really</button></dialog> : null}
        {covered ? <div className="cover" role="alertdialog" aria-label="Cookies"><button onClick={() => setCovered(false)}>Accept</button></div> : null}
        <span hidden>Never shown</span><span aria-hidden="true">Only for show</span><i style={{ visibility: "hidden" }}>Not seen</i>
        <iframe title="Frame" srcDoc="<button onclick=&quot;parent.seen.push('framed')&quot;>In a frame</button>" />
        <button className="far" onMouseEnter={() => note("over")} onClick={(event) => note(`far ${event.isTrusted}`)}>Far below</button>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Orders />);
