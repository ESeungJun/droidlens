/**
 * 미러 디코더 정리 (#190). VideoDecoder 는 디코더 오류가 나면 스스로 닫히고, 닫힌 뒤 close() 를 다시 부르면
 * InvalidStateError 를 던진다. 정리 코드(useEffect 의 반환)에서 던지면 React 가 화면 전체를 내리므로 여기서 삼킨다.
 */
export function closeDecoder(d: { state: string; close(): void } | null | undefined): void {
  if (!d || d.state === 'closed') return;
  try {
    d.close();
  } catch {
    /* 이미 닫혔거나 닫는 중 */
  }
}
