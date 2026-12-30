// "웹" 화면의 크롬 즐겨찾기 단추. 열 때마다 다시 읽는다.
import { useState } from "react";
import { Folder, Globe, Star } from "lucide-react";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useWebApps } from "../webApps";
import { isHttps } from "../../../shared/webApps";
import type { Bookmark, BookmarkProfile } from "../../../shared/bookmarks";

function Items({ items, open }: { items: Bookmark[]; open: (url: string) => void }) {
  return items.map((b, i) =>
    b.url ? (
      <button key={i} type="button" className="app-row app-row-name" title={b.url} onClick={() => open(b.url!)}>
        <Globe size={14} />
        <span className="truncate">{b.name}</span>
      </button>
    ) : (
      <details key={i}>
        <summary className="app-row app-row-name">
          <Folder size={14} />
          <span className="truncate">{b.name}</span>
        </summary>
        <div className="pl-4">
          <Items items={b.children ?? []} open={open} />
        </div>
      </details>
    ),
  );
}

export function BookmarksButton() {
  const [isOpen, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<BookmarkProfile[]>();
  const chosen = useWebApps((s) => s.bookmarkProfile);
  const profile = profiles?.find((p) => p.id === chosen) ?? profiles?.[0];
  const open = (url: string) => {
    setOpen(false);
    // 앱 안 화면은 https만 연다. http는 기본 브라우저로 넘긴다.
    if (isHttps(url)) useWebApps.getState().go("web", url);
    else window.open(url, "_blank", "noopener");
  };
  return (
    <Popover
      open={isOpen}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void window.gaon?.chromeBookmarks?.().then(setProfiles, () => setProfiles([]));
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" tooltip="크롬 즐겨찾기" aria-label="크롬 즐겨찾기">
          <Star size={14} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="app-menu bookmarks-menu w-80 p-1.5">
        {profiles && !profile && <p className="app-menu-head">크롬 즐겨찾기가 없습니다</p>}
        {profiles && profiles.length > 1 && (
          <select className="bookmarks-profile" aria-label="크롬 프로필" value={profile?.id} onChange={(e) => useWebApps.setState({ bookmarkProfile: e.target.value })}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        )}
        {profile && <Items key={profile.id} items={profile.items} open={open} />}
      </PopoverContent>
    </Popover>
  );
}
