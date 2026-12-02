//! 단계별 리포트 미리보기 창 (#98, #190). Electron 의 sandbox 미리보기 창과 같은 일을 한다.
//! - 파일은 report:// 사용자 프로토콜로만 내주고, openPreview 때 읽어 둔 내용만 내준다(그 뒤 파일을 바꿔치기해도 안 바뀜).
//! - 읽는 파일은 산출물 루트의 qa 폴더(~/.droidlens/qa) 아래 html 만이다.
//! - 응답에 CSP 를 붙여 리포트 안 스크립트가 밖으로 요청하거나 다른 주소를 띄우지 못하게 한다.
//! - 이 창에는 권한(capability)이 없어 앱 명령을 부를 수 없다. dl_invoke 도 창 label 로 한 번 더 거른다.
//! - 다른 주소로 가거나 새 창을 열려 하면 막고, https 링크만 기본 브라우저로 넘긴다.

use crate::host::is_external_url;
use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::io::AsyncReadExt;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, Url, WebviewUrl, WebviewWindowBuilder};

pub const PREVIEW_WINDOW: &str = "preview";
pub const SCHEME: &str = "report";

/// 지금 미리보기로 내줄 파일 하나: (URL 경로 조각, 열 때 읽어 둔 내용)
#[derive(Default)]
pub struct PreviewFile(Mutex<Option<(String, Arc<Vec<u8>>)>>);

/// 미리볼 파일 크기 상한. 리포트는 캡처를 data: 로 품어 수십 MB 까지 간다
const MAX_PREVIEW: u64 = 256 * 1024 * 1024;

/// 리포트는 한 파일(캡처는 data:, 스타일·스크립트는 안에 적힘)이라 밖으로 나갈 일이 없다
const CSP: &str = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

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

/// 미리볼 파일을 둘 수 있는 곳: 산출물 루트(DROIDLENS_HOME, 없으면 ~/.droidlens, core/workspace.ts 와 같음)의 qa 폴더.
/// 리포트(ipc/qa.ts qaRunPreview)는 ~/.droidlens/qa/<계획>/runs/<회차>/ 아래에 쓰인다
fn preview_root() -> Option<PathBuf> {
    let base = match std::env::var_os("DROIDLENS_HOME") {
        Some(h) if !h.is_empty() => PathBuf::from(h),
        _ => PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?).join(".droidlens"),
    };
    Some(base.join("qa"))
}

/// 파일을 연다. unix 는 마지막 조각이 링크면 열지 않고(O_NOFOLLOW), FIFO 같은 것에 열기에서 멈추지 않게 한다(O_NONBLOCK)
async fn open_nofollow(file: &Path) -> std::io::Result<tokio::fs::File> {
    let mut o = tokio::fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    o.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    o.open(file).await
}

/// 미리볼 파일을 읽는다(비동기, 화면 호출을 처리하는 스레드를 막지 않게). root 아래의 html 만, max 바이트까지.
/// 먼저 열고 판정은 연 파일의 metadata 로 한다(확인과 읽기가 같은 파일을 보게).
/// 돌려주는 것: (URL 경로 조각, 내용)
async fn load(file: &Path, root: &Path, max: u64) -> Result<(String, Vec<u8>), String> {
    let gone = |e: std::io::Error| format!("미리볼 파일이 없습니다: {e}");
    let file = tokio::fs::canonicalize(file).await.map_err(gone)?;
    let root = tokio::fs::canonicalize(root).await.map_err(|e| format!("리포트 폴더가 없습니다: {e}"))?;
    if !file.starts_with(&root) {
        return Err("리포트 폴더 밖의 파일은 미리볼 수 없습니다".into());
    }
    if file.extension().and_then(|e| e.to_str()) != Some("html") {
        return Err("html 파일만 미리볼 수 있습니다".into());
    }
    let name = urlencode(file.file_name().and_then(|n| n.to_str()).ok_or("파일 이름을 읽지 못했습니다")?);
    let f = open_nofollow(&file).await.map_err(|e| format!("미리볼 파일을 읽지 못했습니다: {e}"))?;
    let meta = f.metadata().await.map_err(gone)?;
    if !meta.is_file() {
        return Err("html 파일만 미리볼 수 있습니다".into());
    }
    let too_big = || "파일이 너무 커서 미리볼 수 없습니다".to_string();
    if meta.len() > max {
        return Err(too_big());
    }
    // 크기를 본 뒤 파일이 자라도 상한까지만 읽는다
    let mut body = Vec::with_capacity(meta.len() as usize);
    f.take(max + 1).read_to_end(&mut body).await.map_err(|e| format!("미리볼 파일을 읽지 못했습니다: {e}"))?;
    if body.len() as u64 > max {
        return Err(too_big());
    }
    Ok((name, body))
}

pub async fn open(app: &AppHandle, file: &Path) -> Result<(), String> {
    let root = preview_root().ok_or("홈 폴더를 찾지 못했습니다")?;
    let (name, body) = load(file, &root, MAX_PREVIEW).await?;
    let url = Url::parse(origin()).and_then(|o| o.join(&name)).map_err(|e| e.to_string())?;
    *app.state::<PreviewFile>().0.lock().unwrap() = Some((name, Arc::new(body)));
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
    let held = ctx.app_handle().state::<PreviewFile>().0.lock().unwrap().clone();
    respond(held.as_ref(), req.uri().path())
}

fn respond(held: Option<&(String, Arc<Vec<u8>>)>, path: &str) -> Response<Cow<'static, [u8]>> {
    match held {
        Some((name, body)) if path.trim_start_matches('/') == name => Response::builder()
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .header("X-Content-Type-Options", "nosniff")
            .header(header::CONTENT_SECURITY_POLICY, CSP)
            .body(Cow::Owned(body.as_ref().clone()))
            .unwrap(),
        _ => Response::builder().status(StatusCode::NOT_FOUND).body(Cow::Borrowed(&[][..])).unwrap(),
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
    fn 열_때_읽어_둔_내용만_csp_와_함께_내준다() {
        let held = ("steps.html".to_string(), Arc::new(b"<html>1</html>".to_vec()));
        let r = respond(Some(&held), "/steps.html");
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.body().as_ref(), b"<html>1</html>");
        let csp = r.headers().get(header::CONTENT_SECURITY_POLICY).unwrap().to_str().unwrap();
        assert!(csp.contains("default-src 'none'") && csp.contains("connect-src 'none'") && csp.contains("img-src data:"));
        assert_eq!(respond(Some(&held), "/other.html").status(), StatusCode::NOT_FOUND);
        assert_eq!(respond(Some(&held), "/../steps.html").status(), StatusCode::NOT_FOUND);
        assert_eq!(respond(None, "/steps.html").status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn 미리보기_주소만_창_안에서_연다() {
        assert!(is_preview_url(&Url::parse(origin()).unwrap().join("steps.html").unwrap()));
        assert!(!is_preview_url(&Url::parse("https://example.com").unwrap()));
        assert!(!is_preview_url(&Url::parse("file:///etc/passwd").unwrap()));
    }

    fn root() -> std::path::PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.work/preview-test");
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 시험용 html 을 저장소 .work 아래(임시 폴더 금지)에 만든다
    fn scratch(name: &str, body: &[u8]) -> std::path::PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.work/preview-test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        std::fs::write(&p, body).unwrap();
        p
    }

    #[test]
    fn 미리볼_파일은_비동기로_읽고_이름은_url_조각으로() {
        let p = scratch("단계 1.html", b"<html>ok</html>");
        let (name, body) = tauri::async_runtime::block_on(load(&p, &root(), MAX_PREVIEW)).unwrap();
        assert_eq!(name, urlencode("단계 1.html"));
        assert_eq!(body, b"<html>ok</html>");
    }

    #[test]
    fn html_이_아니거나_상한을_넘으면_읽지_않는다() {
        let txt = scratch("note.txt", b"x");
        assert!(tauri::async_runtime::block_on(load(&txt, &root(), MAX_PREVIEW)).unwrap_err().contains("html"));
        let big = scratch("big.html", &[b'a'; 64]);
        assert!(tauri::async_runtime::block_on(load(&big, &root(), 10)).unwrap_err().contains("너무 커서"));
        let gone = root().join("없음.html");
        assert!(tauri::async_runtime::block_on(load(&gone, &root(), MAX_PREVIEW)).is_err());
    }

    #[test]
    fn 데이터_폴더_밖의_파일은_읽지_않는다() {
        let p = scratch("밖.html", b"<html>x</html>");
        let other = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../.work/preview-test/root");
        std::fs::create_dir_all(&other).unwrap();
        assert!(tauri::async_runtime::block_on(load(&p, &other, MAX_PREVIEW)).unwrap_err().contains("밖"));
        // .. 로 빠져나가도 실제 경로로 판단한다
        let sneaky = other.join("../밖.html");
        assert!(tauri::async_runtime::block_on(load(&sneaky, &other, MAX_PREVIEW)).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn 마지막_조각이_링크면_열지_않는다() {
        let target = scratch("진짜.html", b"<html>t</html>");
        let link = root().join("링크.html");
        let _ = std::fs::remove_file(&link);
        std::os::unix::fs::symlink(&target, &link).unwrap();
        // canonicalize 뒤에는 링크가 풀리므로 열 때 O_NOFOLLOW 를 쓰는 함수로 직접 확인한다
        assert!(tauri::async_runtime::block_on(open_nofollow(&link)).is_err());
        assert!(tauri::async_runtime::block_on(open_nofollow(&target)).is_ok());
    }
}
