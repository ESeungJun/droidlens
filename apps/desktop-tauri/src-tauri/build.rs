fn main() {
    // 화면이 부를 수 있는 앱 명령은 dl_invoke 하나. allow-dl-invoke 권한을 만들어 capabilities/main.json 에서 메인 창에만 준다
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["dl_invoke"])),
    )
    .expect("tauri-build 실패");
}
