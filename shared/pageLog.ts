// 브라우저 칸 화면의 콘솔 오류·실패한 요청. 내용은 메인에서 가린 것만 온다.
export interface PageLogCounts {
  errors: number;
  failures: number;
}
export interface PageLog extends PageLogCounts {
  errorLines: string[];
  failureLines: string[];
  url?: string;
}
