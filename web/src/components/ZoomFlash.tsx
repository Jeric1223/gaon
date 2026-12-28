import { useEffect, useState } from "react";
import { useZoom } from "../zoom";

/** 크기를 바꾼 칸에 "110%"를 잠깐 보인다. 가까운 relative 요소의 오른쪽 아래에 뜬다. */
export function ZoomFlash({ id }: { id: string }) {
  const flash = useZoom((s) => (s.flash?.key === id ? s.flash : null));
  // 다시 마운트될 때 지난 값을 보이지 않는다.
  const [seen, setSeen] = useState(() => flash?.n);
  useEffect(() => {
    if (!flash || flash.n === seen) return;
    const t = setTimeout(() => setSeen(flash.n), 1000);
    return () => clearTimeout(t);
  }, [flash?.n, seen]);
  return flash && flash.n !== seen ? <span className="term-toast" data-slot="zoom-flash" role="status">{flash.percent}%</span> : null;
}
