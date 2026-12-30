import type { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";

/** 언어 이름으로 고른다(SQL 방언처럼 파일 이름으로 알 수 없는 것). */
export const languageNamed = (name: string): LanguageDescription | null => languages.find((l) => l.name === name) ?? null;

/** 파일 이름(경로의 마지막 부분)으로 구문 강조 언어를 고른다. 언어 모듈은 load()할 때 따로 받는다. 모르면 null. */
export function languageFor(path: string): LanguageDescription | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return languages.find((l) => l.filename?.test(name)) ?? languages.find((l) => l.extensions.some((e) => name.toLowerCase().endsWith(`.${e}`))) ?? null;
}
