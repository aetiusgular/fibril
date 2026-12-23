//! A plugin without its page script. Tauri puts the scripts of its plugins into
//! every page, also into the websites of browser tabs. The dialog plugin's
//! replaces `confirm()` with one that always counts as yes there, and the
//! opener's takes the clicks on links for a new tab. The app's own windows do
//! what they need in `windowDefaults.ts`.

use tauri::ipc::Invoke;
use tauri::plugin::{Plugin, TauriPlugin};
use tauri::webview::PageLoadPayload;
use tauri::{AppHandle, RunEvent, Runtime, Url, Webview, Window};

pub struct Quiet<P>(pub P);

impl<R: Runtime, P: Plugin<R>> Plugin<R> for Quiet<P> {
    fn name(&self) -> &'static str {
        self.0.name()
    }
    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }
    fn initialization_script(&self) -> Option<String> {
        None
    }
    fn window_created(&mut self, window: Window<R>) {
        self.0.window_created(window);
    }
    fn webview_created(&mut self, webview: Webview<R>) {
        self.0.webview_created(webview);
    }
    fn on_navigation(&mut self, webview: &Webview<R>, url: &Url) -> bool {
        self.0.on_navigation(webview, url)
    }
    fn on_page_load(&mut self, webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
        self.0.on_page_load(webview, payload);
    }
    fn on_event(&mut self, app: &AppHandle<R>, event: &RunEvent) {
        self.0.on_event(app, event);
    }
    fn extend_api(&mut self, invoke: Invoke<R>) -> bool {
        self.0.extend_api(invoke)
    }
}

pub fn dialog<R: Runtime>() -> Quiet<TauriPlugin<R>> {
    Quiet(tauri_plugin_dialog::init())
}

pub fn opener<R: Runtime>() -> impl Plugin<R> {
    Quiet(tauri_plugin_opener::init())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Wry;

    #[test]
    fn websites_get_no_script_of_these_plugins() {
        let theirs = tauri_plugin_dialog::init::<Wry>();
        assert!(theirs.initialization_script().is_some());
        assert!(dialog::<Wry>().initialization_script_2().is_none());
        assert!(opener::<Wry>().initialization_script_2().is_none());
        assert_eq!(dialog::<Wry>().name(), "dialog");
        assert_eq!(opener::<Wry>().name(), "opener");
    }
}
