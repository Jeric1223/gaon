// "웹" 화면 주소 줄 아래의 크롬 즐겨찾기 바. 화면이 보일 때마다 다시 읽는다.
import { useEffect, useState } from "react";
import { Folder, Globe } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useWebApps } from "../webApps";
import { isHttps } from "../../../shared/webApps";
import type { Bookmark, BookmarkProfile } from "../../../shared/bookmarks";

function Label({ b }: { b: Bookmark }) {
  return (
    <>
      {b.icon ? <img src={b.icon} alt="" className="size-3.5 shrink-0" /> : b.url ? <Globe size={14} /> : <Folder size={14} />}
      <span className="truncate">{b.name}</span>
    </>
  );
}

function open(url: string) {
  // 앱 안 화면은 https만 연다. http는 기본 브라우저로 넘긴다.
  if (isHttps(url)) useWebApps.getState().go("web", url);
  else window.open(url, "_blank", "noopener");
}

/** 폴더 안의 목록. */
function Items({ items, onPick }: { items: Bookmark[]; onPick: (url: string) => void }) {
  return items.map((b, i) =>
    b.url ? (
      <button key={i} type="button" className="app-row app-row-name" title={b.url} onClick={() => onPick(b.url!)}>
        <Label b={b} />
      </button>
    ) : (
      <details key={i}>
        <summary className="app-row app-row-name">
          <Label b={b} />
        </summary>
        <div className="pl-4">
          <Items items={b.children ?? []} onPick={onPick} />
        </div>
      </details>
    ),
  );
}

function BarFolder({ folder }: { folder: Bookmark }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="bookmarks-item">
          <Label b={folder} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="app-menu bookmarks-menu w-72 p-1.5">
        <Items
          items={folder.children ?? []}
          onPick={(url) => {
            setOpen(false);
            open(url);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function BookmarksBar({ shown }: { shown: boolean }) {
  const [profiles, setProfiles] = useState<BookmarkProfile[]>([]);
  const chosen = useWebApps((s) => s.bookmarkProfile);
  const profile = profiles.find((p) => p.id === chosen) ?? profiles[0];
  useEffect(() => {
    if (shown) void window.gaon?.chromeBookmarks?.().then(setProfiles, () => {});
  }, [shown]);
  if (!profile) return null;
  return (
    <nav className="bookmarks-bar" aria-label="크롬 즐겨찾기">
      {profiles.length > 1 && (
        <select className="bookmarks-profile" aria-label="크롬 프로필" value={profile.id} onChange={(e) => useWebApps.setState({ bookmarkProfile: e.target.value })}>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
      )}
      {profile.items.map((b, i) =>
        b.url ? (
          <button key={`${profile.id}-${i}`} type="button" className="bookmarks-item" title={b.url} onClick={() => open(b.url!)}>
            <Label b={b} />
          </button>
        ) : (
          <BarFolder key={`${profile.id}-${i}`} folder={b} />
        ),
      )}
    </nav>
  );
}
