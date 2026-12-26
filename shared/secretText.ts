// 비밀이 든 것으로 보이는 글. 일부만 지우면 덜 지울 수 있어 통째로 빼는 데 쓴다.
// 이름 없이도 꼴로 알 수 있는 토큰(GitHub·GitLab·sk-·AWS·Slack).
export const TOKENS = /\b(gh[pousr]_|github_pat_|glpat-|sk-|xox[abprs]-)[\w-]{8,}|\bAKIA[0-9A-Z]{16}/g;
const SECRET = /(password|passwd|passphrase|pwd|token|secret|cookie|credential|authorization|(api|access|private)[-_ ]?key|session)[\w-]*["']?\s*[:=]|\bBearer\s+[\w.~+/-]{8,}|\beyJ[\w-]{8,}\.[\w-]{8,}\./i;
export const looksSecret = (text: string) => SECRET.test(text) || text.search(TOKENS) >= 0;
