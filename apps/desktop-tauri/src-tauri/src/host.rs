//! sidecar 가 부탁하는 OS 기능(Host 요청) (#190). sidecar/host-tauri.ts 의 ask() 이름과 짝이다.
//!   openFiles{multiple,filters} → string[] | null      saveFile{defaultPath,filters} → string | null
//!   openPreview{file}   openExternal{url}   showItemInFolder{path}   openPath{path} → '' | 오류 글
//!   copyText{text}      setTheme{theme}

use crate::sidecar::MAIN_WINDOW;
use serde_json::{json, Value};
use std::path::Path;
use tauri::{AppHandle, Manager, Theme, Url};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
use tokio::sync::oneshot;

/// 기본 브라우저로 넘겨도 되는 주소인가. apps/desktop/src/main/host.ts 의 isExternalUrl 과 같은 규칙
/// (https 만, 사용자 정보 없음, 호스트 있음, 2048자 이하). 미리보기 창의 링크와 openExternal 이 함께 쓴다
pub fn is_external_url(url: &str) -> bool {
    if url.len() > 2048 {
        return false;
    }
    match Url::parse(url) {
        Ok(u) => u.scheme() == "https" && u.username().is_empty() && u.password().is_none() && u.host_str().is_some_and(|h| !h.is_empty()),
        Err(_) => false,
    }
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args.get(key).and_then(Value::as_str).ok_or_else(|| format!("{key} 값이 없습니다"))
}

fn path_str(p: FilePath) -> Option<String> {
    p.into_path().ok().map(|p| p.to_string_lossy().into_owned())
}

/// filters: [{name, extensions:[...]}] 를 대화상자에 넣고, 메인 창에 붙인다
fn dialog(app: &AppHandle, args: &Value) -> FileDialogBuilder<tauri::Wry> {
    let mut d = app.dialog().file();
    for f in args.get("filters").and_then(Value::as_array).into_iter().flatten() {
        let name = f.get("name").and_then(Value::as_str).unwrap_or("");
        let exts: Vec<&str> = f.get("extensions").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
        d = d.add_filter(name, &exts);
    }
    if let Some(w) = app.get_webview_window(MAIN_WINDOW) {
        d = d.set_parent(&w);
    }
    d
}

pub async fn handle(app: &AppHandle, name: &str, args: &Value) -> Result<Value, String> {
    match name {
        "openFiles" => {
            let (tx, rx) = oneshot::channel();
            let d = dialog(app, args);
            if args.get("multiple").and_then(Value::as_bool).unwrap_or(false) {
                d.pick_files(move |r| {
                    let _ = tx.send(r.map(|v| v.into_iter().filter_map(path_str).collect::<Vec<_>>()));
                });
            } else {
                d.pick_file(move |r| {
                    let _ = tx.send(r.and_then(path_str).map(|p| vec![p]));
                });
            }
            Ok(json!(rx.await.map_err(|e| e.to_string())?))
        }
        "saveFile" => {
            let (tx, rx) = oneshot::channel();
            let mut d = dialog(app, args);
            if let Some(p) = args.get("defaultPath").and_then(Value::as_str).map(Path::new) {
                if let Some(dir) = p.parent().filter(|d| !d.as_os_str().is_empty()) {
                    d = d.set_directory(dir);
                }
                if let Some(n) = p.file_name() {
                    d = d.set_file_name(n.to_string_lossy());
                }
            }
            d.save_file(move |r| {
                let _ = tx.send(r.and_then(path_str));
            });
            Ok(json!(rx.await.map_err(|e| e.to_string())?))
        }
        "openPreview" => crate::preview::open(app, Path::new(str_arg(args, "file")?)).await.map(|_| Value::Null),
        "openExternal" => {
            let url = str_arg(args, "url")?;
            if !is_external_url(url) {
                return Err("https 주소만 열 수 있습니다".into());
            }
            tauri_plugin_opener::open_url(url, None::<&str>).map(|_| Value::Null).map_err(|e| e.to_string())
        }
        "showItemInFolder" => tauri_plugin_opener::reveal_item_in_dir(str_arg(args, "path")?).map(|_| Value::Null).map_err(|e| e.to_string()),
        // Electron shell.openPath 와 같게 성공이면 '', 실패면 오류 글을 값으로 돌려준다
        "openPath" => Ok(json!(match tauri_plugin_opener::open_path(str_arg(args, "path")?, None::<&str>) {
            Ok(()) => String::new(),
            Err(e) => e.to_string(),
        })),
        "copyText" => app.clipboard().write_text(str_arg(args, "text")?).map(|_| Value::Null).map_err(|e| e.to_string()),
        "setTheme" => {
            let theme = match str_arg(args, "theme")? {
                "dark" => Some(Theme::Dark),
                "light" => Some(Theme::Light),
                _ => None,
            };
            // 앱 테마와 함께 열린 창마다 걸어 둔다(앱 테마만으로는 이미 만든 창의 화면 색이 안 바뀌었다)
            app.set_theme(theme);
            for w in app.webview_windows().values() {
                let _ = w.set_theme(theme);
            }
            Ok(Value::Null)
        }
        other => Err(format!("모르는 껍데기 요청: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::is_external_url;

    // apps/desktop-tauri/test/sidecar.test.mjs 의 isExternalUrl 경우와 같다
    #[test]
    fn https_주소만_밖으로_연다() {
        assert!(is_external_url("https://github.com/ESeungJun/droidlens"));
        for bad in [
            "http://example.com",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://user:pw@example.com",
            "https://user@example.com",
            "report://localhost/steps.html",
            "not a url",
            "",
        ] {
            assert!(!is_external_url(bad), "{bad} 는 막아야 함");
        }
        assert!(!is_external_url(&format!("https://a.com/{}", "x".repeat(2048))), "너무 긴 주소");
    }
}
