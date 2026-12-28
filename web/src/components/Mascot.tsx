/**
 * 가온의 마스코트. 앱 아이콘(build/icon.png)의 쪽빛 바탕과 흰 ㄱ을 그대로 두고, ㅇ을 오돌토돌한 피클 모양 얼굴로 바꿨다.
 * 색은 앱 아이콘의 것이라 라이트·다크에서 같다.
 */
export function Mascot({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable="false">
      <rect width="64" height="64" rx="17" fill="#305eb7" />
      <path d="M13 14H29V27" fill="none" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
      <g transform="rotate(14 38 38)">
        <rect x="21" y="18" width="34" height="41" rx="17" fill="#82abf7" />
        <g fill="#6b97ea">
          <circle cx="29" cy="25" r="1.8" />
          <circle cx="47" cy="27" r="1.3" />
          <circle cx="44" cy="53" r="1.8" />
          <circle cx="28" cy="49" r="1.2" />
        </g>
        <path d="M27 28q2-5 7-6" fill="none" stroke="#c3d7fd" strokeWidth="2.4" strokeLinecap="round" />
      </g>
      <g fill="#14244a">
        <ellipse cx="31.5" cy="38" rx="3" ry="3.6" />
        <ellipse cx="44" cy="40" rx="3" ry="3.6" />
      </g>
      <g fill="#fff">
        <circle cx="32.6" cy="36.6" r="1.2" />
        <circle cx="45.1" cy="38.6" r="1.2" />
      </g>
      <g fill="#f59ab5" opacity="0.85">
        <ellipse cx="26.5" cy="43.5" rx="3" ry="1.9" />
        <ellipse cx="48.5" cy="47" rx="3" ry="1.9" />
      </g>
      <path d="M34 45q3 3.6 6.5 1" fill="none" stroke="#14244a" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
