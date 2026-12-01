// #172 Tauri 시험판 껍데기: 창 + Node 동반 실행(sidecar) 다리.
// 렌더러의 window.dl.invoke(channel, ...args) → dl_invoke → sidecar stdin 한 줄 → stdout 한 줄 응답.
// sidecar 가 보내는 {ev,payload} 는 "dl-ev" 이벤트로 렌더러에 넘긴다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};
use tokio::sync::oneshot;

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>;

struct Sidecar {
    stdin: Mutex<ChildStdin>,
    pending: Pending,
    next: AtomicU64,
    child: Mutex<Child>,
}

#[tauri::command]
async fn dl_invoke(state: tauri::State<'_, Sidecar>, channel: String, args: Vec<Value>) -> Result<Value, String> {
    let id = state.next.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    state.pending.lock().unwrap().insert(id, tx);
    let line = json!({ "id": id, "ch": channel, "args": args }).to_string();
    {
        let mut w = state.stdin.lock().unwrap();
        writeln!(w, "{line}").map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())?;
    }
    rx.await.map_err(|_| "sidecar 가 응답 없이 끝났어요".to_string())
}

// 렌더러가 기대하는 window.dl 모양(Electron preload 와 같음)
const INIT: &str = r#"
(() => {
  const report = (m) => { try { window.__TAURI__.core.invoke('dl_invoke', { channel: '__log', args: [String(m)] }); } catch {} };
  window.addEventListener('error', (e) => report('error: ' + e.message + ' @' + e.filename + ':' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => report('rejection: ' + (e.reason && (e.reason.stack || e.reason))));
  setTimeout(() => report('boot: root children=' + (document.getElementById('root') || {}).childElementCount + ' tauri=' + !!window.__TAURI__), 3000);
  const listeners = new Map();
  let hooked = false;
  const hook = () => {
    if (hooked) return; hooked = true;
    window.__TAURI__.event.listen('dl-ev', (e) => {
      const { ev, payload } = e.payload || {};
      for (const fn of listeners.get(ev) || []) fn(payload);
    });
  };
  window.dl = {
    invoke: (channel, ...args) => window.__TAURI__.core.invoke('dl_invoke', { channel, args })
      .catch((e) => ({ ok: false, error: String(e) })),
    on: (channel, fn) => {
      hook();
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn);
      return () => listeners.get(channel).delete(fn);
    },
  };
})();
"#;

fn spawn_sidecar(app: &tauri::AppHandle) -> Sidecar {
    let res = app.path().resource_dir().expect("resource_dir");
    // 개발 실행(cargo run)에서는 PATH 의 node, 묶은 앱에서는 Resources/node
    let bundled = res.join("node");
    let node = if bundled.exists() { bundled } else { "node".into() };
    let script = if res.join("sidecar.mjs").exists() { res.join("sidecar.mjs") } else { std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist-sidecar/sidecar.mjs") };
    let mut child = Command::new(node)
        .arg(script)
        .env("DROIDLENS_RESOURCES", &res)
        .env("DROIDLENS_VERSION", app.package_info().version.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .expect("sidecar 실행 실패");
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
    let p2 = pending.clone();
    let handle = app.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            if let Some(id) = v.get("id").and_then(Value::as_u64) {
                if let Some(tx) = p2.lock().unwrap().remove(&id) {
                    let _ = tx.send(v.get("res").cloned().unwrap_or(Value::Null));
                }
            } else if v.get("ev").is_some() {
                let _ = handle.emit("dl-ev", v);
            }
        }
    });
    Sidecar { stdin: Mutex::new(stdin), pending, next: AtomicU64::new(1), child: Mutex::new(child) }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let sc = spawn_sidecar(app.handle());
            app.manage(sc);
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App(format!("index.html#{}", std::env::var("DROIDLENS_OPEN").unwrap_or_default()).into()))
                .title("DroidLens (Tauri 시험판)")
                .inner_size(1280.0, 820.0)
                .min_inner_size(960.0, 640.0)
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .initialization_script(INIT)
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dl_invoke])
        .build(tauri::generate_context!())
        .expect("tauri 시작 실패")
        .run(|app, ev| {
            if let tauri::RunEvent::Exit = ev {
                if let Some(sc) = app.try_state::<Sidecar>() {
                    let _ = sc.child.lock().unwrap().kill();
                }
            }
        });
}
