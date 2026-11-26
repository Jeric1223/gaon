import { useState } from "react";
import type { PackManifest } from "../../../shared/pack";
import { FolderPicker } from "../components/FolderPicker";
import { hasNativeFolderPicker, pickFolderNative } from "../pickFolder";
import { activeSecrets, useStore } from "../store";

type Step = PackManifest["onboarding"][number];

/** onSkip: 비밀값 단계에서 "나중에 하기"를 눌렀을 때. */
export function Onboarding({ pack, step, onSkip }: { pack: PackManifest | null; step: Step; onSkip?: () => void }) {
  const s = useStore();
  const [dir, setDir] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [pickerOpen, setPickerOpen] = useState(false);

  const browse = async () => {
    if (hasNativeFolderPicker()) {
      const picked = await pickFolderNative();
      if (picked) setDir(picked);
      return;
    }
    setPickerOpen(true);
  };

  if (step === "harness") {
    return (
      <div className="step">
        <h2>에이전트 선택</h2>
        {s.harnesses.map((h) => (
          <label key={h.id} className="row">
            <input type="radio" name="harness" disabled={!h.installed} checked={s.harness === h.id} onChange={() => s.chooseHarness(h.id)} />
            <span>{h.label}</span>
            {!h.installed && <small>설치 필요: {h.installHint}</small>}
            {h.installed && <small>설치됨 (로그인이 필요하면 `{h.loginCommand}`)</small>}
          </label>
        ))}
      </div>
    );
  }
  if (step === "workspace") {
    return (
      <div className="step">
        <h2>워크스페이스</h2>
        <div className="row">
          <input placeholder="폴더 절대 경로" value={dir} onChange={(e) => setDir(e.target.value)} />
          <button type="button" className="secondary" onClick={() => void browse()}>찾아보기</button>
        </div>
        <div className="row">
          <button disabled={!dir} onClick={() => s.openWorkspace(dir)}>폴더 열기</button>
          {s.packs.map((p) => (
            <button key={p.id} className="secondary" disabled={!dir} onClick={() => s.openWorkspace(dir, p.id)}>{p.name} 템플릿으로 새로 만들기(빈 폴더)</button>
          ))}
        </div>
        <FolderPicker open={pickerOpen} onClose={() => setPickerOpen(false)} onSelect={setDir} />
      </div>
    );
  }
  return (
    <div className="step">
      <h2>비밀값</h2>
      {(pack?.secrets ?? []).map((name) => (
        <div key={name} className="row">
          <label>{name}</label>
          {activeSecrets(s).includes(name) ? (
            <small>저장됨</small>
          ) : (
            <>
              <input type="password" autoComplete="off" value={values[name] ?? ""} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
              <button
                disabled={!values[name]}
                onClick={() => {
                  s.setSecret(name, values[name]!);
                  setValues({ ...values, [name]: "" });
                }}
              >
                저장
              </button>
            </>
          )}
        </div>
      ))}
      <div className="row">
        <button className="secondary" onClick={onSkip}>나중에 하기</button>
      </div>
    </div>
  );
}
