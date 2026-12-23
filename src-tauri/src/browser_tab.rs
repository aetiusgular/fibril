//! Web pages in a tab. Each page is a window of its own without a frame, a
//! child of the app's window, laid exactly over the tab's empty space. The
//! app's own page cannot show most sites (they refuse to be framed), and a
//! page here is a real top-level page with its own cookies and history.
//!
//! A page never gets the app's commands: no capability names these windows,
//! and `lib.rs` turns away every call from a `page-` label besides.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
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
}

struct Page {
    parent: String,
    place: Option<Place>,
}

#[derive(Default)]
pub struct Pages(Mutex<HashMap<String, Page>>);

#[derive(Clone, Serialize)]
struct PageEvent {
    id: String,
    /// `loading`, `loaded`, `title`, `open` (a link that wants a new tab) or `download`.
    kind: &'static str,
    value: String,
    /// Sent with `loaded` and `title`, where the platform tells.
    at: Option<At>,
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
    let _ = app.emit_to(
        parent,
        EVENT,
        PageEvent {
            id: id.to_string(),
            kind,
            value,
            at,
        },
    );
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
    let _ = page.set_size(size);
    let _ = page.set_position(position);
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
        return page.navigate(url).map_err(|e| e.to_string());
    }
    let parent = window.label().to_string();
    let event = |kind: &'static str| {
        let (app, parent, id) = (app.clone(), parent.clone(), id.clone());
        move |value: String| say(&app, &parent, &id, kind, value, None)
    };
    let (opened, download, loading) = (event("open"), event("download"), event("loading"));
    let at = |kind: &'static str| {
        let (parent, id) = (parent.clone(), id.clone());
        move |page: &WebviewWindow, value: String| say_where(page, &parent, &id, kind, value)
    };
    let (loaded, title) = (at("loaded"), at("title"));
    pages.0.lock().unwrap().insert(
        name.clone(),
        Page {
            parent: parent.clone(),
            place: None,
        },
    );
    let built = WebviewWindowBuilder::new(&app, &name, WebviewUrl::External(url))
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
        .on_navigation(|url| {
            allowed(url) || url.as_str() == "about:blank" || url.scheme() == "blob"
        })
        .on_new_window(move |url, _| {
            if allowed(&url) {
                opened(url.to_string());
            }
            NewWindowResponse::Deny
        })
        .on_download(move |_, event| {
            if let DownloadEvent::Requested { url, .. } = event {
                download(url.to_string());
            }
            false
        })
        .on_page_load(move |page, payload| {
            let url = payload.url().to_string();
            match payload.event() {
                PageLoadEvent::Started => loading(url),
                PageLoadEvent::Finished => loaded(&page, url),
            }
        })
        .on_document_title_changed(move |page, text| title(&page, text))
        .build();
    if let Err(error) = built {
        pages.0.lock().unwrap().remove(&name);
        return Err(error.to_string());
    }
    Ok(())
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
    match place {
        Some(place) => {
            lay(&window.as_ref().window(), &page, place);
            if before.is_none() {
                page.show().map_err(|e| e.to_string())?;
                // Some window managers place a window only once it is shown.
                lay(&window.as_ref().window(), &page, place);
                // Showing it may take the keyboard away from the app.
                let _ = window.set_focus();
            }
        }
        None if before.is_some() => {
            page.hide().map_err(|e| e.to_string())?;
            let _ = window.set_focus();
        }
        None => {}
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_tab_go(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let Some(page) = app.get_webview_window(&label(&id)?) else {
        return Ok(());
    };
    match action.as_str() {
        "back" => page.eval("history.back()"),
        "forward" => page.eval("history.forward()"),
        "reload" => page.reload(),
        "stop" => page.eval("window.stop()"),
        "focus" => page.set_focus(),
        "forget" => page.clear_all_browsing_data(),
        _ => return Err("Unknown action.".into()),
    }
    .map_err(|e| e.to_string())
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
        page.destroy().map_err(|e| e.to_string())?;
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
                    let _ = page.destroy();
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
    fn a_page_covers_its_tab_exactly_at_any_scale() {
        let place = Place {
            x: 100.5,
            y: 40.0,
            width: 500.25,
            height: 300.0,
            viewport: 1000.0,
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
