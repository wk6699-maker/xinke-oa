/** 列表空态：样式统一为公共 .empty，不随页面自造。 */
export function EmptyState({
  title,
  description,
  ariaLabel,
}: {
  title: string;
  description?: string;
  ariaLabel?: string;
}) {
  return (
    <div className="empty" role={ariaLabel ? "region" : undefined} aria-label={ariaLabel}>
      <h2>{title}</h2>
      {description ? <p>{description}</p> : null}
    </div>
  );
}
