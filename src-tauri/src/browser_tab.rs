//! Web pages in a tab. Each page is a window of its own without a frame, a
//! child of the app's window, laid exactly over the tab's empty space. The
//! app's own page cannot show most sites (they refuse to be framed), and a
//! page here is a real top-level page with its own cookies and history.
//!
//! A page never gets the app's commands: no capability names these windows,
//! and `lib.rs` turns away every call from a `page-` label besides.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
#[cfg(not(target_os = "linux"))]
use tauri::webview::DownloadEvent;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};
use url::Url;

pub const PAGE_PREFIX: &str = "page-";
const EVENT: &str = "browser-tab";

/// The tab's space in CSS pixels, and how wide the app's page is in them.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
pub struct Place {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport: f64,
    /// How large the page is drawn. Below 1 it is laid out for a wider screen.
    #[serde(default = "full")]
    zoom: f64,
}
fn full() -> f64 {
    1.0
}

struct Page {
    parent: String,
    place: Option<Place>,
    /// Its web view, by which WebKit names the page when it reports.
    #[cfg(not(target_os = "windows"))]
    view: usize,
}

#[derive(Default)]
pub struct Pages(Mutex<HashMap<String, Page>>);

#[derive(Clone, Default, Serialize)]
struct PageEvent {
    id: String,
    /// `asked` (an address was sent for), `loading` (it answered), `loaded`,
    /// `stopped`, `failed`, `title`, `open` (a link that wants a new tab),
    /// `download` or `dialog`.
    kind: &'static str,
    value: String,
    /// Sent with `loading`, `loaded` and `title`, where the platform tells.
    at: Option<At>,
    /// Sent with `failed`.
    #[serde(skip_serializing_if = "Option::is_none")]
    why: Option<Why>,
    /// Sent with `dialog`.
    #[serde(skip_serializing_if = "Option::is_none")]
    ask: Option<Ask>,
}

/// What a page asks with `alert`, `confirm` or `prompt`, and who asks.
#[derive(Clone, Serialize)]
struct Ask {
    kind: &'static str,
    host: String,
    /// What stands in a prompt's field to begin with.
    preset: String,
}

/// Why an address did not open: the app's own word for it, and the system's account.
#[derive(Clone, Serialize)]
struct Why {
    cause: &'static str,
    text: String,
}

/// Where the page is, and whether it has a page to go back or forward to.
#[derive(Clone, Serialize)]
struct At {
    url: String,
    back: bool,
    forward: bool,
}

fn label(id: &str) -> Result<String, String> {
    let plain = !id.is_empty()
        && id.len() <= 64
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    plain
        .then(|| format!("{PAGE_PREFIX}{id}"))
        .ok_or_else(|| "Not a tab.".into())
}

/// Web addresses only. Never the app's own page, a file, or a script.
pub fn web_address(address: &str) -> Option<Url> {
    let url = Url::parse(address).ok()?;
    allowed(&url).then_some(url)
}
fn allowed(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host_str().is_some_and(|host| {
            // Tauri serves the app from these on Windows, and the ipc everywhere.
            !matches!(
                host,
                "tauri.localhost" | "ipc.localhost" | "asset.localhost"
            )
        })
}

fn say(app: &AppHandle, parent: &str, id: &str, kind: &'static str, value: String, at: Option<At>) {
    let id = id.to_string();
    let event = PageEvent {
        id,
        kind,
        value,
        at,
        ..Default::default()
    };
    let _ = app.emit_to(parent, EVENT, event);
}

#[cfg(not(target_os = "windows"))]
fn say_failed(app: &AppHandle, parent: &str, id: &str, value: String, why: Why) {
    let event = PageEvent {
        id: id.to_string(),
        kind: "failed",
        value,
        why: Some(why),
        ..Default::default()
    };
    let _ = app.emit_to(parent, EVENT, event);
}

/// The window a page belongs to, and its tab, by its web view.
#[cfg(not(target_os = "windows"))]
fn tab_of(app: &AppHandle, view: usize) -> Option<(String, String)> {
    let pages = app.try_state::<Pages>()?;
    let pages = pages.0.lock().unwrap();
    let (name, page) = pages.iter().find(|(_, page)| page.view == view)?;
    let id = name.trim_start_matches(PAGE_PREFIX).to_string();
    Some((page.parent.clone(), id))
}

/// Says it together with where the page is. Only the web view knows whether a
/// link or Back led to an address, so its own history is asked.
fn say_where(page: &WebviewWindow, parent: &str, id: &str, kind: &'static str, value: String) {
    let app = page.app_handle().clone();
    let url = page.url().map(|url| url.to_string()).unwrap_or_default();
    let (to, tab, text) = (parent.to_string(), id.to_string(), value.clone());
    let asked = page.with_webview(move |webview| {
        let at = steps(&webview).map(|(back, forward)| At { url, back, forward });
        say(&app, &to, &tab, kind, text, at);
    });
    if asked.is_err() {
        say(page.app_handle(), parent, id, kind, value, None);
    }
}

#[cfg(target_os = "linux")]
fn steps(webview: &tauri::webview::PlatformWebview) -> Option<(bool, bool)> {
    use webkit2gtk::WebViewExt;
    let view = webview.inner();
    Some((view.can_go_back(), view.can_go_forward()))
}

#[cfg(target_os = "macos")]
fn steps(webview: &tauri::webview::PlatformWebview) -> Option<(bool, bool)> {
    // SAFETY: Tauri runs this on the main thread, and `inner` is the page's WKWebView.
    unsafe {
        let view: &objc2_web_kit::WKWebView = &*webview.inner().cast();
        Some((view.canGoBack(), view.canGoForward()))
    }
}

#[cfg(target_os = "windows")]
fn steps(_webview: &tauri::webview::PlatformWebview) -> Option<(bool, bool)> {
    None
}

/// The app's word for one of Apple's errors, or `None` where nothing went wrong:
/// someone stopped the load, another took its place, or it became a download.
#[cfg(any(target_os = "macos", test))]
fn apple_cause(domain: &str, code: isize) -> Option<&'static str> {
    let cause = match (domain, code) {
        ("NSURLErrorDomain", -999) | ("WebKitErrorDomain", 102) => return None,
        ("NSURLErrorDomain", -1006 | -1003) => "unknown",
        ("NSURLErrorDomain", -1004) => "refused",
        ("NSURLErrorDomain", -1001) => "slow",
        ("NSURLErrorDomain", -1005) => "lost",
        ("NSURLErrorDomain", -1020..=-1018 | -1009) => "offline",
        ("NSURLErrorDomain", -1206..=-1201) => "unsafe",
        _ => "other",
    };
    Some(cause)
}

/// WebKit does not say which Safari it is, and sites then send pages made for
/// browsers long gone: Google's results without most of what is on them.
#[cfg(any(target_os = "macos", test))]
fn safari_name(version: &str) -> Option<String> {
    let plain = !version.is_empty()
        && version.len() < 12
        && version.bytes().all(|b| b.is_ascii_digit() || b == b'.');
    plain.then(|| {
        format!(
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
             (KHTML, like Gecko) Version/{version} Safari/605.1.15"
        )
    })
}

#[cfg(target_os = "macos")]
fn safari() -> Option<String> {
    use objc2_foundation::{ns_string, NSBundle, NSString};
    let safari = NSBundle::bundleWithPath(ns_string!("/Applications/Safari.app"))?;
    let version = safari.objectForInfoDictionaryKey(ns_string!("CFBundleShortVersionString"))?;
    safari_name(&version.downcast::<NSString>().ok()?.to_string())
}

/// What the library around the web view leaves out for a page. It does not hear
/// of loads that fail, it drops `alert`, `confirm` and `prompt`, and it gives
/// every site the microphone without a question. So the two delegates of a page
/// are turned into ones of classes that see to that and are the same in all else.
#[cfg(target_os = "macos")]
mod apple {
    use super::{apple_cause, say, say_failed, tab_of, Ask, PageEvent, Pages, Why, EVENT};
    use block2::{Block, RcBlock};
    use objc2::runtime::{AnyClass, AnyObject, Bool, ClassBuilder, NSObjectProtocol, Sel};
    use objc2::{msg_send, rc::Retained, sel};
    use objc2_foundation::{ns_string, NSError, NSInteger, NSString, NSURLRequest, NSURL};
    use objc2_web_kit::{WKFrameInfo, WKPermissionDecision, WKWebView};
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::sync::OnceLock;
    use tauri::{AppHandle, Emitter, Manager};

    static APP: OnceLock<AppHandle> = OnceLock::new();

    fn key(view: &WKWebView) -> usize {
        std::ptr::from_ref(view) as usize
    }

    /// The window the page belongs to, and its tab.
    fn tab(view: &WKWebView) -> Option<(&'static AppHandle, String, String)> {
        let app = APP.get()?;
        let (parent, id) = tab_of(app, key(view))?;
        Some((app, parent, id))
    }

    fn stopped(view: &WKWebView) {
        // SAFETY: WebKit calls on the main thread. Another load may be under way.
        if !unsafe { view.isLoading() } {
            if let Some((app, parent, id)) = tab(view) {
                say(app, &parent, &id, "stopped", String::new(), None);
            }
        }
    }

    extern "C-unwind" fn asked(_: &AnyObject, _: Sel, view: &WKWebView, _: *mut AnyObject) {
        if let Some((app, parent, id)) = tab(view) {
            say(app, &parent, &id, "asked", String::new(), None);
        }
    }

    /// The address never answered. The page before it is still there.
    extern "C-unwind" fn unanswered(
        _: &AnyObject,
        _: Sel,
        view: &WKWebView,
        _: *mut AnyObject,
        error: &NSError,
    ) {
        let Some(cause) = apple_cause(&error.domain().to_string(), error.code()) else {
            return stopped(view);
        };
        let Some((app, parent, id)) = tab(view) else {
            return;
        };
        let url = error
            .userInfo()
            .objectForKey(ns_string!("NSErrorFailingURLStringKey"))
            .and_then(|url| url.downcast::<NSString>().ok())
            .map(|url| url.to_string())
            .unwrap_or_default();
        let text = error.localizedDescription().to_string();
        say_failed(app, &parent, &id, url, Why { cause, text });
    }

    /// The rest of a page did not come. What is there stays.
    extern "C-unwind" fn broken_off(
        _: &AnyObject,
        _: Sel,
        view: &WKWebView,
        _: *mut AnyObject,
        _: &NSError,
    ) {
        stopped(view);
    }

    /// The question a page stands still for. WebKit wants each answered, once.
    enum Asked {
        Alert(RcBlock<dyn Fn()>),
        Confirm(RcBlock<dyn Fn(Bool)>),
        Prompt(RcBlock<dyn Fn(*mut NSString)>),
    }
    thread_local! {
        /// By web view. WebKit asks on the main thread, and is answered there.
        static ASKED: RefCell<HashMap<usize, Asked>> = RefCell::default();
    }

    /// Hands the answer to the page, if it waits for one.
    pub fn answer(view: &WKWebView, yes: bool, text: &str) {
        match ASKED.with_borrow_mut(|asked| asked.remove(&key(view))) {
            Some(Asked::Alert(done)) => done.call(()),
            Some(Asked::Confirm(done)) => done.call((Bool::new(yes),)),
            Some(Asked::Prompt(done)) => {
                let text = yes.then(|| NSString::from_str(text));
                let text = text.as_deref().map_or(std::ptr::null_mut(), |text| {
                    std::ptr::from_ref(text).cast_mut()
                });
                done.call((text,));
            }
            None => {}
        }
    }

    fn ask(
        view: &WKWebView,
        kind: &'static str,
        text: &NSString,
        preset: Option<&NSString>,
        frame: &WKFrameInfo,
        asked: Asked,
    ) {
        // A frame of another site can ask while the page already waits.
        answer(view, false, "");
        ASKED.with_borrow_mut(|all| all.insert(key(view), asked));
        let Some((app, parent, id)) = tab(view) else {
            return answer(view, false, "");
        };
        // SAFETY: WebKit hands over a frame it keeps alive for this call.
        let host = unsafe { frame.securityOrigin().host() }.to_string();
        let preset = preset.map(|text| text.to_string()).unwrap_or_default();
        let event = PageEvent {
            id,
            kind: "dialog",
            value: text.to_string(),
            ask: Some(Ask { kind, host, preset }),
            ..Default::default()
        };
        if app.emit_to(parent, EVENT, event).is_err() {
            answer(view, false, "");
        }
    }

    extern "C-unwind" fn alert(
        _: &AnyObject,
        _: Sel,
        view: &WKWebView,
        text: &NSString,
        frame: &WKFrameInfo,
        done: &Block<dyn Fn()>,
    ) {
        ask(view, "alert", text, None, frame, Asked::Alert(done.copy()));
    }

    extern "C-unwind" fn confirm(
        _: &AnyObject,
        _: Sel,
        view: &WKWebView,
        text: &NSString,
        frame: &WKFrameInfo,
        done: &Block<dyn Fn(Bool)>,
    ) {
        ask(
            view,
            "confirm",
            text,
            None,
            frame,
            Asked::Confirm(done.copy()),
        );
    }

    extern "C-unwind" fn prompt(
        _: &AnyObject,
        _: Sel,
        view: &WKWebView,
        text: &NSString,
        preset: Option<&NSString>,
        frame: &WKFrameInfo,
        done: &Block<dyn Fn(*mut NSString)>,
    ) {
        ask(
            view,
            "prompt",
            text,
            preset,
            frame,
            Asked::Prompt(done.copy()),
        );
    }

    /// The app itself may use the microphone, for voice input. A site has to ask,
    /// and WebKit does so in its own words.
    extern "C-unwind" fn capture(
        _: &AnyObject,
        _: Sel,
        _: &WKWebView,
        _: *mut AnyObject,
        _: *mut AnyObject,
        _: NSInteger,
        decide: &Block<dyn Fn(WKPermissionDecision)>,
    ) {
        decide.call((WKPermissionDecision::Prompt,));
    }

    fn loads(base: &AnyClass) -> &'static AnyClass {
        static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
        CLASS.get_or_init(|| {
            let mut class =
                ClassBuilder::new(c"FibrilPageLoads", base).expect("no other class has this name");
            // SAFETY: these are the types WebKit gives for these calls.
            unsafe {
                class.add_method(
                    sel!(webView:didStartProvisionalNavigation:),
                    asked as extern "C-unwind" fn(_, _, _, _),
                );
                class.add_method(
                    sel!(webView:didFailProvisionalNavigation:withError:),
                    unanswered as extern "C-unwind" fn(_, _, _, _, _),
                );
                class.add_method(
                    sel!(webView:didFailNavigation:withError:),
                    broken_off as extern "C-unwind" fn(_, _, _, _, _),
                );
            }
            class.register()
        })
    }

    fn asks(base: &AnyClass) -> &'static AnyClass {
        static CLASS: OnceLock<&'static AnyClass> = OnceLock::new();
        CLASS.get_or_init(|| {
            let mut class =
                ClassBuilder::new(c"FibrilPageAsks", base).expect("no other class has this name");
            // SAFETY: these are the types WebKit gives for these calls.
            unsafe {
                class.add_method(
                    sel!(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:),
                    alert as extern "C-unwind" fn(_, _, _, _, _, _),
                );
                class.add_method(
                    sel!(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:),
                    confirm as extern "C-unwind" fn(_, _, _, _, _, _),
                );
                class.add_method(
                    sel!(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:),
                    prompt as extern "C-unwind" fn(_, _, _, _, _, _, _),
                );
                class.add_method(
                    sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:),
                    capture as extern "C-unwind" fn(_, _, _, _, _, _, _),
                );
            }
            class.register()
        })
    }

    pub fn load(view: &WKWebView, url: &str) {
        let Some(url) = NSURL::URLWithString(&NSString::from_str(url)) else {
            return;
        };
        // SAFETY: on the main thread, where Tauri runs this.
        unsafe { view.loadRequest(&NSURLRequest::requestWithURL(&url)) };
    }

    /// Ends the page itself, and with it whatever runs or plays there. Closing
    /// its window is not enough: each call of `with_webview` counts one more use
    /// of the web view and never takes it back (tauri-runtime-wry 2.11.4,
    /// `WebviewMessage::WithWebview`), so the web view outlives its window.
    pub fn end(view: &WKWebView) {
        // SAFETY: on the main thread. `_close` is WebKit's own and not in its
        // public headers, so it is asked for first; it takes nothing and
        // returns nothing. Without it the page gives way to an empty one. The
        // delegates go first, since WebKit asks a delegate that is gone for
        // leave to load, and then waits for good.
        unsafe {
            if view.respondsToSelector(sel!(_close)) {
                let _: () = msg_send![view, _close];
                return;
            }
            view.setNavigationDelegate(None);
            view.setUIDelegate(None);
        }
        load(view, "about:blank");
    }

    extern "C-unwind" fn first_click(_: &AnyObject, _: Sel, _: *mut AnyObject) -> Bool {
        // AppKit asks on the main thread, before the click brings the app to the front.
        let front = objc2::MainThreadMarker::new()
            .is_some_and(|main| objc2_app_kit::NSApplication::sharedApplication(main).isActive());
        Bool::new(front)
    }

    /// A page is a window of its own, so a click on the app's bar after one on
    /// the page, or the other way round, only brought that window to the front
    /// and did nothing else. Within the app that click counts. From another app
    /// it does not, as everywhere on a Mac.
    fn let_first_click_count(view: &WKWebView) {
        static ONCE: std::sync::Once = std::sync::Once::new();
        let object: &AnyObject = view;
        ONCE.call_once(|| {
            // Every web view here is of the one class that the library around it
            // makes, which answers this question with a fixed value.
            if let Some(method) = AnyClass::get(c"WryWebView")
                .or(Some(object.class()))
                .and_then(|class| class.instance_method(sel!(acceptsFirstMouse:)))
            {
                // SAFETY: the same arguments and answer as the method it replaces.
                unsafe {
                    method.set_implementation(std::mem::transmute::<
                        extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> Bool,
                        objc2::runtime::Imp,
                    >(first_click));
                }
            }
        });
    }

    pub fn watch(app: &AppHandle, name: &str, view: &WKWebView, url: &str) {
        let _ = APP.set(app.clone());
        let_first_click_count(view);
        if let Some(page) = app.state::<Pages>().0.lock().unwrap().get_mut(name) {
            page.view = key(view);
        }
        // SAFETY: on the main thread. The new classes derive from the delegates'
        // own and add methods only, no data. WebKit asks a delegate only once
        // what it answers to, so each is set anew.
        unsafe {
            if let Some(delegate) = view.navigationDelegate() {
                let object: &AnyObject = &*Retained::as_ptr(&delegate).cast();
                AnyObject::set_class(object, loads(object.class()));
                view.setNavigationDelegate(None);
                view.setNavigationDelegate(Some(&delegate));
            }
            if let Some(delegate) = view.UIDelegate() {
                let object: &AnyObject = &*Retained::as_ptr(&delegate).cast();
                AnyObject::set_class(object, asks(object.class()));
                view.setUIDelegate(None);
                view.setUIDelegate(Some(&delegate));
            }
            // The first load can have failed before anyone could hear of it.
            if !view.isLoading() && view.URL().is_none() {
                load(view, url);
            }
        }
    }
}

/// The app's word for an error of WebKitGTK's, or `None` where nothing went wrong.
#[cfg(target_os = "linux")]
fn gtk_cause(error: &gio::glib::Error) -> Option<&'static str> {
    use gio::prelude::NetworkMonitorExt;
    use gio::IOErrorEnum as Io;
    use webkit2gtk::{NetworkError, PolicyError};
    if error.matches(NetworkError::Cancelled)
        || error.matches(PolicyError::FrameLoadInterruptedByPolicyChange)
    {
        return None;
    }
    // WebKit's own number for a load that took too long.
    if error.matches(NetworkError::__Unknown(-1001)) {
        return Some("slow");
    }
    let cause = match error.kind() {
        // An address that does not answer within ten seconds is reported as
        // cancelled. A load someone stops has an error of WebKit's own.
        Some(Io::TimedOut | Io::Cancelled) => "slow",
        Some(Io::ConnectionRefused) => "refused",
        Some(Io::BrokenPipe | Io::PartialInput) => "lost",
        Some(Io::HostNotFound | Io::HostUnreachable | Io::NetworkUnreachable) => "unknown",
        _ if error.is::<gio::ResolverError>() => "unknown",
        _ if error.is::<gio::TlsError>() => "unsafe",
        _ => "other",
    };
    if cause == "unknown" && !gio::NetworkMonitor::default().is_network_available() {
        return Some("offline");
    }
    Some(cause)
}

#[cfg(target_os = "linux")]
fn view_key(view: &webkit2gtk::WebView) -> usize {
    use gio::glib::translate::ToGlibPtr;
    let pointer: *mut webkit2gtk::ffi::WebKitWebView = view.to_glib_none().0;
    pointer as usize
}

#[cfg(target_os = "linux")]
thread_local! {
    /// The question each page stands still for, by web view. WebKit asks on
    /// the main thread, and is answered there.
    static ASKED: std::cell::RefCell<std::collections::HashMap<usize, webkit2gtk::ScriptDialog>> =
        std::cell::RefCell::default();
}

/// Hands the answer to the page, if it waits for one.
#[cfg(target_os = "linux")]
fn answer(view: &webkit2gtk::WebView, yes: bool, text: &str) {
    use webkit2gtk::ScriptDialogType as Kind;
    let Some(dialog) = ASKED.with_borrow_mut(|asked| asked.remove(&view_key(view))) else {
        return;
    };
    match dialog.dialog_type() {
        Kind::Confirm => dialog.confirm_set_confirmed(yes),
        // Without a text the page is told that nobody answered.
        Kind::Prompt if yes => dialog.prompt_set_text(text),
        _ => {}
    }
    dialog.close();
}

/// A page's questions go to its tab, where the person or an agent answers.
#[cfg(target_os = "linux")]
fn hear_questions(app: AppHandle, parent: String, id: String, view: &webkit2gtk::WebView) {
    use webkit2gtk::{ScriptDialogType as Kind, WebViewExt};
    view.connect_script_dialog(move |view, dialog| {
        let kind = match dialog.dialog_type() {
            Kind::Alert => "alert",
            Kind::Confirm => "confirm",
            Kind::Prompt => "prompt",
            // Someone who leaves a page means it.
            Kind::BeforeUnloadConfirm => {
                dialog.confirm_set_confirmed(true);
                return true;
            }
            _ => return false,
        };
        answer(view, false, "");
        ASKED.with_borrow_mut(|all| all.insert(view_key(view), dialog.clone()));
        let host = view
            .uri()
            .and_then(|url| url::Url::parse(&url).ok())
            .and_then(|url| url.host_str().map(str::to_owned))
            .unwrap_or_default();
        let preset = match kind {
            "prompt" => dialog.prompt_get_default_text().unwrap_or_default().into(),
            _ => String::new(),
        };
        let event = PageEvent {
            id: id.clone(),
            kind: "dialog",
            value: dialog.message().unwrap_or_default().into(),
            ask: Some(Ask { kind, host, preset }),
            ..Default::default()
        };
        if app.emit_to(parent.as_str(), EVENT, event).is_err() {
            answer(view, false, "");
        }
        true
    });
}

/// Hears of loads that fail, before WebKitGTK puts a page of its own there.
#[cfg(target_os = "linux")]
fn watch(
    app: AppHandle,
    parent: String,
    id: String,
    view: &webkit2gtk::WebView,
    missed: Arc<AtomicBool>,
) {
    use gio::glib::object::{Cast, ObjectExt};
    use webkit2gtk::{
        DownloadExt, LoadEvent, PolicyDecisionExt, PolicyDecisionType, ResponsePolicyDecision,
        ResponsePolicyDecisionExt, URIRequestExt, WebContextExt, WebViewExt,
    };
    unlock(view);
    hear_questions(app.clone(), parent.clone(), id.clone(), view);
    if let Some(page) = app
        .state::<Pages>()
        .0
        .lock()
        .unwrap()
        .get_mut(&format!("{PAGE_PREFIX}{id}"))
    {
        page.view = view_key(view);
    }
    // Pages share a context, which reports the downloads of all of them. The
    // library would hand every one to the tab that opened first. The context
    // goes with the last page, so each new one is listened to once.
    if let Some(context) = view.context() {
        const HEARD: &str = "fibril-downloads";
        // SAFETY: the name is used here alone, and only ever for this type.
        let heard = unsafe { context.data::<bool>(HEARD) }.is_some();
        if !heard {
            // SAFETY: as above.
            unsafe { context.set_data(HEARD, true) };
            let app = app.clone();
            context.connect_download_started(move |_, download| {
                let Some(view) = download.web_view() else {
                    return;
                };
                if let Some((parent, id)) = tab_of(&app, view_key(&view)) {
                    let url = download.request().and_then(|request| request.uri());
                    say(
                        &app,
                        &parent,
                        &id,
                        "download",
                        url.unwrap_or_default().to_string(),
                        None,
                    );
                    download.cancel();
                }
            });
        }
    }
    // What it cannot show it drops without a word.
    let (app_, parent_, id_) = (app.clone(), parent.clone(), id.clone());
    view.connect_decide_policy(move |_, decision, kind| {
        let Some(answer) = decision.downcast_ref::<ResponsePolicyDecision>() else {
            return false;
        };
        if kind != PolicyDecisionType::Response
            || answer.is_mime_type_supported()
            || !answer.is_main_frame_main_resource()
        {
            return false;
        }
        let url = answer.request().and_then(|request| request.uri());
        say(
            &app_,
            &parent_,
            &id_,
            "download",
            url.unwrap_or_default().to_string(),
            None,
        );
        decision.ignore();
        true
    });
    let (app_, parent_, id_) = (app.clone(), parent.clone(), id.clone());
    let missed_ = missed.clone();
    view.connect_load_changed(move |_, event| {
        if event == LoadEvent::Started {
            // Without an address, the end of a failed load is not passed on.
            missed_.store(false, Ordering::Relaxed);
            say(&app_, &parent_, &id_, "asked", String::new(), None);
        }
    });
    let (app_, parent_, id_) = (app.clone(), parent.clone(), id.clone());
    view.connect_load_failed(move |view, event, url, error| {
        // The rest of a page did not come. What is there stays.
        if event == LoadEvent::Committed {
            return true;
        }
        missed.store(true, Ordering::Relaxed);
        if let Some(cause) = gtk_cause(error) {
            let text = error.message().to_string();
            say_failed(&app_, &parent_, &id_, url.to_string(), Why { cause, text });
        } else if !view.is_loading() {
            say(&app_, &parent_, &id_, "stopped", String::new(), None);
        }
        true
    });
    view.connect_web_process_terminated(move |view, _| {
        let url = view.uri().unwrap_or_default().to_string();
        let (cause, text) = ("crashed", String::new());
        say_failed(&app, &parent, &id, url, Why { cause, text });
    });
}

/// Where the page goes on the screen, in real pixels.
fn frame(
    place: Place,
    inner: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let factor = if place.viewport > 0.0 {
        f64::from(size.width) / place.viewport
    } else {
        1.0
    };
    let at = |value: f64| (value * factor).round();
    // The far edges are rounded, not the size, so there is never a gap.
    let (left, top) = (at(place.x), at(place.y));
    let (right, bottom) = (at(place.x + place.width), at(place.y + place.height));
    (
        PhysicalPosition::new(inner.x + left as i32, inner.y + top as i32),
        PhysicalSize::new(
            (right - left).max(1.0) as u32,
            (bottom - top).max(1.0) as u32,
        ),
    )
}

fn lay(parent: &Window, page: &WebviewWindow, place: Place) {
    let (Ok(inner), Ok(size)) = (parent.inner_position(), parent.inner_size()) else {
        return;
    };
    let (position, size) = frame(place, inner, size);
    #[cfg(target_os = "linux")]
    hold(page, size);
    let _ = page.set_size(size);
    let _ = page.set_position(position);
}

/// GTK makes a window nobody can resize by hand as large as what is in it would
/// like, and a web view would like to show its whole page
/// (https://bugs.webkit.org/show_bug.cgi?id=156835). So as far as GTK knows this
/// one can be resized, to the one size its tab has.
#[cfg(target_os = "linux")]
fn hold(page: &WebviewWindow, size: PhysicalSize<u32>) {
    use gtk::{gdk, prelude::*};
    let size = size.to_logical::<i32>(page.scale_factor().unwrap_or(1.0));
    let _ = page.with_webview(move |webview| {
        let Some(window) = window_of(&webview.inner()) else {
            return;
        };
        let (width, height) = (size.width, size.height);
        let only = gdk::Geometry::new(
            width,
            height,
            width,
            height,
            0,
            0,
            0,
            0,
            0.0,
            0.0,
            gdk::Gravity::NorthWest,
        );
        let hints = gdk::WindowHints::MIN_SIZE | gdk::WindowHints::MAX_SIZE;
        window.set_geometry_hints(None::<&gtk::Widget>, Some(&only), hints);
    });
}

#[cfg(target_os = "linux")]
fn window_of(view: &webkit2gtk::WebView) -> Option<gtk::Window> {
    use gtk::prelude::*;
    view.toplevel()?.downcast().ok()
}

/// Lets GTK resize the page's window, and nobody else: the libraries around it
/// would start a resize at its edges, which are a page's text and scroll bar.
#[cfg(target_os = "linux")]
fn unlock(view: &webkit2gtk::WebView) {
    use gtk::glib::{gobject_ffi, translate::IntoGlib};
    use gtk::prelude::*;
    let Some(window) = window_of(view) else {
        return;
    };
    window.set_resizable(true);
    for widget in [window.upcast_ref::<gtk::Widget>(), view.upcast_ref()] {
        for signal in [
            c"button-press-event",
            c"motion-notify-event",
            c"touch-event",
        ] {
            // SAFETY: both widgets are alive, and only handlers someone connected go.
            unsafe {
                let id = gobject_ffi::g_signal_lookup(signal.as_ptr(), widget.type_().into_glib());
                gobject_ffi::g_signal_handlers_disconnect_matched(
                    widget.as_ptr().cast(),
                    gobject_ffi::G_SIGNAL_MATCH_ID,
                    id,
                    0,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
            }
        }
    }
    // The two buttons at the side of a mouse, as in any browser.
    view.connect_button_press_event(|view, event| {
        use webkit2gtk::WebViewExt;
        match event.button() {
            8 => view.go_back(),
            9 => view.go_forward(),
            _ => return gtk::glib::Propagation::Proceed,
        }
        gtk::glib::Propagation::Stop
    });
}

/// Opens the page, or sends an open one to another address.
#[tauri::command]
pub async fn browser_tab_open(
    window: WebviewWindow,
    pages: State<'_, Pages>,
    id: String,
    url: String,
) -> Result<(), String> {
    let app = window.app_handle().clone();
    let name = label(&id)?;
    let url = web_address(&url).ok_or("Only web addresses open here.")?;
    if let Some(page) = app.get_webview_window(&name) {
        // A page that waits for an answer goes nowhere.
        #[cfg(target_os = "macos")]
        with_page(&page, |view| apple::answer(view, false, "")).map_err(|e| e.to_string())?;
        return page.navigate(url).map_err(|e| e.to_string());
    }
    let parent = window.label().to_string();
    let event = |kind: &'static str| {
        let (app, parent, id) = (app.clone(), parent.clone(), id.clone());
        move |value: String| say(&app, &parent, &id, kind, value, None)
    };
    let opened = event("open");
    #[cfg(not(target_os = "linux"))]
    let download = event("download");
    let at = |kind: &'static str| {
        let (parent, id) = (parent.clone(), id.clone());
        move |page: &WebviewWindow, value: String| say_where(page, &parent, &id, kind, value)
    };
    let (loading, loaded, title) = (at("loading"), at("loaded"), at("title"));
    // Set on Linux, where a load that failed is reported as finished as well.
    let missed = Arc::new(AtomicBool::new(false));
    let missed_ = missed.clone();
    pages.0.lock().unwrap().insert(
        name.clone(),
        Page {
            parent: parent.clone(),
            place: None,
            #[cfg(not(target_os = "windows"))]
            view: 0,
        },
    );
    let page = WebviewWindowBuilder::new(&app, &name, WebviewUrl::External(url.clone()))
        .title("Page")
        .parent(&window)
        .map_err(|e| e.to_string())?
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        // Until its tab is on screen. An agent can work in it before that.
        .inner_size(1280.0, 800.0)
        // Far away until it has its place, see below.
        .position(-20_000.0, -20_000.0)
        .on_navigation(|url| {
            allowed(url) || url.as_str() == "about:blank" || url.scheme() == "blob"
        })
        .on_new_window(move |url, _| {
            if allowed(&url) {
                opened(url.to_string());
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |page, payload| {
            let url = payload.url().to_string();
            match payload.event() {
                PageLoadEvent::Started => loading(&page, url),
                PageLoadEvent::Finished if missed_.swap(false, Ordering::Relaxed) => {}
                PageLoadEvent::Finished => loaded(&page, url),
            }
        })
        .on_document_title_changed(move |page, text| title(&page, text));
    #[cfg(target_os = "macos")]
    let page = page.data_store_identifier(STORE);
    #[cfg(not(target_os = "macos"))]
    let page = page.data_directory(store(&app)?);
    #[cfg(not(target_os = "linux"))]
    let page = page.on_download(move |_, event| {
        if let DownloadEvent::Requested { url, .. } = event {
            download(url.to_string());
        }
        false
    });
    #[cfg(target_os = "macos")]
    let page = match safari() {
        Some(name) => page.user_agent(&name),
        None => page,
    };
    let entry = name.clone();
    let built = page.build().and_then(|page| {
        // macOS puts a window on screen when it becomes another's child, also
        // one made invisible. A page that never loaded stayed there as a
        // white sheet over the whole app.
        tuck(&page)?;
        #[cfg(target_os = "macos")]
        let watching = with_page(&page, move |view| {
            apple::watch(&app, &name, view, url.as_str());
        });
        #[cfg(target_os = "linux")]
        let watching = page.with_webview(move |webview| {
            watch(app, parent, id, &webview.inner(), missed);
        });
        // WebView2 shows a page of its own that says what went wrong.
        #[cfg(target_os = "windows")]
        let watching = Ok(());
        watching
    });
    if let Err(error) = built {
        pages.0.lock().unwrap().remove(&entry);
        return Err(error.to_string());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn with_page(
    page: &WebviewWindow,
    run: impl FnOnce(&objc2_web_kit::WKWebView) + Send + 'static,
) -> tauri::Result<()> {
    // SAFETY: Tauri runs this on the main thread, and `inner` is the page's WKWebView.
    page.with_webview(|webview| run(unsafe { &*webview.inner().cast() }))
}

/// Where pages keep cookies and what else they store. It is not where the app's
/// own window keeps its settings and tabs, which is the store every window of an
/// app gets unless told otherwise: signing out of all pages empties theirs whole.
#[cfg(target_os = "macos")]
const STORE: [u8; 16] = *b"fibril web pages";

#[cfg(not(target_os = "macos"))]
fn store(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let own = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(own.join("web-pages"))
}

/// Removes the cookies and the storage of every page.
fn forget(page: &WebviewWindow) -> Result<(), String> {
    // Before macOS 14 there is one store for all, and the app's own is in it.
    #[cfg(target_os = "macos")]
    if !objc2::available!(macos = 14.0) {
        return Err("Signing out of every page needs macOS 14 or later.".into());
    }
    page.clear_all_browsing_data().map_err(|e| e.to_string())
}

/// Ends the page and its window.
fn shut(page: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    with_page(page, |view| {
        apple::answer(view, false, "");
        apple::end(view);
    })?;
    #[cfg(target_os = "linux")]
    page.with_webview(|webview| answer(&webview.inner(), false, ""))?;
    page.destroy()
}

/// Gives up on what is loading, also where nothing has answered yet.
fn halt(page: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    // SAFETY: on the main thread.
    return with_page(page, |view| unsafe { view.stopLoading() });
    #[cfg(target_os = "linux")]
    return page.with_webview(|webview| {
        use webkit2gtk::WebViewExt;
        webview.inner().stop_loading();
    });
    #[cfg(target_os = "windows")]
    return page.eval("window.stop()");
}

/// Shows the page above the app's window.
///
/// macOS takes a hidden window out of its parent's children (seen on 27.2).
/// Shown again by itself it is a window like any other, and the app's next
/// click puts it behind. Becoming a
/// child again also brings it on screen, and leaves the keyboard where it is.
#[cfg(target_os = "macos")]
fn reveal(window: &WebviewWindow, page: &WebviewWindow) -> tauri::Result<()> {
    let (window, page_) = (window.clone(), page.clone());
    page.run_on_main_thread(move || {
        let parent = crate::macos::ns_window(&window);
        let child = crate::macos::ns_window(&page_);
        if let (Some(parent), Some(child)) = (parent, child) {
            // SAFETY: on the main thread, and both windows are held here.
            unsafe {
                parent.addChildWindow_ordered(&child, objc2_app_kit::NSWindowOrderingMode::Above)
            };
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn reveal(_window: &WebviewWindow, page: &WebviewWindow) -> tauri::Result<()> {
    page.show()
}

/// Puts the page away. On macOS it is taken out of the children first, by name
/// and not as a side effect of hiding.
#[cfg(target_os = "macos")]
fn tuck(page: &WebviewWindow) -> tauri::Result<()> {
    let page_ = page.clone();
    page.run_on_main_thread(move || {
        if let Some(child) = crate::macos::ns_window(&page_) {
            if let Some(parent) = child.parentWindow() {
                parent.removeChildWindow(&child);
            }
            child.orderOut(None);
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn tuck(page: &WebviewWindow) -> tauri::Result<()> {
    page.hide()
}

/// Lays the page over its tab, or hides it when `place` is absent.
#[tauri::command]
pub async fn browser_tab_place(
    window: WebviewWindow,
    pages: State<'_, Pages>,
    id: String,
    place: Option<Place>,
) -> Result<(), String> {
    let name = label(&id)?;
    let Some(page) = window.app_handle().get_webview_window(&name) else {
        return Ok(());
    };
    let before = {
        let mut pages = pages.0.lock().unwrap();
        let Some(entry) = pages.get_mut(&name) else {
            return Ok(());
        };
        std::mem::replace(&mut entry.place, place)
    };
    // An agent opens pages too, while the person works in another app: that one keeps the keyboard.
    let ours = window.is_focused().unwrap_or(false) || page.is_focused().unwrap_or(false);
    match place {
        Some(place) => {
            if before.map_or(1.0, |before| before.zoom) != place.zoom {
                page.set_zoom(place.zoom).map_err(|e| e.to_string())?;
            }
            lay(&window.as_ref().window(), &page, place);
            if before.is_none() {
                reveal(&window, &page).map_err(|e| e.to_string())?;
                // Some window managers place a window only once it is shown.
                lay(&window.as_ref().window(), &page, place);
                // Showing it may take the keyboard away from the app.
                if ours {
                    let _ = window.set_focus();
                }
            }
        }
        None if before.is_some() => {
            tuck(&page).map_err(|e| e.to_string())?;
            if ours {
                let _ = window.set_focus();
            }
        }
        None => {}
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_tab_go(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let page = app.get_webview_window(&label(&id)?);
    if action == "forget" {
        return forget(&page.ok_or("Open a page first.")?);
    }
    let Some(page) = page else {
        return Ok(());
    };
    match action.as_str() {
        "back" => page.eval("history.back()"),
        "forward" => page.eval("history.forward()"),
        "reload" => page.reload(),
        "stop" => halt(&page),
        "focus" => page.set_focus(),
        _ => return Err("Unknown action.".into()),
    }
    .map_err(|e| e.to_string())
}

/// Answers what a page asked. On Windows the web view shows such questions itself.
#[tauri::command]
pub async fn browser_tab_answer(
    app: AppHandle,
    id: String,
    yes: bool,
    text: String,
) -> Result<(), String> {
    let name = label(&id)?;
    #[cfg(target_os = "macos")]
    if let Some(page) = app.get_webview_window(&name) {
        with_page(&page, move |view| apple::answer(view, yes, &text)).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    if let Some(page) = app.get_webview_window(&name) {
        page.with_webview(move |webview| answer(&webview.inner(), yes, &text))
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "windows")]
    let _ = (app, name, yes, text);
    Ok(())
}

#[tauri::command]
pub async fn browser_tab_close(
    app: AppHandle,
    pages: State<'_, Pages>,
    id: String,
) -> Result<(), String> {
    let name = label(&id)?;
    pages.0.lock().unwrap().remove(&name);
    if let Some(page) = app.get_webview_window(&name) {
        shut(&page).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A picture of what the page shows now, as PNG.
#[tauri::command]
pub async fn browser_tab_picture(
    app: AppHandle,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    let page = app
        .get_webview_window(&label(&id)?)
        .ok_or("The page is not open.")?;
    let (send, receive) = tokio::sync::oneshot::channel();
    page.with_webview(move |webview| picture(webview, send))
        .map_err(|e| e.to_string())?;
    let bytes = tokio::time::timeout(std::time::Duration::from_secs(10), receive)
        .await
        .map_err(|_| "The page did not answer.".to_string())?
        .map_err(|_| "No picture came back.".to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

type Sent = tokio::sync::oneshot::Sender<Result<Vec<u8>, String>>;
type Told = tokio::sync::oneshot::Sender<Result<String, String>>;

/// Runs a script of the app's in a page and gives back the text it ends with.
/// It runs apart from the page's own scripts, which cannot see or change what
/// it keeps; both see the same document. Windows has no such place.
#[tauri::command]
pub async fn browser_tab_ask(app: AppHandle, id: String, script: String) -> Result<String, String> {
    let page = app
        .get_webview_window(&label(&id)?)
        .ok_or("The page is not open.")?;
    let (send, receive) = tokio::sync::oneshot::channel();
    #[cfg(target_os = "windows")]
    {
        let send = Mutex::new(Some(send));
        page.eval_with_callback(script, move |text| {
            let Some(send) = send.lock().unwrap().take() else {
                return;
            };
            // WebView2 answers in JSON: a text comes in quotes.
            let _ = send
                .send(serde_json::from_str(&text).map_err(|_| "The page gave no answer.".into()));
        })
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "windows"))]
    page.with_webview(move |webview| ask(webview, &script, send))
        .map_err(|e| e.to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(10), receive)
        .await
        .map_err(|_| "The page did not answer.".to_string())?
        .map_err(|_| "The page went away.".to_string())?
}

/// The name of the place in a page where the app's scripts run.
#[cfg(not(target_os = "windows"))]
const WORLD: &str = "fibril";

#[cfg(target_os = "linux")]
fn ask(webview: tauri::webview::PlatformWebview, script: &str, send: Told) {
    use javascriptcore::ValueExt;
    use webkit2gtk::{UserContentInjectedFrames, UserScript, UserScriptInjectionTime, WebViewExt};
    thread_local! {
        /// WebKit drops the world, and what the last script left in it, when
        /// nobody holds it. This script is given to no page; it holds the world.
        static APART: std::cell::OnceCell<UserScript> = const { std::cell::OnceCell::new() };
    }
    APART.with(|held| {
        held.get_or_init(|| {
            UserScript::for_world(
                "",
                UserContentInjectedFrames::TopFrame,
                UserScriptInjectionTime::Start,
                WORLD,
                &[],
                &[],
            )
        });
    });
    webview.inner().evaluate_javascript(
        script,
        Some(WORLD),
        None,
        None::<&gio::Cancellable>,
        move |value| {
            let _ = send.send(match value {
                Ok(value) if value.is_string() => Ok(value.to_str().to_string()),
                Ok(_) => Err("The page gave no answer.".into()),
                Err(error) => Err(error.to_string()),
            });
        },
    );
}

#[cfg(target_os = "macos")]
fn ask(webview: tauri::webview::PlatformWebview, script: &str, send: Told) {
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSError, NSString};
    use objc2_web_kit::{WKContentWorld, WKWebView};
    thread_local! {
        /// WebKit makes a new one of the same name when nobody holds the last.
        static APART: std::cell::OnceCell<objc2::rc::Retained<WKContentWorld>> =
            const { std::cell::OnceCell::new() };
    }
    let Some(main) = MainThreadMarker::new() else {
        return;
    };
    let send = std::cell::Cell::new(Some(send));
    let done = block2::RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
        let Some(send) = send.take() else { return };
        // SAFETY: WebKit keeps both alive for this call, or gives null.
        let (value, error) = unsafe { (value.as_ref(), error.as_ref()) };
        let text = value.and_then(|value| value.downcast_ref::<NSString>());
        let _ = send.send(match (text, error) {
            (Some(text), _) => Ok(text.to_string()),
            (None, Some(error)) => Err(error.localizedDescription().to_string()),
            (None, None) => Err("The page gave no answer.".into()),
        });
    });
    APART.with(|apart| {
        // SAFETY: Tauri runs this on the main thread, and `inner` is the page's WKWebView.
        unsafe {
            let world = apart
                .get_or_init(|| WKContentWorld::worldWithName(&NSString::from_str(WORLD), main));
            let view: &WKWebView = &*webview.inner().cast();
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(script),
                None,
                world,
                Some(&done),
            );
        }
    });
}

#[cfg(target_os = "linux")]
fn picture(webview: tauri::webview::PlatformWebview, send: Sent) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
    webview.inner().snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::NONE,
        None::<&gio::Cancellable>,
        move |surface| {
            let png = surface.map_err(|e| e.to_string()).and_then(|surface| {
                let mut image = cairo::ImageSurface::try_from(surface)
                    .map_err(|_| "The page gave no image.".to_string())?;
                let (width, height) = (image.width() as usize, image.height() as usize);
                let stride = image.stride() as usize;
                let data = image.data().map_err(|e| e.to_string())?;
                let mut rgb = Vec::with_capacity(width * height * 3);
                for row in data.chunks(stride).take(height) {
                    // Cairo keeps a pixel as one native 32 bit number, 0xAARRGGBB.
                    for pixel in row[..width * 4].chunks_exact(4) {
                        let value = u32::from_ne_bytes([pixel[0], pixel[1], pixel[2], pixel[3]]);
                        rgb.extend([(value >> 16) as u8, (value >> 8) as u8, value as u8]);
                    }
                }
                encode(&rgb, width as u32, height as u32)
            });
            let _ = send.send(png);
        },
    );
}

#[cfg(target_os = "linux")]
fn encode(rgb: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(rgb).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(target_os = "macos")]
fn picture(webview: tauri::webview::PlatformWebview, send: Sent) {
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;
    let send = std::cell::Cell::new(Some(send));
    let done = block2::RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
        let Some(send) = send.take() else { return };
        // SAFETY: WebKit hands over an image it keeps alive for this call, or null.
        let png = unsafe { image.as_ref() }
            .and_then(NSImage::TIFFRepresentation)
            .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
            .and_then(|rep| {
                let options = NSDictionary::new();
                // SAFETY: an empty dictionary has no value of a wrong type.
                unsafe {
                    rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &options)
                }
            })
            .map(|data| data.to_vec())
            .ok_or_else(|| "The page gave no image.".to_string());
        let _ = send.send(png);
    });
    // SAFETY: Tauri runs this on the main thread, and `inner` is the page's WKWebView.
    unsafe {
        let view: &WKWebView = &*webview.inner().cast();
        view.takeSnapshotWithConfiguration_completionHandler(None, &done);
    }
}

#[cfg(target_os = "windows")]
fn picture(_webview: tauri::webview::PlatformWebview, send: Sent) {
    let _ = send.send(Err(
        "Pictures of a page are not ready on Windows yet.".into()
    ));
}

/// Keeps pages over their tabs while the app's window moves, and closes them with it.
pub fn follow(window: &Window, event: &WindowEvent) {
    if window.label().starts_with(PAGE_PREFIX) {
        return;
    }
    let app = window.app_handle();
    let Some(pages) = app.try_state::<Pages>() else {
        return;
    };
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let mine: Vec<(String, Place)> = pages
                .0
                .lock()
                .unwrap()
                .iter()
                .filter(|(_, page)| page.parent == window.label())
                .filter_map(|(name, page)| Some((name.clone(), page.place?)))
                .collect();
            for (name, place) in mine {
                if let Some(page) = app.get_webview_window(&name) {
                    lay(window, &page, place);
                }
            }
        }
        WindowEvent::Destroyed => {
            let gone: Vec<String> = {
                let mut pages = pages.0.lock().unwrap();
                let names: Vec<String> = pages
                    .iter()
                    .filter(|(_, page)| page.parent == window.label())
                    .map(|(name, _)| name.clone())
                    .collect();
                for name in &names {
                    pages.remove(name);
                }
                names
            };
            for name in gone {
                if let Some(page) = app.get_webview_window(&name) {
                    let _ = shut(&page);
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_pages_open() {
        for good in [
            "https://example.com/a?b",
            "http://localhost:4321/",
            "http://127.0.0.1:3000",
        ] {
            assert!(web_address(good).is_some(), "{good}");
        }
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "tauri://localhost/",
            "http://tauri.localhost/",
            "http://ipc.localhost/x",
            "data:text/html,hi",
            "example.com",
            "",
        ] {
            assert!(web_address(bad).is_none(), "{bad}");
        }
        assert!(label("a-1").is_ok() && label("../x").is_err() && label("").is_err());
    }

    #[test]
    fn an_error_has_a_word_of_its_own_and_a_stopped_load_is_none() {
        let url = |code| apple_cause("NSURLErrorDomain", code);
        assert_eq!(url(-1003), Some("unknown"));
        assert_eq!(url(-1004), Some("refused"));
        assert_eq!(url(-1001), Some("slow"));
        assert_eq!(url(-1005), Some("lost"));
        assert_eq!(url(-1009), Some("offline"));
        assert_eq!(url(-1202), Some("unsafe"));
        assert_eq!(url(-1200), Some("other"));
        assert_eq!(url(-1022), Some("other"));
        assert_eq!(apple_cause("WebKitErrorDomain", 103), Some("other"));
        assert_eq!(url(-999), None);
        assert_eq!(apple_cause("WebKitErrorDomain", 102), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn webkitgtk_errors_have_the_same_words() {
        use gio::glib::Error;
        let word = |error: Error| gtk_cause(&error);
        assert_eq!(
            word(Error::new(gio::IOErrorEnum::ConnectionRefused, "x")),
            Some("refused")
        );
        assert_eq!(
            word(Error::new(gio::IOErrorEnum::TimedOut, "x")),
            Some("slow")
        );
        assert_eq!(
            word(Error::new(gio::IOErrorEnum::Cancelled, "x")),
            Some("slow")
        );
        assert_eq!(
            word(Error::new(webkit2gtk::NetworkError::__Unknown(-1001), "x")),
            Some("slow")
        );
        assert_eq!(
            word(Error::new(gio::TlsError::BadCertificate, "x")),
            Some("unsafe")
        );
        assert_eq!(
            word(Error::new(webkit2gtk::NetworkError::Failed, "x")),
            Some("other")
        );
        assert!(matches!(
            word(Error::new(gio::ResolverError::NotFound, "x")),
            Some("unknown" | "offline")
        ));
        assert_eq!(
            word(Error::new(webkit2gtk::NetworkError::Cancelled, "x")),
            None
        );
        let left = webkit2gtk::PolicyError::FrameLoadInterruptedByPolicyChange;
        assert_eq!(word(Error::new(left, "x")), None);
    }

    #[test]
    fn a_page_says_which_safari_draws_it() {
        let name = safari_name("27.2").unwrap();
        assert!(
            name.ends_with("(KHTML, like Gecko) Version/27.2 Safari/605.1.15"),
            "{name}"
        );
        assert!(!name.contains("  "), "{name}");
        assert!(safari_name("").is_none() && safari_name("27\r\nX-Evil: 1").is_none());
    }

    #[test]
    fn a_page_covers_its_tab_exactly_at_any_scale() {
        let place = Place {
            x: 100.5,
            y: 40.0,
            width: 500.25,
            height: 300.0,
            viewport: 1000.0,
            zoom: 1.0,
        };
        let (at, size) = frame(
            place,
            PhysicalPosition::new(10, 20),
            PhysicalSize::new(2000, 1200),
        );
        assert_eq!((at.x, at.y), (10 + 201, 20 + 80));
        assert_eq!((size.width, size.height), (1202 - 201, 600));
        let (_, size) = frame(
            Place {
                width: 0.0,
                ..place
            },
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1000, 800),
        );
        assert_eq!(size.width, 1);
    }
}
