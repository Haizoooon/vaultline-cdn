export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size, borderRadius: size * 0.3 }}>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 6.5h10.5" />
        <path d="M4 12h15" />
        <path d="M4 17.5h8.5" />
        <circle cx="19" cy="17.5" r="1.6" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}
