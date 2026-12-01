import { createHash, randomBytes } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { DeviceAdb, sleep } from './adb.js';
import { checkedAgent, isConnectionError, isTimeoutError, stopAgent, withAgent } from './agent.js';

export type Bounds = [left: number, top: number, right: number, bottom: number];

export interface ViewNode {
  /** 트리 내 경로 기반 id (예: 0.2.1) */
  id: string;
  depth: number;
  className: string;
  resourceId: string;
  text: string;
  contentDesc: string;
  packageName: string;
  bounds: Bounds;
  clickable: boolean;
  longClickable: boolean;
  scrollable: boolean;
  focusable: boolean;
  focused: boolean;
  enabled: boolean;
  checkable: boolean;
  checked: boolean;
  selected: boolean;
  password: boolean;
  /** 에이전트에 렌더링 정보를 요청했을 때만: 글자 크기(화면 픽셀)와 단위(TypedValue: 0 px, 1 dip, 2 sp). View 만 나온다 */
  /** 에이전트 렌더링 정보: 화면 px, TypedValue 단위(0 px, 1 dip, 2 sp), Android 14+ 의 sp 단위면 되돌린 sp */
  textSize?: { px: number; unit: number; sp?: number };
  children: ViewNode[];
}

export interface Hierarchy {
  root: ViewNode;
  capturedAt: number;
  nodeCount: number;
  maxDepth: number;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  isArray: (name) => name === 'node',
});

function parseBounds(s: string | undefined): Bounds {
  const m = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(s ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : [0, 0, 0, 0];
}

type RawNode = Record<string, string> & { node?: RawNode[] };

function toViewNode(raw: RawNode, id: string, depth: number): ViewNode {
  const b = (k: string) => raw[k] === 'true';
  const sizePx = Number(raw['text-size-px']);
  const sizeSp = Number(raw['text-size-sp']);
  return {
    id,
    depth,
    className: raw.class ?? '',
    resourceId: raw['resource-id'] ?? '',
    text: raw.text ?? '',
    contentDesc: raw['content-desc'] ?? '',
    packageName: raw.package ?? '',
    bounds: parseBounds(raw.bounds),
    clickable: b('clickable'),
    longClickable: b('long-clickable'),
    scrollable: b('scrollable'),
    focusable: b('focusable'),
    focused: b('focused'),
    enabled: b('enabled'),
    checkable: b('checkable'),
    checked: b('checked'),
    selected: b('selected'),
    password: b('password'),
    ...(sizePx > 0 && Number.isFinite(sizePx)
      ? { textSize: { px: sizePx, unit: Number(raw['text-size-unit']) || 0, ...(sizeSp > 0 && Number.isFinite(sizeSp) ? { sp: sizeSp } : {}) } }
      : {}),
    children: (raw.node ?? []).map((c, i) => toViewNode(c, `${id}.${i}`, depth + 1)),
  };
}

/** startedAt: 덤프를 시작한 시각 (#178). 화면 나이는 덤프 끝이 아니라 시작부터 센다 (덤프 도중 뜬 팝업이 빠졌을 수 있어서) */
export function parseHierarchyXml(xml: string, startedAt = Date.now()): Hierarchy {
  const doc = parser.parse(xml);
  const top: RawNode[] = doc?.hierarchy?.node ?? [];
  const root: ViewNode = {
    ...toViewNode({ class: 'hierarchy' } as RawNode, '0', 0),
    children: top.map((n, i) => toViewNode(n, `0.${i}`, 1)),
  };
  // 루트 bounds = 자식 합집합
  if (root.children.length) {
    root.bounds = root.children.reduce<Bounds>(
      (acc, c) => [
        Math.min(acc[0], c.bounds[0]),
        Math.min(acc[1], c.bounds[1]),
        Math.max(acc[2], c.bounds[2]),
        Math.max(acc[3], c.bounds[3]),
      ],
      [...root.children[0].bounds],
    );
  }
  let nodeCount = 0;
  let maxDepth = 0;
  walk(root, (n) => {
    nodeCount++;
    maxDepth = Math.max(maxDepth, n.depth);
  });
  return { root, capturedAt: startedAt, nodeCount, maxDepth };
}


/** serial → 에이전트 덤프가 연달아 실패한 횟수 */
const agentDumpFailures = new Map<string, number>();
/** 에이전트가 응답은 하는데 이만큼 연달아 덤프에 실패하면 내리고 잠시 uiautomator 로 대체한다 */
const MAX_AGENT_DUMP_FAILURES = 3;

/** uiautomator dump 출력과 덤프 파일 내용 사이 구분 줄 */
const XML_MARK = '__DROIDLENS_XML__';

const dumpByAgent = (dev: DeviceAdb) =>
  withAgent(dev, async (a) => {
    const t = Date.now();
    return parseHierarchyXml(await a.hierarchyXml(), t);
  });
/**
 * 이미 떠 있는 에이전트로만 덤프한다. 없거나 실패하면 undefined (느린 uiautomator 로 넘어가지 않고,
 * 실패 횟수도 세지 않아 에이전트를 내리지 않는다). 조작 로그처럼 없어도 되는 조회에 쓴다
 */
export async function quickDump(dev: DeviceAdb): Promise<Hierarchy | undefined> {
  const a = await checkedAgent(dev).catch(() => undefined);
  if (!a) return undefined;
  try {
    const t = Date.now();
    return parseHierarchyXml(await a.hierarchyXml(), t);
  } catch {
    return undefined;
  }
}

/**
 * 디자인 비교용 덤프: 에이전트에 글자 렌더링 정보를 같이 요청한다.
 * 에이전트를 쓸 수 없으면 보통 덤프로 받는다 (rendering=false, 글자 크기는 글자 높이로 추정)
 */
export async function dumpHierarchyWithRendering(dev: DeviceAdb): Promise<{ hierarchy: Hierarchy; rendering: boolean }> {
  const r = await withAgent(dev, async (a) => {
    const t = Date.now();
    return parseHierarchyXml(await a.hierarchyXml(false, true), t);
  }).catch(() => undefined);
  if (r) return { hierarchy: r.value, rendering: true };
  return { hierarchy: await dumpHierarchy(dev), rendering: false };
}

/** 에이전트가 죽었거나 멈춘 실패 (응답이 온 오류와 달리 다시 보내도 나아지지 않는다) */
const agentBroken = (e: unknown) => isConnectionError(e) || isTimeoutError(e);

/**
 * 뷰 계층 덤프. 온디바이스 에이전트가 있으면 그것을 쓰고(0.1~0.3초), 없으면 uiautomator dump.
 * uiautomator dump는 애니메이션 중에는 "could not get idle state"로 실패할 수 있어 재시도한다.
 * 다른 uiautomator 세션(예: Appium)이 떠 있으면 실패한다.
 */
export async function dumpHierarchy(dev: DeviceAdb, retries = 3): Promise<Hierarchy> {
  try {
    // 에이전트가 응답한 오류(화면 전환 중 루트 노드 없음 등)는 일시적일 수 있어 잠시 뒤 한 번 더 받아 본다
    const r = await dumpByAgent(dev).catch(async (e) => {
      if (agentBroken(e)) throw e;
      await sleep(300);
      return dumpByAgent(dev);
    });
    agentDumpFailures.delete(dev.serial);
    if (r) return r.value;
  } catch (e) {
    const fails = (agentDumpFailures.get(dev.serial) ?? 0) + 1;
    // 일시 오류면 에이전트를 두고 오류를 그대로 올린다 (한 번 실패로 60초씩 느린 uiautomator 로 떨어지지 않게).
    // 연결이 끊겼거나 응답이 없거나 연달아 실패할 때만 내리고 잠시 uiautomator 만 쓴다.
    // 에이전트가 UiAutomation 을 쥐고 있으면 uiautomator dump 가 실패하므로 대체하려면 내려야 한다
    if (!agentBroken(e) && fails < MAX_AGENT_DUMP_FAILURES) {
      agentDumpFailures.set(dev.serial, fails);
      throw e;
    }
    agentDumpFailures.delete(dev.serial);
    await stopAgent(dev, `뷰 계층 조회 실패: ${(e as Error).message}`);
  }
  // 덤프 파일은 호출마다 다른 이름으로 쓰고 지운다 (동시에 덤프하는 다른 호출·프로세스와 파일을 겹쳐 쓰지 않게).
  // 덤프·읽기·지우기를 셸 명령 한 번에 묶어 왕복을 줄이고, 덤프가 실패해도 지우기는 실행된다
  const remote = `/data/local/tmp/droidlens_ui_${randomBytes(6).toString('hex')}.xml`;
  const cmd = `uiautomator dump --compressed ${remote} 2>&1; echo ${XML_MARK}; cat ${remote} 2>/dev/null; rm -f ${remote}`;
  let lastErr: unknown;
  for (let i = 0; i < retries; i++) {
    try {
      const t = Date.now();
      const out = (await dev.execOut(cmd, { timeoutMs: 20_000 })).toString('utf8');
      const at = out.indexOf(XML_MARK);
      const status = at < 0 ? out : out.slice(0, at);
      if (!status.includes('dumped')) throw new Error(status.trim() || 'uiautomator dump 실패');
      return parseHierarchyXml(out.slice(at + XML_MARK.length).trimStart(), t);
    } catch (e) {
      lastErr = e;
      await sleep(400);
    }
  }
  throw lastErr;
}

export function walk(node: ViewNode, fn: (n: ViewNode, parent?: ViewNode) => void, parent?: ViewNode): void {
  fn(node, parent);
  for (const c of node.children) walk(c, fn, node);
}

export function flatten(root: ViewNode): ViewNode[] {
  const out: ViewNode[] = [];
  walk(root, (n) => out.push(n));
  return out;
}

// ---------- 셀렉터 ----------

export interface Selector {
  /** resource-id 전체 또는 ':id/' 뒤 이름 */
  id?: string;
  text?: string;
  textContains?: string;
  desc?: string;
  descContains?: string;
  className?: string;
  clickable?: boolean;
  /** 여러 개 매칭될 때 n번째 (0부터) */
  index?: number;
  /**
   * true: WebView 와 그 안의 웹 페이지 노드만, false: WebView 밖(앱 제목 줄·네이티브 화면)만 (#132).
   * 웹뷰 화면은 앱 제목 줄과 웹 페이지 제목이 같은 글자인 일이 많아, 본문을 확인할 때 앱 글자로 통과하지 않게 가른다
   */
  inWeb?: boolean;
}

export function matches(n: ViewNode, s: Selector): boolean {
  if (s.id && n.resourceId !== s.id && !n.resourceId.endsWith(`:id/${s.id}`)) return false;
  if (s.text !== undefined && n.text !== s.text) return false;
  if (s.textContains && !n.text.toLowerCase().includes(s.textContains.toLowerCase())) return false;
  if (s.desc !== undefined && n.contentDesc !== s.desc) return false;
  if (s.descContains && !n.contentDesc.toLowerCase().includes(s.descContains.toLowerCase())) return false;
  if (s.className && n.className !== s.className && !n.className.endsWith(`.${s.className}`)) return false;
  if (s.clickable !== undefined && n.clickable !== s.clickable) return false;
  return true;
}

export function findNodes(root: ViewNode, s: Selector): ViewNode[] {
  const pool = s.inWeb === undefined ? flatten(root) : webSplit(root, s.inWeb);
  const all = pool.filter((n) => n.depth > 0 && matches(n, s));
  return s.index !== undefined ? all.slice(s.index, s.index + 1) : all;
}

/** WebView(와 그 아래) 노드만, 또는 그 밖의 노드만 */
function webSplit(root: ViewNode, inWeb: boolean): ViewNode[] {
  const out: ViewNode[] = [];
  const visit = (n: ViewNode, under: boolean) => {
    const web = under || n.className.endsWith('WebView');
    if (web === inWeb) out.push(n);
    for (const c of n.children) visit(c, web);
  };
  visit(root, false);
  return out;
}

export function center(n: ViewNode): { x: number; y: number } {
  const [l, t, r, b] = n.bounds;
  return { x: (l + r) / 2, y: (t + b) / 2 };
}

/** 좌표를 포함하는 가장 깊은(가장 작은) 노드 */
export function nodeAt(root: ViewNode, x: number, y: number): ViewNode | undefined {
  let best: ViewNode | undefined;
  walk(root, (n) => {
    const [l, t, r, b] = n.bounds;
    if (n.depth > 0 && x >= l && x <= r && y >= t && y <= b) {
      if (!best || n.depth >= best.depth) best = n;
    }
  });
  return best;
}

/** 텍스트 요약/아이콘 버튼 판단에 쓸 사람 친화적 라벨 */
export function labelOf(n: ViewNode): string {
  const short = n.resourceId.split(':id/')[1];
  return n.text || n.contentDesc || short || n.className.split('.').pop() || '';
}

/**
 * 에이전트·사람이 읽기 좋은 압축 트리. 의미 없는 래퍼 레이아웃은 건너뛰고 depth를 유지한다.
 * 각 줄: [id] 클래스 #resId "text" (desc) {플래그} @bounds
 */
export function toCompactText(root: ViewNode, opts: { maxDepth?: number; interactiveOnly?: boolean } = {}): string {
  const lines: string[] = [];
  const visit = (n: ViewNode, indent: number) => {
    if (opts.maxDepth !== undefined && n.depth > opts.maxDepth) return;
    const interesting =
      n.depth === 0 || n.text || n.contentDesc || n.resourceId || n.clickable || n.scrollable || n.checkable;
    const show = interesting && (!opts.interactiveOnly || n.clickable || n.scrollable || n.checkable || n.text);
    if (show) {
      const flags = [
        n.clickable && 'click',
        n.longClickable && 'long',
        n.scrollable && 'scroll',
        n.checkable && (n.checked ? 'checked' : 'unchecked'),
        n.selected && 'selected',
        n.focused && 'focused',
        !n.enabled && 'disabled',
      ].filter(Boolean);
      const parts = [
        `${'  '.repeat(indent)}[${n.id}]`,
        n.className.split('.').pop(),
        n.resourceId && `#${n.resourceId.split(':id/')[1] ?? n.resourceId}`,
        n.text && JSON.stringify(n.text.slice(0, 80)),
        n.contentDesc && `(${n.contentDesc.slice(0, 60)})`,
        flags.length ? `{${flags.join(',')}}` : '',
        n.depth > 0 ? `@${n.bounds.join(',')}` : '',
      ].filter(Boolean);
      lines.push(parts.join(' '));
    }
    for (const c of n.children) visit(c, show ? indent + 1 : indent);
  };
  visit(root, 0);
  return lines.join('\n');
}

/**
 * 화면 구조 시그니처. 텍스트·리스트 항목 개수 변화에는 둔감하도록
 * (클래스, resource-id) 골격만 depth 6까지 쓰고, 같은 부모 아래 반복 형제는 하나로 접는다.
 */
export function structureSignature(root: ViewNode, maxDepth = 6): string {
  const skel = (n: ViewNode, base = 0): string => {
    if (n.depth - base > maxDepth) return '';
    const kids = [...new Set(n.children.map((c) => skel(c, base)))].join(',');
    return `${n.className.split('.').pop()}#${n.resourceId.split(':id/')[1] ?? ''}(${kids})`;
  };
  return createHash('sha1').update(skel(root) + webPages(root, skel) + drawers(root, skel) + composeTrees(root, skel)).digest('hex').slice(0, 12);
}

/**
 * WebView 안 웹 페이지의 뼈대. 앱 뼈대는 maxDepth 에서 잘리고 WebView 는 스크롤 영역이라 내용이 빠져서,
 * 웹 페이지끼리 이동해도 시그니처가 그대로다. WebView 마다 그 아래를 WebView 깊이부터 다시 세어 붙인다.
 * 페이지 WebView 가 없으면 빈 문자열이라 네이티브 화면의 시그니처는 바뀌지 않는다
 */
function webPages(root: ViewNode, skel: (n: ViewNode, base: number) => string): string {
  const pages = pageWebViews(root).map((w) => [...new Set(w.children.map((c) => skel(c, w.depth)))].join(','));
  return pages.length ? `|web:${pages.join('|')}` : '';
}

/**
 * 열린 드로어의 뼈대 (#112). DrawerLayout 은 보통 화면 틀 몇 겹 아래(깊이 6 언저리)에 있어서, 열린 드로어 판이 maxDepth 에서 잘려
 * 드로어를 열어도 시그니처가 그대로였다. DrawerLayout 의 첫 자식은 본문이고 그 뒤 자식이 드로어 판인데,
 * 닫힌 판은 화면에 보이지 않아 덤프에 없으므로 둘째 자식부터가 곧 열린 드로어다. 판마다 그 깊이부터 다시 세어 붙인다.
 * 열린 드로어가 없으면 빈 문자열이라 다른 화면의 시그니처는 바뀌지 않는다
 */
function drawers(root: ViewNode, skel: (n: ViewNode, base: number) => string): string {
  const panels: string[] = [];
  walk(root, (n) => {
    if (n.className.endsWith('DrawerLayout')) for (const p of n.children.slice(1)) panels.push(skel(p, p.depth));
  });
  return panels.length ? `|drawer:${panels.join('|')}` : '';
}

/**
 * Compose 화면의 뼈대 (#126). Compose 는 ComposeView 아래가 이름 없는 View 몇 겹이라, ComposeView 가 화면 틀 몇 겹 아래(깊이 4 언저리)에
 * 있으면 내용이 maxDepth 에서 잘려 Compose 화면 안에서 무엇이 바뀌어도(ModalNavigationDrawer 를 열어도) 시그니처가 그대로였다.
 * ComposeView 마다(가장 바깥 것만) 그 아래를 ComposeView 깊이부터 다시 세어 붙인다.
 * ComposeView 가 없으면 빈 문자열이라 View 로 만든 화면의 시그니처는 바뀌지 않는다
 */
function composeTrees(root: ViewNode, skel: (n: ViewNode, base: number) => string): string {
  const trees: string[] = [];
  const visit = (n: ViewNode) => {
    if (isComposeView(n)) {
      trees.push([...new Set(n.children.map((c) => skel(c, n.depth)))].join(','));
      return;
    }
    for (const c of n.children) visit(c);
  };
  visit(root);
  return trees.length ? `|compose:${trees.join('|')}` : '';
}

const isComposeView = (n: ViewNode) => /(^|\.)(Android)?ComposeView$/.test(n.className);
const isWebView = (n: ViewNode) => n.className.endsWith('WebView');
const area = ({ bounds: [l, t, r, b] }: ViewNode) => Math.max(0, r - l) * Math.max(0, b - t);

/**
 * 화면 자체가 웹 페이지인 WebView: 화면의 절반 이상을 덮는 것만 (광고 배너·약관 칸 같은 작은 WebView 는 내용이 바뀌어도 다른 화면이 아니다).
 * WebView 는 두 겹(WebView 아래 WebView)으로 잡히기도 해서 가장 바깥 것만 쓴다
 */
export function pageWebViews(root: ViewNode): ViewNode[] {
  const screen = Math.max(0, ...root.children.map(area));
  const out: ViewNode[] = [];
  walk(root, (n, parent) => {
    if (isWebView(n) && !(parent && isWebView(parent)) && area(n) * 2 >= screen) out.push(n);
  });
  return out;
}

/**
 * 화면 그래프에서 '같은 화면'을 판단하는 시그니처. structureSignature 와 같되
 * - 스크롤 영역의 내용은 빼서 피드·목록의 항목 종류가 바뀌어도(배너가 끼거나 로딩 중이거나) 같은 화면으로 보고
 * - 페이저(ViewPager·ViewPager2)의 페이지는 화면 자체가 바뀌는 것이라 스크롤 영역이어도 내용을 남기고
 * - 선택 상태(하단 탭·탭 레이아웃의 고른 항목)를 넣어, 틀이 같은 탭 화면들이 하나로 합쳐지지 않게 한다
 * - WebView 안 웹 페이지의 뼈대를 붙여, 웹 페이지끼리 이동한 것을 다른 화면으로 본다
 * - 열린 드로어의 뼈대를 붙여, 드로어를 연 상태를 다른 화면으로 본다
 */
export function screenSignature(root: ViewNode, maxDepth = 6): string {
  const isPager = (n: ViewNode) => /Pager/.test(n.className);
  const pages = new Set(pageWebViews(root));
  const skel = (n: ViewNode, base = 0, inPager = false): string => {
    if (n.depth - base > maxDepth) return '';
    // 페이지 WebView 는 페이지가 길어지면 스크롤 영역이 되는데, 그 내용이 곧 화면이라 접지 않는다
    const collapse = n.scrollable && !isPager(n) && !inPager && !pages.has(n);
    const kids = collapse ? '' : [...new Set(n.children.map((c) => skel(c, base, isPager(n))))].join(',');
    return `${n.className.split('.').pop()}#${n.resourceId.split(':id/')[1] ?? ''}${n.selected ? '*' : ''}(${kids})`;
  };
  // 뼈대는 maxDepth 에서 잘리는데, 하단 탭(BottomNavigationView 등)의 선택 상태는 보통 그보다 깊다.
  // 잘린 곳의 선택 항목만 따로 붙여서 탭 화면들이 하나로 합쳐지지 않게 한다 (얕은 곳만으로 구분되던 화면의 값은 그대로).
  // 세로 목록 안의 선택 항목은 화면을 쪼개지 않도록 넣지 않는다
  const deepSelected = new Set<string>();
  const walkSelected = (n: ViewNode, inList: boolean) => {
    if (n.depth > maxDepth && n.selected && !inList && (n.resourceId || n.text)) deepSelected.add(n.resourceId.split(':id/')[1] || `"${n.text}"`);
    const list = inList || (n.scrollable && !isPager(n) && !/HorizontalScrollView|TabLayout/.test(n.className));
    for (const c of n.children) walkSelected(c, list);
  };
  walkSelected(root, false);
  const extra = deepSelected.size ? `|${[...deepSelected].sort().join(',')}` : '';
  return createHash('sha1').update(skel(root) + extra + webPages(root, skel) + drawers(root, skel) + composeTrees(root, skel)).digest('hex').slice(0, 12);
}

/** 깊이별 노드 수 등 뷰 계층 통계 (오버드로/과도한 중첩 진단용) */
export function hierarchyStats(h: Hierarchy) {
  const byDepth: number[] = [];
  const byClass = new Map<string, number>();
  walk(h.root, (n) => {
    byDepth[n.depth] = (byDepth[n.depth] ?? 0) + 1;
    const c = n.className || '(root)';
    byClass.set(c, (byClass.get(c) ?? 0) + 1);
  });
  const isCompose = [...byClass.keys()].some((c) => c.includes('ComposeView') || c === 'android.view.View');
  return {
    nodeCount: h.nodeCount,
    maxDepth: h.maxDepth,
    byDepth,
    topClasses: [...byClass.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15),
    likelyCompose: isCompose,
  };
}

// ---------- 에이전트 탭 보호 ----------

/**
 * 에이전트가 tap 도구로 누르기 전에 살펴볼 확인 필수 단어 (되돌리기 어렵거나 밖으로 나가는 행동).
 * 자동 탐색용 DANGEROUS_LABELS 보다 좁다: 에이전트는 '완료'·'제출' 같은 버튼을 정상 흐름에서 자주 누르기 때문.
 * 영어는 단어 단위로 비교해 'display'·'border' 같은 단어 속 pay·order 에 걸리지 않게 한다.
 */
const TAP_GUARD_EN =
  /\b(log ?out|sign ?out|delete|remove|uninstall|purchase|buy|pay|checkout|place order|order now|send|transfer|unsubscribe|deactivate|reset|trash|bin|garbage)\b/i;
const TAP_GUARD_KO = /로그아웃|삭제|탈퇴|결제|구매|주문하기|송금|이체|전송|보내기|지우기|초기화|해지/;

/** btnDelete·ic_trash·action.send 처럼 붙여 쓴 이름을 단어로 나눈다 */
function splitWords(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_.\-/:]+/g, ' ');
}

/** 이 문자열이 확인 필수 동작처럼 보이는가 */
export function isRiskyLabel(s: string): boolean {
  return !!s && (TAP_GUARD_KO.test(s) || TAP_GUARD_EN.test(splitWords(s)));
}

/**
 * 누르려는 요소(와 그 안의 자식)에서 확인 필수 라벨을 찾는다. 없으면 undefined.
 * 글자 → 접근성 설명 → 리소스 이름 순으로 보고, 아이콘만 있는 버튼은 리소스 이름(ic_delete, trash)으로 잡는다.
 */
export function riskyLabelOf(n: ViewNode): string | undefined {
  const id = n.resourceId.split(':id/')[1] ?? '';
  for (const s of [n.text, n.contentDesc, id]) if (isRiskyLabel(s)) return s;
  for (const c of n.children) {
    // 자식이 따로 누를 수 있는 버튼이면 그건 다른 대상이다 (카드 안의 '삭제' 버튼 때문에 카드 전체를 막지 않게)
    if (c.clickable || c.longClickable) continue;
    const hit = riskyLabelOf(c);
    if (hit) return hit;
  }
  return undefined;
}

/** 좌표 (x, y)를 누르면 실제로 반응할 요소: 그 점을 품은 클릭 가능한 요소 중 가장 작은 것 */
export function clickableAt(root: ViewNode, x: number, y: number): ViewNode | undefined {
  let best: ViewNode | undefined;
  let bestArea = Infinity;
  for (const n of flatten(root)) {
    if (!n.clickable && !n.longClickable) continue;
    if (n.depth === 0) continue;
    const [l, t, r, b] = n.bounds;
    if (x < l || x > r || y < t || y > b) continue;
    const area = (r - l) * (b - t);
    if (area < bestArea) {
      best = n;
      bestArea = area;
    }
  }
  return best;
}

/**
 * 좌표 (x, y)를 누르면 확인 필수 동작이 될 것 같은지: 셀렉터로 찾은 요소(node)와, 그 좌표에서 실제로 반응할 요소
 * (라벨만 있는 글자를 골랐을 때 그 부모 버튼) 둘 다 본다. 확인 필수면 그 라벨, 아니면 undefined.
 * MCP tap·graph_record·type_text 와 스크립트 러너가 같이 쓴다 ('어떤 경로로 눌렀나'가 아니라 '무엇이 눌리나'를 본다)
 */
export function riskyTapLabel(root: ViewNode, x: number, y: number, node?: ViewNode): string | undefined {
  const hit = clickableAt(root, x, y);
  return (node && riskyLabelOf(node)) || (hit && riskyLabelOf(hit)) || undefined;
}

/** 확인 필수 버튼을 누르지 않았을 때의 안내. again: 다시 할 일 ('호출' | '실행') */
export function riskyTapMessage(label: string, again: string): string {
  return `확인 필수 버튼("${label}")이라 누르지 않았습니다. 사용자가 이 행동을 직접 요청했다면 allowDanger: true 로 다시 ${again}하세요`;
}

/** 두 글자씩 끊은 조각 집합 (비슷한 글자 찾기용) */
function bigrams(s: string): Set<string> {
  const t = s.toLowerCase().replace(/\s+/g, '');
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  if (t.length === 1) out.add(t);
  return out;
}

/**
 * 셀렉터가 아무것도 못 찾았을 때 보여 줄 후보: 지금 화면의 글자·설명·리소스 이름 중 셀렉터 값과 비슷한 것 (최대 max 개).
 * 포함 관계가 있으면 먼저, 아니면 두 글자 조각이 겹치는 비율 순. 비슷한 것이 없으면 빈 배열
 */
export function similarLabels(root: ViewNode, sel: Selector, max = 3): string[] {
  const wanted = [sel.text, sel.textContains, sel.desc, sel.descContains, sel.id].filter((v): v is string => !!v);
  if (!wanted.length) return [];
  const scores = new Map<string, number>();
  for (const n of flatten(root)) {
    for (const label of [n.text, n.contentDesc, n.resourceId.split(':id/')[1] ?? '']) {
      if (!label || label.length > 80) continue;
      let best = 0;
      for (const w of wanted) {
        if (label === w) continue;
        const a = label.toLowerCase();
        const b = w.toLowerCase();
        if (a.includes(b) || b.includes(a)) best = Math.max(best, 1 + Math.min(a.length, b.length) / Math.max(a.length, b.length));
        else {
          const x = bigrams(a);
          const y = bigrams(b);
          let both = 0;
          for (const g of x) if (y.has(g)) both++;
          if (x.size && y.size) best = Math.max(best, (2 * both) / (x.size + y.size));
        }
      }
      if (best >= 0.3) scores.set(label, Math.max(scores.get(label) ?? 0, best));
    }
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([l]) => l);
}
