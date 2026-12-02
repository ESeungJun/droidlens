//! Node sidecar 수명 (#190, docs/설계서.md "sidecar 수명").
//! - 띄우기: 묶은 앱이면 Resources/node + sidecar.mjs, 개발 빌드면 PATH 의 node + dist-sidecar/sidecar.mjs.
//! - 화면 호출: ready 전이면 기다렸다가 {t:'call'} 틀로 넘기고, 같은 id 의 {t:'res'} 를 돌려준다.
//! - 죽으면: 기다리던 호출을 "다시 시작 중" 으로 끝내고 1분에 3번까지 다시 띄운다.
//!   더 못 띄우면(횟수 초과·띄우기 실패) 실패 상태가 되어 화면 호출은 바로 실패하고 화면에 sidecar:failed 를 보낸다.
//! - 연결마다 세대 번호를 붙여, 죽은 연결에 온 Host 요청의 답이 새 연결로 가지 않게 한다.
//! - 끝낼 때: {t:'shutdown'} 을 보내 정리할 시간을 주고, 3초 안에 안 끝나면 강제로 끝낸다.

use crate::frame::{encode_json, read_frame, Frame, MAX_BODY};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};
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
const FAILED: &str = "기능을 처리하는 sidecar 를 다시 띄우지 못했습니다. 앱을 다시 시작해 주세요";

/// sidecar 상태. 화면 호출은 Ready 가 될 때까지 기다리고, Failed 면 바로 실패한다
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Starting,
    Ready,
    Failed,
}

impl State {
    /// 화면(init.js)이 dl_events 답으로 받는 글자
    pub fn as_str(self) -> &'static str {
        match self {
            State::Starting => "starting",
            State::Ready => "ready",
            State::Failed => "failed",
        }
    }
}

/// sidecar 에 넘길 환경 변수. 부모 환경을 통째로 넘기지 않고 이 목록과 DROIDLENS_* 만 넘긴다
/// (NODE_OPTIONS·NODE_PATH 같은 Node 동작을 바꾸는 값이 섞여 들어오지 않게)
/// 이름은 대문자로 견준다(Windows 환경 변수는 대소문자를 가리지 않아 `Path`·`SystemRoot` 처럼 온다)
const ENV_KEEP: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ",
    // adb·SDK 찾기(core/adb), Claude 설정 위치(에이전트 탭)
    "ANDROID_HOME", "ANDROID_SDK_ROOT", "ADB_PATH", "JAVA_HOME", "CLAUDE_CONFIG_DIR",
    // Windows: 없으면 node·adb·claude 가 시스템 폴더·사용자 폴더·실행 확장자를 못 찾는다
    "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "USERNAME", "USERDOMAIN",
    "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432",
    "COMMONPROGRAMFILES", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
];

fn keep_env(key: &str) -> bool {
    let k = key.to_ascii_uppercase();
    ENV_KEEP.contains(&k.as_str()) || k.starts_with("DROIDLENS_")
}

/// sidecar 에 넘기는 DROIDLENS_SELF_UPDATE. 앱 자동 설치(updater.ts)는 self-update 기능으로 만든 빌드에서만 켠다.
/// Tauri 앱을 실제로 배포하기 전까지는 이 기능을 끈 채로 만든다(#190, 기본 꺼짐)
fn self_update_env() -> &'static str {
    if cfg!(feature = "self-update") {
        "1"
    } else {
        "0"
    }
}

struct Conn {
    stdin: ChildStdin,
    child: Arc<Mutex<Child>>,
    /// 몇 번째로 띄운 연결인지(1부터)
    generation: u64,
}

pub struct Sidecar {
    app: AppHandle,
    conn: Mutex<Option<Conn>>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    next_id: AtomicU64,
    /// ready 를 받으면 Ready, 죽거나 다시 띄우는 동안 Starting, 포기하면 Failed
    state: watch::Sender<State>,
    /// sidecar 가 알려 준 화면 호출 채널 목록(shared/channels.ts 의 INVOKE_CHANNELS)
    channels: Mutex<HashSet<String>>,
    quitting: AtomicBool,
    starts: AtomicU64,
    restarts: Mutex<VecDeque<Instant>>,
    /// 메인 창이 연 바이트 이벤트 Channel(init.js 가 시작할 때 dl_events 로 넘김). 창을 새로 읽으면 바뀐다
    bin_events: Mutex<Option<Channel<InvokeResponseBody>>>,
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
    pick_layout(&res, res.join("sidecar.mjs").is_file(), cfg!(debug_assertions), &PathBuf::from(env!("CARGO_MANIFEST_DIR")))
}

fn pick_layout(res: &Path, has_script: bool, debug: bool, manifest: &Path) -> Result<Layout, String> {
    pick_layout_for(res, has_script, debug, manifest, cfg!(windows))
}

/// 묶은 앱의 자원 폴더(…/X.app/Contents/Resources)인지
fn in_app_bundle(res: &Path) -> bool {
    res.ends_with("Contents/Resources") && res.parent().and_then(Path::parent).and_then(Path::extension).is_some_and(|e| e == "app")
}

/// 배치 고르기. 개발 빌드는 자원 폴더에 무엇이 있든 늘 저장소 배치(DROIDLENS_PACKAGED=0)를 쓴다.
/// 출시 빌드는 mac 이면 .app 안 Resources 에, Windows 면 설치 폴더(NSIS 가 자원을 두는 곳)에 sidecar.mjs 가 있을 때만 묶은 앱으로 본다
fn pick_layout_for(res: &Path, has_script: bool, debug: bool, manifest: &Path, windows: bool) -> Result<Layout, String> {
    if debug {
        return Ok(Layout { node: PathBuf::from("node"), script: manifest.join("../dist-sidecar/sidecar.mjs"), resources: manifest.join("../../.."), packaged: false });
    }
    if has_script && (windows || in_app_bundle(res)) {
        let node = res.join(if windows { "node.exe" } else { "node" });
        return Ok(Layout { node, script: res.join("sidecar.mjs"), resources: res.to_path_buf(), packaged: true });
    }
    Err(format!("묶은 앱의 sidecar.mjs 를 찾지 못했습니다: {}", res.display()))
}

/// 세대를 지정한 답이면 지금 연결 세대와 같을 때만 받는다
fn accepts(current: u64, want: Option<u64>) -> bool {
    want.is_none_or(|n| n == current)
}

/// 틀 하나로 만든다. 본문이 상한(64MB)을 넘으면 그 호출만 실패시킨다(sidecar 가 연결째 끊지 않게)
fn encode_checked(v: &Value) -> Result<Vec<u8>, String> {
    let b = encode_json(v);
    if b.len() - 5 > MAX_BODY {
        return Err(format!("보낼 내용이 너무 큽니다({}MB 넘음)", MAX_BODY / 1024 / 1024));
    }
    Ok(b)
}

/// 화면 Channel 로 넘길 바이트 이벤트 하나의 상한. 미러 조각(키 프레임 포함)은 이보다 훨씬 작다.
/// Channel 대기열·init.js 는 크기로 막지 않으므로 여기서 막는다
const BIN_EVENT_MAX: usize = 8 * 1024 * 1024;

/// 바이트를 품은 이벤트(미러 조각)를 화면으로 넘길지 판단한다. ev 가 글자여야 하고 본문이 상한 안이어야 한다.
/// 넘길 때는 sidecar 틀 본문([메타 길이][{t, ev, payload}][바이트])을 그대로 보낸다. init.js 의 onBin 이 이 모양을 푼다
fn bin_event_check(meta: &Value, body_len: usize) -> Result<(), String> {
    let ev = meta.get("ev").and_then(Value::as_str).ok_or("ev 가 없는 바이트 이벤트")?;
    if body_len > BIN_EVENT_MAX {
        return Err(format!("바이트 이벤트가 너무 큼({ev}, {body_len}바이트)"));
    }
    Ok(())
}

impl Sidecar {
    pub fn new(app: AppHandle) -> Arc<Self> {
        Arc::new(Self {
            app,
            conn: Mutex::new(None),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            state: watch::channel(State::Starting).0,
            channels: Mutex::new(HashSet::new()),
            quitting: AtomicBool::new(false),
            starts: AtomicU64::new(0),
            restarts: Mutex::new(VecDeque::new()),
            bin_events: Mutex::new(None),
        })
    }

    pub fn subscribe_state(&self) -> watch::Receiver<State> {
        self.state.subscribe()
    }

    /// 메인 창의 바이트 이벤트 Channel 을 바꿔 단다(새로 고침하면 새 Channel 이 온다)
    pub fn set_bin_events(&self, ch: Channel<InvokeResponseBody>) {
        *self.bin_events.lock().unwrap() = Some(ch);
    }

    /// 지금 상태. 페이지가 늦게 떠서 sidecar:failed 를 놓쳤을 때 화면이 시작하며 물어본다
    pub fn state(&self) -> State {
        *self.state.borrow()
    }

    /// sidecar 를 띄운다. 실패하면 실패 상태가 되어 화면 호출은 바로 실패한다
    pub fn start(self: &Arc<Self>) -> Result<(), String> {
        self.spawn().inspect_err(|e| self.fail(e))
    }

    fn spawn(self: &Arc<Self>) -> Result<(), String> {
        let l = layout(&self.app)?;
        let data = self.app.path().app_data_dir().map_err(|e| e.to_string())?;
        let downloads = self.app.path().download_dir().unwrap_or_default();
        let mut cmd = Command::new(&l.node);
        // 묶은 node 는 SIGUSR1 로 검사기(inspector)를 열지 못하게 한다. 개발 빌드는 PATH 의 node 버전을 몰라 넣지 않는다
        if l.packaged {
            cmd.arg("--disable-sigusr1");
        }
        // Windows: 창 없는 앱이 node 를 띄우면 콘솔 창이 따라 뜬다. 창을 만들지 않는다
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd
            .arg(&l.script)
            .env_clear()
            .envs(std::env::vars_os().filter(|(k, _)| k.to_str().is_some_and(keep_env)))
            .env("DROIDLENS_RESOURCES", &l.resources)
            .env("DROIDLENS_VERSION", self.app.package_info().version.to_string())
            .env("DROIDLENS_PACKAGED", if l.packaged { "1" } else { "0" })
            .env("DROIDLENS_SHELL", "tauri")
            // 업데이트 설치가 끝나기를 기다릴 앱 프로세스(host-tauri.ts appPid). 아래 값들은 부모 환경의 같은 이름을 덮어쓴다
            .env("DROIDLENS_SHELL_PID", std::process::id().to_string())
            // Windows 업데이트 설치가 실패하면 다시 띄울 껍데기 exe(host-tauri.ts appExe)
            .env("DROIDLENS_SHELL_EXE", std::env::current_exe().unwrap_or_default())
            .env("DROIDLENS_SELF_UPDATE", self_update_env())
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
        let generation = self.starts.fetch_add(1, Ordering::SeqCst) + 1;
        *self.conn.lock().unwrap() = Some(Conn { stdin, child: child.clone(), generation });
        let me = self.clone();
        std::thread::spawn(move || me.read_loop(stdout, child, generation));
        Ok(())
    }

    /// 더 띄우지 않기로 했을 때: 실패 상태로 두고, 기다리던 호출을 끝내고, 화면에 알린다
    fn fail(&self, why: &str) {
        eprintln!("[sidecar] {why}");
        self.state.send_replace(State::Failed);
        self.fail_pending(FAILED);
        let _ = self.app.emit_to(MAIN_WINDOW, "dl-ev", json!({"ev": "sidecar:failed", "payload": null}));
    }

    /// 지금 연결에 틀 하나를 쓴다
    pub fn write(&self, v: &Value) -> Result<(), String> {
        self.write_to(None, v)
    }

    /// 틀 하나를 쓴다. generation 을 주면 그 세대 연결일 때만 쓴다(다시 띄운 연결에 옛 답이 가지 않게)
    fn write_to(&self, generation: Option<u64>, v: &Value) -> Result<(), String> {
        let bytes = encode_checked(v)?;
        let mut g = self.conn.lock().unwrap();
        let conn = g.as_mut().ok_or(RESTARTING)?;
        if !accepts(conn.generation, generation) {
            return Err("이미 끝난 연결의 답이라 버립니다".into());
        }
        conn.stdin.write_all(&bytes).and_then(|_| conn.stdin.flush()).map_err(|e| format!("sidecar 에 쓰지 못했습니다: {e}"))
    }

    /// 화면 호출 하나를 sidecar 처리기에 넘기고 답을 기다린다
    pub async fn call(&self, channel: String, args: Vec<Value>, win: &str) -> Result<Reply, String> {
        if self.quitting.load(Ordering::SeqCst) {
            return Err("앱을 끝내는 중입니다".into());
        }
        let mut rx = self.state.subscribe();
        match tokio::time::timeout(READY_TIMEOUT, rx.wait_for(|s| *s != State::Starting)).await {
            Ok(Ok(s)) if *s == State::Ready => {}
            Ok(Ok(_)) => return Err(FAILED.into()),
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

    fn read_loop(self: Arc<Self>, stdout: ChildStdout, child: Arc<Mutex<Child>>, generation: u64) {
        let mut r = BufReader::new(stdout);
        loop {
            match read_frame(&mut r) {
                Ok(Some(f)) => self.on_frame(f, generation),
                Ok(None) => break,
                Err(e) => {
                    eprintln!("[sidecar] 틀 형식이 틀려 연결을 끊습니다: {e}");
                    break;
                }
            }
        }
        // 이 연결이 아직 지금 연결이면 걷어 낸다(그 사이 다시 띄운 연결은 건드리지 않음)
        {
            let mut g = self.conn.lock().unwrap();
            if g.as_ref().is_some_and(|c| c.generation == generation) {
                *g = None;
                // 실패 상태는 그대로 두고, Ready 였으면 다시 띄우는 중으로
                self.state.send_if_modified(|s| {
                    let was_ready = *s == State::Ready;
                    if was_ready {
                        *s = State::Starting;
                    }
                    was_ready
                });
            }
        }
        reap(&child, STOP_GRACE);
        self.fail_pending(RESTARTING);
        if self.quitting.load(Ordering::SeqCst) || *self.state.borrow() == State::Failed {
            return;
        }
        if !self.may_restart() {
            self.fail(&format!("1분에 {RESTART_LIMIT}번 넘게 죽어 다시 띄우지 않습니다"));
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
        // 실패하면 start 가 실패 상태로 두고 화면에 알린다
        let _ = self.start();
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

    fn on_frame(self: &Arc<Self>, f: Frame, generation: u64) {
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
                        // 그 사이 sidecar 가 다시 떴으면 새 연결의 같은 hid 요청에 잘못 닿지 않게 버린다
                        let _ = me.write_to(Some(generation), &json!({"t": "host", "hid": hid, "res": res}));
                    });
                }
                Some("ready") => {
                    let list: HashSet<String> = m.get("channels").and_then(Value::as_array).into_iter().flatten().filter_map(|c| c.as_str().map(String::from)).collect();
                    *self.channels.lock().unwrap() = list;
                    self.state.send_replace(State::Ready);
                    if generation > 1 {
                        let _ = self.app.emit_to(MAIN_WINDOW, "dl-ev", json!({"ev": "sidecar:restarted", "payload": null}));
                    }
                }
                Some("quit") => self.app.exit(0),
                _ => {}
            },
            Frame::Bin { meta, mut body, at } => match meta.get("t").and_then(Value::as_str) {
                Some("res") => self.settle(meta.get("id").and_then(Value::as_u64), Reply::Bin(body.split_off(at))),
                // 바이트를 품은 이벤트(미러 조각)는 JSON 이벤트로 바꾸지 않고, 받은 본문 그대로 화면이 연 Channel 로 raw 로 보낸다
                Some("ev") => {
                    if let Err(e) = bin_event_check(&meta, body.len()) {
                        eprintln!("[sidecar] 바이트 이벤트를 버림: {e}");
                        return;
                    }
                    if let Some(ch) = self.bin_events.lock().unwrap().as_ref() {
                        let _ = ch.send(InvokeResponseBody::Raw(body));
                    }
                }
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

#[cfg(test)]
mod tests {
    use super::*;

    const MANIFEST: &str = "/repo/apps/desktop-tauri/src-tauri";

    #[test]
    fn 개발_빌드는_자원_폴더에_sidecar_가_있어도_저장소_배치를_쓴다() {
        // tauri dev 는 resource_dir 가 target/debug 라 prepare-resources 결과가 거기 있을 수 있다
        let l = pick_layout(Path::new("/repo/apps/desktop-tauri/src-tauri/target/debug"), true, true, Path::new(MANIFEST)).unwrap();
        assert!(!l.packaged, "개발 빌드는 DROIDLENS_PACKAGED=0");
        assert_eq!(l.node, PathBuf::from("node"));
        assert_eq!(l.script, Path::new(MANIFEST).join("../dist-sidecar/sidecar.mjs"));
    }

    #[test]
    fn 출시_빌드는_app_안_resources_일_때만_묶은_앱으로_본다() {
        let res = Path::new("/Applications/DroidLens.app/Contents/Resources");
        let l = pick_layout(res, true, false, Path::new(MANIFEST)).unwrap();
        assert!(l.packaged);
        assert_eq!(l.node, res.join("node"));
        // sidecar.mjs 가 없거나 .app 밖이면 거절
        assert!(pick_layout(res, false, false, Path::new(MANIFEST)).is_err());
        assert!(pick_layout(Path::new("/repo/target/release"), true, false, Path::new(MANIFEST)).is_err());
        assert!(pick_layout(Path::new("/tmp/Contents/Resources"), true, false, Path::new(MANIFEST)).is_err());
    }

    #[test]
    fn windows_출시_빌드는_설치_폴더의_node_exe_와_sidecar_를_쓴다() {
        // Tauri NSIS 는 자원을 설치 폴더(…\AppData\Local\DroidLens)에 둔다
        let res = Path::new("C:/Users/u/AppData/Local/DroidLens");
        let l = pick_layout_for(res, true, false, Path::new(MANIFEST), true).unwrap();
        assert!(l.packaged);
        assert_eq!(l.node, res.join("node.exe"));
        assert_eq!(l.script, res.join("sidecar.mjs"));
        assert!(pick_layout_for(res, false, false, Path::new(MANIFEST), true).is_err());
        // mac 규칙(.app 안 Resources)은 그대로
        assert!(pick_layout_for(res, true, false, Path::new(MANIFEST), false).is_err());
    }

    #[test]
    fn windows_환경_변수는_대소문자를_가리지_않고_시스템_변수도_넘긴다() {
        for k in ["Path", "SystemRoot", "windir", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATHEXT", "ComSpec", "TEMP", "TMP"] {
            assert!(keep_env(k), "{k} 는 넘긴다");
        }
        for k in ["node_options", "Node_Path"] {
            assert!(!keep_env(k), "{k} 는 넘기지 않는다");
        }
    }

    #[test]
    fn 자동_설치는_self_update_기능을_켠_빌드에서만_켠다() {
        assert_eq!(self_update_env(), if cfg!(feature = "self-update") { "1" } else { "0" });
    }

    #[test]
    fn 환경_변수는_허용_목록과_droidlens_만_넘긴다() {
        for k in ["PATH", "HOME", "ANDROID_HOME", "DROIDLENS_DEBUG", "DROIDLENS_HOME"] {
            assert!(keep_env(k), "{k} 는 넘긴다");
        }
        for k in ["NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "DYLD_INSERT_LIBRARIES", "ELECTRON_RUN_AS_NODE"] {
            assert!(!keep_env(k), "{k} 는 넘기지 않는다");
        }
    }

    #[test]
    fn 다시_띄운_연결에는_옛_세대의_답을_쓰지_않는다() {
        assert!(accepts(2, None), "화면 호출은 지금 연결로");
        assert!(accepts(2, Some(2)));
        assert!(!accepts(2, Some(1)), "죽은 1세대가 부탁한 Host 답은 버린다");
    }

    #[test]
    fn 상한을_넘는_틀은_그_호출만_실패한다() {
        assert!(encode_checked(&json!({"t": "call", "args": ["작은 값"]})).is_ok());
        let big = "a".repeat(MAX_BODY);
        let e = encode_checked(&json!({"t": "call", "args": [big]})).unwrap_err();
        assert!(e.contains("너무 큽니다"), "{e}");
    }

    #[test]
    fn 바이트_이벤트는_ev_가_있고_상한_안일_때만_화면으로_넘긴다() {
        assert_eq!(bin_event_check(&json!({"t": "ev", "ev": "mirror:packet", "payload": {"id": 3}}), 1000), Ok(()));
        assert!(bin_event_check(&json!({"t": "ev"}), 10).is_err(), "ev 가 없으면 버린다");
        assert!(bin_event_check(&json!({"t": "ev", "ev": 3}), 10).is_err());
        assert_eq!(bin_event_check(&json!({"ev": "mirror:packet"}), BIN_EVENT_MAX), Ok(()));
        let e = bin_event_check(&json!({"ev": "mirror:packet"}), BIN_EVENT_MAX + 1).unwrap_err();
        assert!(e.contains("너무 큼"), "{e}");
    }

    #[test]
    fn 상태는_화면이_아는_글자로_알린다() {
        assert_eq!(State::Starting.as_str(), "starting");
        assert_eq!(State::Ready.as_str(), "ready");
        assert_eq!(State::Failed.as_str(), "failed");
    }
}
