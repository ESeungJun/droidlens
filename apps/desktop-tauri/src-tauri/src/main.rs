//! DroidLens 데스크톱 Tauri 껍데기 입구 (#190, docs/설계서.md "데스크톱 껍데기 Tauri 전환").
//! 창·대화상자·미리보기 같은 OS 일만 하고, 기능 처리기는 Node sidecar(apps/desktop 의 ipc/*.ts 그대로)가 한다.
//!   화면 window.dl.invoke(ch, ...args) → dl_invoke(메인 창·채널 확인) → sidecar 틀 {t:'call'} → 답
//!   sidecar {t:'ev'} → "dl-ev" 이벤트(메인 창에만) → window.dl.on 듣는 쪽
//!   sidecar 바이너리 {t:'ev'}(미러 조각) → 메인 창이 dl_events 로 건넨 Channel(raw) → window.dl.on 듣는 쪽
//!   sidecar {t:'host'} → host.rs(대화상자·외부 링크·클립보드·테마·미리보기) → {t:'host'} 답
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod frame;
mod host;
mod preview;
mod sidecar;

use serde_json::Value;
use sidecar::{Reply, Sidecar, MAIN_WINDOW};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody, Response};
use tauri::webview::NewWindowResponse;
use tauri::{Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

/// 화면이 부르는 유일한 앱 명령. 메인 창에서 온 것만 받고, 채널은 sidecar 가 알려 준 목록으로 거른다
#[tauri::command]
async fn dl_invoke(webview: tauri::Webview, sc: tauri::State<'_, Arc<Sidecar>>, channel: String, args: Vec<Value>) -> Result<Response, String> {
    if webview.label() != MAIN_WINDOW {
        return Err("허용되지 않은 창에서 온 호출입니다".into());
    }
    // 창 label 은 상수가 아니라 실제로 보낸 창의 것을 넘긴다(sidecar 가 한 번 더 거른다)
    Ok(match sc.call(channel, args, webview.label()).await? {
        Reply::Json(v) => Response::new(InvokeResponseBody::Json(v.to_string())),
        Reply::Bin(b) => Response::new(InvokeResponseBody::Raw(b)),
    })
}

/// 메인 창이 바이트 이벤트(미러 조각)를 받을 Channel 을 건넨다. init.js 가 시작할 때 한 번 부른다.
/// 답은 지금 sidecar 상태(starting·ready·failed). 페이지가 뜨기 전에 실패했으면 화면이 이 답으로 실패 안내를 띄운다
#[tauri::command]
fn dl_events(webview: tauri::Webview, sc: tauri::State<'_, Arc<Sidecar>>, channel: Channel<InvokeResponseBody>) -> Result<&'static str, String> {
    if webview.label() != MAIN_WINDOW {
        return Err("허용되지 않은 창에서 온 호출입니다".into());
    }
    sc.set_bin_events(channel);
    Ok(sc.state().as_str())
}

/// 화면이 기대하는 window.dl 모양(Electron preload 와 같음). 메인 창에만 넣는다. 시험: test/init.test.mjs
const INIT: &str = include_str!("init.js");

/// 메인 창 안에서 갈 수 있는 주소: 앱 자산(tauri://localhost, Windows 는 http(s)://tauri.localhost)만
fn is_app_url(u: &Url) -> bool {
    match u.scheme() {
        "tauri" => u.host_str() == Some("localhost"),
        "http" | "https" => u.host_str() == Some("tauri.localhost"),
        _ => false,
    }
}

static EXITING: AtomicBool = AtomicBool::new(false);

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(preview::PreviewFile::default())
        .register_uri_scheme_protocol(preview::SCHEME, preview::protocol)
        .invoke_handler(tauri::generate_handler![dl_invoke, dl_events])
        .setup(|app| {
            let handle = app.handle().clone();
            let sc = Sidecar::new(handle.clone());
            app.manage(sc.clone());
            // 개발용: DROIDLENS_OPEN="tab=network&pkg=com.example" 로 시작 탭 지정(Electron 과 같음)
            let hash = std::env::var("DROIDLENS_OPEN").unwrap_or_default();
            // sidecar 가 ready 를 보내기 전에는 창을 숨겨 둔다(저장된 테마가 적용되기 전 화면이 비치지 않게)
            let builder = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App(format!("index.html#{hash}").into()))
                .title("DroidLens")
                .inner_size(1480.0, 940.0)
                .min_inner_size(1100.0, 700.0)
                .visible(false);
            // 제목 표시줄을 화면 위에 겹치는 것은 mac 만 된다(Windows 는 기본 제목 표시줄)
            #[cfg(target_os = "macos")]
            let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
            let win = builder
                .initialization_script(INIT)
                .on_navigation(is_app_url)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            let mut state = sc.subscribe_state();
            if let Err(e) = sc.start() {
                eprintln!("[sidecar] {e}");
                handle.dialog().message(format!("기능을 처리하는 sidecar 를 띄우지 못했어요.\n{e}")).kind(MessageDialogKind::Error).title("DroidLens").show(|_| {});
            }
            tauri::async_runtime::spawn(async move {
                let _ = tokio::time::timeout(Duration::from_secs(10), state.wait_for(|s| *s != sidecar::State::Starting)).await;
                let _ = win.show();
                let _ = win.set_focus();
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("tauri 시작 실패")
        .run(|app, ev| match ev {
            // 끝내기(Cmd+Q·창 닫기·업데이트 설치)는 한 번 멈추고 sidecar 정리(외부 프로세스·지도 저장)를 기다린 뒤 끝낸다
            RunEvent::ExitRequested { api, .. } => {
                if EXITING.swap(true, Ordering::SeqCst) {
                    return;
                }
                api.prevent_exit();
                let sc = app.state::<Arc<Sidecar>>().inner().clone();
                let app = app.clone();
                std::thread::spawn(move || {
                    sc.shutdown();
                    app.exit(0);
                });
            }
            // 메인 창을 닫으면 미리보기 창이 남아 있어도 끝낸다(Electron 의 window-all-closed → quit 과 같음)
            RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } if label == MAIN_WINDOW => app.exit(0),
            _ => {}
        });
}
