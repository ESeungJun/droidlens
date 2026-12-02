//! Node sidecar 수명 (#190, docs/설계서.md "sidecar 수명").
//! - 띄우기: 묶은 앱이면 Resources/node + sidecar.mjs, 개발 빌드면 PATH 의 node + dist-sidecar/sidecar.mjs.
//! - 화면 호출: ready 전이면 기다렸다가 {t:'call'} 틀로 넘기고, 같은 id 의 {t:'res'} 를 돌려준다.
//! - 죽으면: 기다리던 호출을 "다시 시작 중" 으로 끝내고 1분에 3번까지 다시 띄운다.
//! - 끝낼 때: {t:'shutdown'} 을 보내 정리할 시간을 주고, 3초 안에 안 끝나면 강제로 끝낸다.

use crate::frame::{encode_json, read_frame, Frame};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{oneshot, watch};

/// 화면 호출의 답. 바이트 응답(캡처 PNG 등)은 JSON 으로 바꾸지 않고 그대로 넘긴다
pub enum Reply {
    Json(Value),
    Bin(Vec<u8>),
}

/// 메인 창 label. sidecar/host-tauri.ts 의 MAIN_WINDOW 와 같아야 한다
pub const MAIN_WINDOW: &str = "main";
const READY_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_GRACE: Duration = Duration::from_secs(3);
const RESTART_WINDOW: Duration = Duration::from_secs(60);
const RESTART_LIMIT: usize = 3;
const RESTARTING: &str = "sidecar 다시 시작 중입니다. 잠시 뒤 다시 시도해 주세요";

struct Conn {
    stdin: ChildStdin,
    child: Arc<Mutex<Child>>,
}

pub struct Sidecar {
    app: AppHandle,
    conn: Mutex<Option<Conn>>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    next_id: AtomicU64,
    /// ready 를 받은 뒤 true. 죽거나 다시 띄우는 동안 false
    ready: watch::Sender<bool>,
    /// sidecar 가 알려 준 화면 호출 채널 목록(shared/channels.ts 의 INVOKE_CHANNELS)
    channels: Mutex<HashSet<String>>,
    quitting: AtomicBool,
    starts: AtomicU64,
    restarts: Mutex<VecDeque<Instant>>,
}

/// sidecar 실행 파일·스크립트·자원 폴더. 묶은 앱이면 Resources 안, 개발 빌드면 저장소 안
struct Layout {
    node: PathBuf,
    script: PathBuf,
    resources: PathBuf,
    packaged: bool,
}

fn layout(app: &AppHandle) -> Result<Layout, String> {
    let res = app.path().resource_dir().map_err(|e| e.to_string())?;
    if res.join("sidecar.mjs").is_file() {
        return Ok(Layout { node: res.join("node"), script: res.join("sidecar.mjs"), resources: res, packaged: true });
    }
    #[cfg(debug_assertions)]
    {
        let here = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let root = here.join("../../..");
        Ok(Layout { node: PathBuf::from("node"), script: here.join("../dist-sidecar/sidecar.mjs"), resources: root, packaged: false })
    }
    #[cfg(not(debug_assertions))]
    Err(format!("sidecar.mjs 가 없습니다: {}", res.display()))
}

impl Sidecar {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            app,
            conn: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            ready: watch::channel(false).0,
            channels: Mutex::new(HashSet::new()),
            quitting: AtomicBool::new(false),
            starts: AtomicU64::new(0),
            restarts: Mutex::new(VecDeque::new()),
        })
    }

    pub fn subscribe_ready(&self) -> watch::Receiver<bool> {
        self.ready.subscribe()
    }

    pub fn start(self: &Arc<Self>) -> Result<(), String> {
        let l = layout(&self.app)?;
        let data = self.app.path().app_data_dir().map_err(|e| e.to_string())?;
        let downloads = self.app.path().download_dir().unwrap_or_default();
        let mut child = Command::new(&l.node)
            .arg(&l.script)
            .env("DROIDLENS_RESOURCES", &l.resources)
            .env("DROIDLENS_VERSION", self.app.package_info().version.to_string())
            .env("DROIDLENS_PACKAGED", if l.packaged { "1" } else { "0" })
            .env("DROIDLENS_USERDATA", data)
            .env("DROIDLENS_DOWNLOADS", downloads)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| format!("sidecar 를 띄우지 못했습니다({}): {e}", l.node.display()))?;
        let stdin = child.stdin.take().ok_or("sidecar stdin 없음")?;
        let stdout = child.stdout.take().ok_or("sidecar stdout 없음")?;
        let child = Arc::new(Mutex::new(child));
        *self.conn.lock().unwrap() = Some(Conn { stdin, child: child.clone() });
        let n = self.starts.fetch_add(1, Ordering::SeqCst) + 1;
        let me = self.clone();
        std::thread::spawn(move || me.read_loop(stdout, child, n > 1));
        Ok(())
    }

    /// sidecar 에 틀 하나를 쓴다
    pub fn write(&self, v: &Value) -> Result<(), String> {
        let mut g = self.conn.lock().unwrap();
        let conn = g.as_mut().ok_or(RESTARTING)?;
        conn.stdin.write_all(&encode_json(v)).and_then(|_| conn.stdin.flush()).map_err(|e| format!("sidecar 에 쓰지 못했습니다: {e}"))
    }

    /// 화면 호출 하나를 sidecar 처리기에 넘기고 답을 기다린다
    pub async fn call(&self, channel: String, args: Vec<Value>, win: &str) -> Result<Reply, String> {
        if self.quitting.load(Ordering::SeqCst) {
            return Err("앱을 끝내는 중입니다".into());
        }
        let mut rx = self.ready.subscribe();
        match tokio::time::timeout(READY_TIMEOUT, rx.wait_for(|r| *r)).await {
            Ok(Ok(_)) => {}
            _ => return Err(RESTARTING.into()),
        }
        if !self.channels.lock().unwrap().contains(&channel) {
            return Err(format!("허용되지 않은 채널: {channel}"));
        }
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        if let Err(e) = self.write(&json!({"t": "call", "id": id, "ch": channel, "args": args, "win": win})) {
            self.pending.lock().unwrap().remove(&id);
            return Err(e);
        }
        rx.await.map_err(|_| RESTARTING.to_string())
    }

    fn settle(&self, id: Option<u64>, reply: Reply) {
        if let Some(tx) = id.and_then(|id| self.pending.lock().unwrap().remove(&id)) {
            let _ = tx.send(reply);
        }
    }

    fn fail_pending(&self, message: &str) {
        let waiting: Vec<_> = self.pending.lock().unwrap().drain().collect();
        for (_, tx) in waiting {
            let _ = tx.send(Reply::Json(json!({"ok": false, "error": message})));
        }
    }

    fn read_loop(self: Arc<Self>, stdout: ChildStdout, child: Arc<Mutex<Child>>, restarted: bool) {
        let mut r = BufReader::new(stdout);
        loop {
            match read_frame(&mut r) {
                Ok(Some(f)) => self.on_frame(f, restarted),
                Ok(None) => break,
                Err(e) => {
                    eprintln!("[sidecar] 틀 형식이 틀려 연결을 끊습니다: {e}");
                    break;
                }
            }
        }
        self.ready.send_replace(false);
        // 이 연결이 아직 지금 연결이면 걷어 낸다(그 사이 다시 띄운 연결은 건드리지 않음)
        {
            let mut g = self.conn.lock().unwrap();
            if g.as_ref().is_some_and(|c| Arc::ptr_eq(&c.child, &child)) {
                *g = None;
            }
        }
        reap(&child, STOP_GRACE);
        self.fail_pending(RESTARTING);
        if self.quitting.load(Ordering::SeqCst) {
            return;
        }
        if !self.may_restart() {
            eprintln!("[sidecar] 1분에 {RESTART_LIMIT}번 넘게 죽어 다시 띄우지 않습니다");
            let _ = self.app.emit_to(MAIN_WINDOW, "dl-ev", json!({"ev": "sidecar:failed", "payload": null}));
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
        if let Err(e) = self.start() {
            eprintln!("[sidecar] 다시 띄우지 못했습니다: {e}");
        }
    }

    fn may_restart(&self) -> bool {
        let mut q = self.restarts.lock().unwrap();
        let now = Instant::now();
        while q.front().is_some_and(|t| now.duration_since(*t) > RESTART_WINDOW) {
            q.pop_front();
        }
        if q.len() >= RESTART_LIMIT {
            return false;
        }
        q.push_back(now);
        true
    }

    fn on_frame(self: &Arc<Self>, f: Frame, restarted: bool) {
        match f {
            Frame::Json(m) => match m.get("t").and_then(Value::as_str) {
                Some("res") => self.settle(m.get("id").and_then(Value::as_u64), Reply::Json(m.get("res").cloned().unwrap_or(Value::Null))),
                Some("ev") => {
                    let _ = self.app.emit_to(MAIN_WINDOW, "dl-ev", json!({"ev": m.get("ev"), "payload": m.get("payload")}));
                }
                Some("host") => {
                    let (Some(hid), Some(name)) = (m.get("hid").and_then(Value::as_u64), m.get("host").and_then(Value::as_str)) else { return };
                    let args = m.get("args").cloned().unwrap_or(Value::Null);
                    let (me, name) = (self.clone(), name.to_string());
                    tauri::async_runtime::spawn(async move {
                        let res = match crate::host::handle(&me.app, &name, &args).await {
                            Ok(data) => json!({"ok": true, "data": data}),
                            Err(error) => json!({"ok": false, "error": error}),
                        };
                        let _ = me.write(&json!({"t": "host", "hid": hid, "res": res}));
                    });
                }
                Some("ready") => {
                    let list: HashSet<String> = m.get("channels").and_then(Value::as_array).into_iter().flatten().filter_map(|c| c.as_str().map(String::from)).collect();
                    *self.channels.lock().unwrap() = list;
                    self.ready.send_replace(true);
                    if restarted {
                        let _ = self.app.emit_to(MAIN_WINDOW, "dl-ev", json!({"ev": "sidecar:restarted", "payload": null}));
                    }
                }
                Some("quit") => self.app.exit(0),
                _ => {}
            },
            Frame::Bin { meta, bytes } => match meta.get("t").and_then(Value::as_str) {
                Some("res") => self.settle(meta.get("id").and_then(Value::as_u64), Reply::Bin(bytes)),
                // 바이트를 품은 이벤트(미러 영상)를 화면까지 잇는 일은 3단계(Channel). 지금은 버린다
                Some("ev") => {}
                _ => {}
            },
        }
    }

    /// 종료 정리: 새 호출을 막고 sidecar 에 정리를 부탁한 뒤, 늦으면 강제로 끝낸다. 블로킹
    pub fn shutdown(&self) {
        if self.quitting.swap(true, Ordering::SeqCst) {
            return;
        }
        let _ = self.write(&json!({"t": "shutdown"}));
        let child = self.conn.lock().unwrap().as_ref().map(|c| c.child.clone());
        if let Some(child) = child {
            reap(&child, STOP_GRACE);
        }
        self.fail_pending("앱을 끝내는 중입니다");
    }
}

/// 자식이 스스로 끝나길 grace 만큼 기다리고, 넘으면 강제로 끝낸다
fn reap(child: &Mutex<Child>, grace: Duration) {
    let until = Instant::now() + grace;
    loop {
        match child.lock().unwrap().try_wait() {
            Ok(Some(_)) | Err(_) => return,
            Ok(None) => {}
        }
        if Instant::now() >= until {
            let mut c = child.lock().unwrap();
            let _ = c.kill();
            let _ = c.wait();
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}
