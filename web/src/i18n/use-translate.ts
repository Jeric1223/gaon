// Orca ui 부품이 쓰는 useTranslate의 대체. Orca의 i18n은 플러그인 시스템까지 딸려 와서 가져오지 않았다.
// 부품이 넘기는 영어 기본 문구를 한국어로 바꾸고, 모르는 키는 기본 문구를 그대로 쓴다.
const KO: Record<string, string> = {
  "auto.components.ui.dialog.f26c4baeda": "닫기",
  "auto.components.ui.dialog.minimize": "최소화",
  "auto.components.ui.command.paletteTitle": "명령 팔레트",
  "auto.components.ui.command.paletteDescription": "실행할 명령을 검색하세요",
};

export type Translate = (key: string, fallback: string, options?: unknown) => string;

const translate: Translate = (key, fallback) => KO[key] ?? fallback;

export function useTranslate(): Translate {
  return translate;
}
