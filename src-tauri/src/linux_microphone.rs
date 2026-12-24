//! The microphone for voice input on Linux.
//!
//! WebKitGTK asks the program before a page may listen, and refuses when nobody
//! answers. Neither wry nor Tauri does, so the app answers for its own windows:
//! yes to the microphone, for its own page. Websites in browser tabs get no
//! answer from here and stay refused, and WebKit itself refuses frames inside the
//! app's page, such as artifacts (its permission policy).

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;
use webkit2gtk::glib::Cast;
use webkit2gtk::{
    PermissionRequestExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt,
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("fibril-microphone")
        .on_webview_ready(|webview| {
            if webview.label().starts_with(crate::browser_tab::PAGE_PREFIX) {
                return;
            }
            let _ = webview.with_webview(|platform| {
                platform
                    .inner()
                    .connect_permission_request(|view, request| {
                        let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>()
                        else {
                            return false;
                        };
                        let page = view.uri().unwrap_or_default();
                        if !may_listen(
                            &page,
                            media.is_for_audio_device(),
                            media.is_for_video_device(),
                        ) {
                            return false;
                        }
                        request.allow();
                        true
                    });
            });
        })
        .build()
}

/// The app's own page, asking for sound alone.
fn may_listen(page: &str, audio: bool, video: bool) -> bool {
    let own = page == "tauri://localhost"
        || page.starts_with("tauri://localhost/")
        || (cfg!(debug_assertions) && page.starts_with("http://localhost:1420/"));
    own && audio && !video
}

#[cfg(test)]
mod tests {
    use super::may_listen;

    #[test]
    fn only_the_app_and_only_the_microphone() {
        assert!(may_listen("tauri://localhost", true, false));
        assert!(may_listen(
            "tauri://localhost/index.html?quick",
            true,
            false
        ));
        assert!(!may_listen("tauri://localhost/", true, true));
        assert!(!may_listen("tauri://localhost/", false, true));
        assert!(!may_listen("tauri://localhost.example.com/", true, false));
        assert!(!may_listen("https://example.com/", true, false));
        assert!(!may_listen("", true, false));
    }
}
