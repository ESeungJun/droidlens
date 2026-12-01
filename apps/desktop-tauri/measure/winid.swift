import CoreGraphics
// 그 pid 의 화면에 보이는 일반 창 중 가장 큰 것
let pid = Int32(CommandLine.arguments[1])!
// --all: 다른 데스크톱(Space)에 있어도 센다. 사용자가 그 모니터의 데스크톱을 바꾸면 화면에 없는 것으로 나와 시작 시간 재기가 흔들렸다
let all = CommandLine.arguments.contains("--all")
let list = CGWindowListCopyWindowInfo(all ? [.optionAll] : [.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
var best: (Int, Double) = (0, 0)
for w in list where (w[kCGWindowOwnerPID as String] as? Int32) == pid && (w[kCGWindowLayer as String] as? Int) == 0 {
  let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
  let area = (b["Width"] ?? 0) * (b["Height"] ?? 0)
  if all && !((w[kCGWindowName as String] as? String) ?? "").contains("DroidLens") { continue }
  if area > best.1 { best = (w[kCGWindowNumber as String] as! Int, area) }
}
print(best.0)
