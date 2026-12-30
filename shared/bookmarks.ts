// "웹" 화면에 보이는 크롬 즐겨찾기. 메인이 읽어 창에 건넨다.

/** url이 있으면 즐겨찾기, 없으면 폴더. */
export interface Bookmark {
  name: string;
  url?: string;
  /** 크롬에 저장된 파비콘(data URL). */
  icon?: string;
  children?: Bookmark[];
}

export interface BookmarkProfile {
  /** 크롬의 프로필 폴더 이름(Default, Profile 2 …). */
  id: string;
  name: string;
  items: Bookmark[];
}
