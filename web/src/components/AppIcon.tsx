/** 앱 아이콘(build/icon.png)을 같은 치수와 색으로 옮긴 SVG. 바깥 여백과 그림자는 뺐다. 원본이 바뀌면 여기도 고친다. */
export function AppIcon({ size, className }: { size: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="100 100 824 824" fill="none" strokeWidth="80" aria-hidden focusable="false">
      <rect x="100" y="100" width="824" height="824" rx="184" fill="#305eb7" />
      <path d="M290 330H480V520" stroke="#fff" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="620" cy="620" r="110" stroke="#81aaf7" fill="#305eb7" />
    </svg>
  );
}
