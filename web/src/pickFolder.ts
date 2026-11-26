/** Electron preload가 노출하는 네이티브 폴더 선택. 브라우저에는 없다. */
export function hasNativeFolderPicker(): boolean {
  return typeof window.gaon?.pickFolder === "function";
}

/** 네이티브 선택창. 취소하면 null. */
export function pickFolderNative(): Promise<string | null> {
  return window.gaon?.pickFolder?.() ?? Promise.resolve(null);
}
