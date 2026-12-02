//! 단계별 리포트 미리보기 창 (#98, #190). Electron 의 sandbox 미리보기 창과 같은 일을 한다.
//! - 파일은 report:// 사용자 프로토콜로만 내주고, openPreview 로 등록한 파일 하나만 읽는다.
//! - 이 창에는 권한(capability)이 없어 앱 명령을 부를 수 없다. dl_invoke 도 창 label 로 한 번 더 거른다.
//! - 다른 주소로 가거나 새 창을 열려 하면 막고, https 링크만 기본 브라우저로 넘긴다.

use crate::host::is_external_url;
use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, Url, WebviewUrl, WebviewWindowBuilder};

pub const PREVIEW_WINDOW: &str = "preview";
pub const SCHEME: &str = "report";

/// 지금 미리보기로 내줄 파일 하나
#[derive(Default)]
pub struct PreviewFile(Mutex<Option<PathBuf>>);

/// Windows 의 WebView2 는 사용자 프로토콜을 http://<scheme>.localhost 로 연다
fn origin() -> &'static str {
    if cfg!(windows) {
        "http://report.localhost/"
    } else {
        "report://localhost/"
    }
}

fn is_preview_url(u: &Url) -> bool {
    if cfg!(windows) {
        u.scheme() == "http" && u.host_str() == Some("report.localhost")
    } else {
        u.scheme() == SCHEME
    }
}

fn open_outside(u: &Url) {
    if is_external_url(u.as_str()) {
        let _ = tauri_plugin_opener::open_url(u.as_str(), None::<&str>);
    }
}

pub fn open(app: &AppHandle, file: &Path) -> Result<(), String> {
    let file = file.canonicalize().map_err(|e| format!("미리볼 파일이 없습니다: {e}"))?;
    if !file.is_file() || file.extension().and_then(|e| e.to_str()) != Some("html") {
        return Err("html 파일만 미리볼 수 있습니다".into());
    }
    let name = file.file_name().and_then(|n| n.to_str()).ok_or("파일 이름을 읽지 못했습니다")?.to_string();
    *app.state::<PreviewFile>().0.lock().unwrap() = Some(file);
    let url = Url::parse(origin()).and_then(|o| o.join(&urlencode(&name))).map_err(|e| e.to_string())?;
    if let Some(w) = app.get_webview_window(PREVIEW_WINDOW) {
        w.navigate(url).map_err(|e| e.to_string())?;
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, PREVIEW_WINDOW, WebviewUrl::CustomProtocol(url))
        .title("DroidLens")
        .inner_size(1100.0, 900.0)
        .on_navigation(|u| {
            if is_preview_url(u) {
                return true;
            }
            open_outside(u);
            false
        })
        .on_new_window(|u, _| {
            open_outside(&u);
            NewWindowResponse::Deny
        })
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// report:// 요청 처리. 등록한 파일 이름과 같은 경로만 내주고 나머지는 404
pub fn protocol<R: Runtime>(ctx: UriSchemeContext<'_, R>, req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let not_found = || Response::builder().status(StatusCode::NOT_FOUND).body(Cow::Borrowed(&[][..])).unwrap();
    let Some(file) = ctx.app_handle().state::<PreviewFile>().0.lock().unwrap().clone() else { return not_found() };
    let want = file.file_name().and_then(|n| n.to_str()).map(urlencode).unwrap_or_default();
    if req.uri().path().trim_start_matches('/') != want {
        return not_found();
    }
    match std::fs::read(&file) {
        Ok(body) => Response::builder()
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header("X-Content-Type-Options", "nosniff")
            .body(Cow::Owned(body))
            .unwrap(),
        Err(_) => not_found(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 파일_이름은_경로_조각으로_인코딩한다() {
        assert_eq!(urlencode("steps.html"), "steps.html");
        assert_eq!(urlencode("단계 1.html"), "%EB%8B%A8%EA%B3%84%201.html");
        assert_eq!(urlencode("../x"), "..%2Fx");
    }

    #[test]
    fn 미리보기_주소만_창_안에서_연다() {
        assert!(is_preview_url(&Url::parse(origin()).unwrap().join("steps.html").unwrap()));
        assert!(!is_preview_url(&Url::parse("https://example.com").unwrap()));
        assert!(!is_preview_url(&Url::parse("file:///etc/passwd").unwrap()));
    }
}
