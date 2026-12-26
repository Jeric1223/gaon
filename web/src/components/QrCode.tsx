import { useMemo } from "react";
import { encode } from "uqr";

/** 카메라가 코드의 경계를 찾는 데 필요한 흰 여백(QR 규격은 4칸). */
const QUIET = 4;

/** 글을 QR의 검은 칸을 그리는 SVG path로 바꾼다. 이 컴퓨터 안에서만 계산한다. */
export function qrPath(text: string): { size: number; d: string } {
  const { data, size } = encode(text, { ecc: "M", border: QUIET });
  let d = "";
  data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
  return { size, d };
}

/** 다크 모드에서도 흰 바탕에 검은 칸으로 그린다(뒤집힌 QR은 못 읽는 카메라가 있다). */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, d } = useMemo(() => qrPath(text), [text]);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-56 rounded-lg">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
