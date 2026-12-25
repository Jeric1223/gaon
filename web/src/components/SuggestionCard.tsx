import { Button } from "@/components/ui/button";
import { useStore } from "../store";

/** 에이전트가 스킬·팩을 제안했을 때 채팅 위에 뜨는 카드. 수락해도 저장은 마법사에서 일어난다. */
export function SuggestionCard({ onAcceptSkill, onAcceptPack }: { onAcceptSkill: () => void; onAcceptPack: () => void }) {
  const { suggestion, dismissSuggestion } = useStore();
  if (!suggestion || (!suggestion.skill && !suggestion.pack)) return null;
  const what = suggestion.skill ? `스킬 '${suggestion.skill.name}'` : `팩 '${suggestion.pack!.name}'`;
  return (
    <div className="perm-card suggest-card" role="status" aria-label="제안">
      <div className="perm-title">에이전트가 {what}을(를) 만들자고 제안했습니다</div>
      <div className="perm-actions">
        <Button size="sm" onClick={suggestion.skill ? onAcceptSkill : onAcceptPack}>열어 보기</Button>
        <Button size="sm" variant="outline" onClick={dismissSuggestion}>버리기</Button>
      </div>
    </div>
  );
}
