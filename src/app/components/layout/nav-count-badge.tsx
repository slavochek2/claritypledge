/** The blue count on a desktop top-nav icon: hidden at 0, "99+" above 99. */
export function NavCountBadge({ count }: { count: number }) {
  if (!(count > 0)) return null;
  return (
    <span
      data-badge
      className="absolute -top-1.5 -right-2 min-w-[16px] h-4 px-1 text-[10px] font-bold leading-4 text-white bg-blue-500 rounded-full text-center"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}
