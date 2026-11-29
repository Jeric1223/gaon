import type { PackManifest } from "../../../../shared/pack";
import { SuggestionCard } from "../SuggestionCard";
import type { WsPack } from "../../store";
import { WidgetView } from "../../widgets/WidgetView";
import { packAccent } from "../../packAccent";

/** 팩 탭 한 칸의 내용: 제안 카드, 팩 파일 오류, 위젯들. */
export function PackTabView({ pack, tab, onOpenChat, onSkill, onPack }: { pack: WsPack; tab: PackManifest["tabs"][number]; onOpenChat: () => void; onSkill: () => void; onPack: () => void }) {
  return (
    <div className="pack-view" style={{ "--pack-accent": packAccent(pack.manifest) } as React.CSSProperties}>
      <SuggestionCard onAcceptSkill={onSkill} onAcceptPack={onPack} />
      {pack.error && <div className="notice failed">팩 파일을 읽지 못해 이전 버전을 보여 줍니다: {pack.error}</div>}
      <div className={tab.columns && tab.columns > 1 ? "widgets widgets-grid" : "widgets"} style={tab.columns && tab.columns > 1 ? { gridTemplateColumns: `repeat(${tab.columns}, minmax(0, 1fr))` } : undefined}>
        {tab.widgets.map((w, i) => <WidgetView key={i} widget={w} packId={pack.id} onOpenChat={onOpenChat} />)}
      </div>
    </div>
  );
}
